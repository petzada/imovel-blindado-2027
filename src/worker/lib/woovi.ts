import { eq } from "drizzle-orm";
import { type Database, webhookKeyCache } from "../db";
import type { Env } from "../env";
import type { FetchLike } from "./millionsend";
import { isLocalEnvironment } from "./runtime-env";

export const WOOVI_API_BASE_URL = "https://api.woovi.com";
export const WOOVI_PUBLIC_KEYS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 horas

export type WooviFrequency = "MONTHLY" | "SEMIANNUALLY" | "ANNUALLY";

export interface WooviAddressInput {
  zipcode: string;
  street: string;
  number: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
}

export interface WooviCustomerInput {
  name: string;
  email: string;
  taxId: string;
  /** Opcional: a Woovi só documenta o endereço como obrigatório no Pix Automático. */
  phone?: string;
  address: WooviAddressInput;
}

export interface CreateWooviPixAutoInput {
  correlationId: string;
  amountCents: number;
  frequency: WooviFrequency;
  comment?: string;
  retryPolicy?: string;
  customer: WooviCustomerInput;
}

export interface CreateWooviPixAutoResult {
  providerSubId: string;
  correlationId: string;
  status: "PENDING_APPROVAL";
  brCode?: string;
  qrCodeImageUrl?: string;
  paymentLinkUrl?: string;
  mocked: boolean;
}

export interface CancelWooviSubscriptionResult {
  providerSubId: string;
  cancelled: boolean;
  mocked: boolean;
}

export interface WooviClient {
  createPixAutoSubscription(
    input: CreateWooviPixAutoInput
  ): Promise<CreateWooviPixAutoResult>;
  cancelSubscription(
    providerSubId: string
  ): Promise<CancelWooviSubscriptionResult>;
}

type WooviEnv = Pick<
  Env,
  "WOOVI_APP_ID" | "WOOVI_WEBHOOK_PUBLIC_KEY" | "ENVIRONMENT" | "BETTER_AUTH_URL"
>;

interface MemoryKeyCacheEntry {
  keys: string[];
  expiresAt: number;
  cacheScope: string;
}

let memoryKeyCache: MemoryKeyCacheEntry | null = null;

export function clearWooviPublicKeyCache(): void {
  memoryKeyCache = null;
}

function deterministicMockSuffix(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function createMockQrSvgDataUrl(subId: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180"><rect width="100%" height="100%" fill="#fff"/><text x="10" y="95" font-family="monospace" font-size="11" fill="#111">WOOVI MOCK ${subId}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

function normalizePem(raw: string): string {
  const unescaped = raw.trim().replace(/\\n/g, "\n");
  if (unescaped.includes("BEGIN PUBLIC KEY")) {
    return unescaped;
  }
  // Aceita SPKI em base64 puro (sem headers PEM) para conveniência em env vars
  const cleanB64 = unescaped.replace(/\s+/g, "");
  return `-----BEGIN PUBLIC KEY-----\n${cleanB64}\n-----END PUBLIC KEY-----`;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer | null {
  try {
    const cleaned = b64.replace(/\s+/g, "");
    const binary = atob(cleaned);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return buffer;
  } catch {
    return null;
  }
}

function pemToSpkiDer(pem: string): ArrayBuffer | null {
  const normalized = normalizePem(pem);
  const body = normalized
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");
  if (!body) return null;
  return base64ToArrayBuffer(body);
}

/**
 * Verifica assinatura RSA-SHA256 (`x-webhook-signature` em Base64) do corpo bruto
 * do webhook Woovi usando WebCrypto `RSASSA-PKCS1-v1_5` (SHA-256) contra uma ou
 * mais chaves públicas SPKI PEM.
 */
export async function verifyWooviSignature(
  rawBody: string,
  signatureB64: string,
  publicKeysPem: string[]
): Promise<boolean> {
  if (!rawBody || !signatureB64?.trim() || publicKeysPem.length === 0) {
    return false;
  }

  const signatureBytes = base64ToArrayBuffer(signatureB64.trim());
  if (!signatureBytes || signatureBytes.byteLength === 0) {
    return false;
  }

  const dataBytes = new TextEncoder().encode(rawBody);

  for (const pem of publicKeysPem) {
    if (!pem?.trim()) continue;
    const spkiDer = pemToSpkiDer(pem);
    if (!spkiDer) continue;

    try {
      const cryptoKey = await crypto.subtle.importKey(
        "spki",
        spkiDer,
        {
          name: "RSASSA-PKCS1-v1_5",
          hash: "SHA-256",
        },
        false,
        ["verify"]
      );
      const valid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        cryptoKey,
        signatureBytes,
        dataBytes
      );
      if (valid) {
        return true;
      }
    } catch {
      // Chave malformada ou incompatível — tenta próxima chave da lista
      continue;
    }
  }

  return false;
}

function extractPublicKeysFromApiResponse(raw: unknown): string[] {
  const keys: string[] = [];

  const pushIfString = (value: unknown) => {
    if (typeof value === "string" && value.trim()) {
      keys.push(normalizePem(value));
    }
  };

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") {
        pushIfString(item);
      } else if (item && typeof item === "object") {
        const obj = item as Record<string, unknown>;
        pushIfString(obj.publicKey ?? obj.pem ?? obj.key);
      }
    }
    return keys;
  }

  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    // Formato oficial: { public_keys: [{ key_identifier, is_current, key }] }
    const list = obj.public_keys ?? obj.publicKeys ?? obj.keys ?? obj.data;
    if (Array.isArray(list)) {
      return extractPublicKeysFromApiResponse(list);
    }
    pushIfString(obj.publicKey ?? obj.pem ?? obj.key);
  }

  return keys;
}

/**
 * Obtém chaves públicas RSA da Woovi (`GET /api/v1/webhook/public-keys`) com
 * cache em 2 níveis (memória do isolate + tabela D1 `webhook_key_cache`) por 6h.
 *
 * Em ambiente local sem `WOOVI_APP_ID`, aceita `WOOVI_WEBHOOK_PUBLIC_KEY` como
 * chave pública dev/mock (fail-closed fora do ambiente local).
 */
export async function getWooviPublicKeys(
  env: WooviEnv,
  db: Database,
  options: { fetchImpl?: FetchLike; now?: () => number; forceRefresh?: boolean } = {}
): Promise<string[]> {
  const nowMs = options.now ? options.now() : Date.now();
  const fetchImpl = options.fetchImpl ?? fetch;
  const appId = env.WOOVI_APP_ID?.trim() ?? "";
  const devPublicKey = env.WOOVI_WEBHOOK_PUBLIC_KEY?.trim() ?? "";

  if (!appId) {
    if (!isLocalEnvironment(env)) {
      throw new Error(
        "WOOVI_APP_ID é obrigatória fora do ambiente local (defina via `wrangler secret put WOOVI_APP_ID`)."
      );
    }
    if (devPublicKey) {
      return [normalizePem(devPublicKey)];
    }
    return [];
  }

  const cacheScope = `woovi:${appId.slice(0, 8)}`;

  // 1) Cache em memória do isolate (TTL 6h)
  if (
    !options.forceRefresh &&
    memoryKeyCache &&
    memoryKeyCache.cacheScope === cacheScope &&
    memoryKeyCache.expiresAt > nowMs &&
    memoryKeyCache.keys.length > 0
  ) {
    return memoryKeyCache.keys;
  }

  // 2) Cache em D1 (TTL 6h)
  if (!options.forceRefresh) {
    const cachedRow = (
      await db
        .select()
        .from(webhookKeyCache)
        .where(eq(webhookKeyCache.provider, "WOOVI"))
        .limit(1)
    )[0];

    if (cachedRow && cachedRow.expiresAt > nowMs) {
      try {
        const parsed = JSON.parse(cachedRow.keysJson) as unknown;
        const parsedKeys = extractPublicKeysFromApiResponse(parsed);
        if (parsedKeys.length > 0) {
          memoryKeyCache = {
            keys: parsedKeys,
            expiresAt: cachedRow.expiresAt,
            cacheScope,
          };
          return parsedKeys;
        }
      } catch {
        // Cache corrompido -> segue para refresh na API
      }
    }
  }

  // 3) Fetch na API oficial da Woovi
  const response = await fetchImpl(
    `${WOOVI_API_BASE_URL}/api/v1/webhook/public-keys`,
    {
      method: "GET",
      headers: {
        Authorization: appId,
        Accept: "application/json",
      },
    }
  );

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    throw new Error(
      `Woovi public-keys error (${response.status}): ${errorText.slice(0, 300)}`
    );
  }

  const rawJson = (await response.json()) as unknown;
  const fetchedKeys = extractPublicKeysFromApiResponse(rawJson);
  if (fetchedKeys.length === 0) {
    throw new Error("Woovi public-keys retornou lista vazia de chaves públicas.");
  }

  const expiresAt = nowMs + WOOVI_PUBLIC_KEYS_CACHE_TTL_MS;
  memoryKeyCache = {
    keys: fetchedKeys,
    expiresAt,
    cacheScope,
  };

  await db
    .insert(webhookKeyCache)
    .values({
      provider: "WOOVI",
      keysJson: JSON.stringify(fetchedKeys),
      fetchedAt: nowMs,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: webhookKeyCache.provider,
      set: {
        keysJson: JSON.stringify(fetchedKeys),
        fetchedAt: nowMs,
        expiresAt,
      },
    });

  return fetchedKeys;
}

/**
 * Cria assinatura Pix Automático na Woovi API v1 (`POST /api/v1/subscriptions`)
 * com `type: "PIX_RECURRING"` e `pixRecurringOptions.journey: "PAYMENT_ON_APPROVAL"`.
 */
export async function createWooviPixAutoSubscription(
  env: WooviEnv,
  input: CreateWooviPixAutoInput,
  fetchImpl: FetchLike = fetch
): Promise<CreateWooviPixAutoResult> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    throw new Error("Woovi: amountCents deve ser inteiro positivo.");
  }

  const appId = env.WOOVI_APP_ID?.trim() ?? "";
  if (!appId) {
    if (!isLocalEnvironment(env)) {
      throw new Error(
        "WOOVI_APP_ID é obrigatória fora do ambiente local (defina via `wrangler secret put WOOVI_APP_ID`)."
      );
    }
    const suffix = deterministicMockSuffix(input.correlationId);
    const providerSubId = `woovi_mock_sub_${suffix}`;
    const brCode = `00020126580014BR.GOV.BCB.PIX0136woovi-auto-${suffix}5204000053039865802BR5914IMOVELBLINDADO6009SAOPAULO62070503***6304MOCK`;
    console.log(
      "[woovi:dev-mock] createPixAutoSubscription",
      JSON.stringify({
        providerSubId,
        correlationId: input.correlationId,
        amountCents: input.amountCents,
        frequency: input.frequency,
      })
    );
    return {
      providerSubId,
      correlationId: input.correlationId,
      status: "PENDING_APPROVAL",
      brCode,
      qrCodeImageUrl: createMockQrSvgDataUrl(providerSubId),
      paymentLinkUrl: `https://woovi.local/pay/${providerSubId}`,
      mocked: true,
    };
  }

  const response = await fetchImpl(
    `${WOOVI_API_BASE_URL}/api/v1/subscriptions`,
    {
      method: "POST",
      headers: {
        Authorization: appId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        value: input.amountCents,
        type: "PIX_RECURRING",
        frequency: input.frequency,
        correlationID: input.correlationId,
        ...(input.comment ? { comment: input.comment } : {}),
        pixRecurringOptions: {
          journey: "PAYMENT_ON_APPROVAL",
          retryPolicy: input.retryPolicy ?? "THREE_RETRIES_7_DAYS",
        },
        customer: {
          name: input.customer.name,
          email: input.customer.email,
          taxID: input.customer.taxId.replace(/\D/g, ""),
          ...(input.customer.phone?.replace(/\D/g, "")
            ? { phone: input.customer.phone.replace(/\D/g, "") }
            : {}),
          address: {
            zipcode: input.customer.address.zipcode.replace(/\D/g, ""),
            street: input.customer.address.street,
            number: input.customer.address.number,
            ...(input.customer.address.complement
              ? { complement: input.customer.address.complement }
              : {}),
            neighborhood: input.customer.address.neighborhood,
            city: input.customer.address.city,
            state: input.customer.address.state.toUpperCase(),
          },
        },
      }),
    }
  );

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    throw new Error(
      `Woovi createSubscription error (${response.status}): ${errorText.slice(0, 300)}`
    );
  }

  const raw = (await response.json()) as Record<string, unknown>;
  const sub =
    (raw.subscription as Record<string, unknown> | undefined) ?? raw;
  const pixRecurring =
    (sub.pixRecurring as Record<string, unknown> | undefined) ?? {};

  const providerSubId = String(
    sub.globalID ?? sub.id ?? sub.correlationID ?? input.correlationId
  );
  const brCode =
    typeof sub.brCode === "string"
      ? sub.brCode
      : typeof pixRecurring.emv === "string"
        ? pixRecurring.emv
        : typeof raw.brCode === "string"
          ? raw.brCode
          : undefined;
  const qrCodeImageUrl =
    typeof sub.qrCodeImage === "string"
      ? sub.qrCodeImage
      : typeof sub.qrCodeImageUrl === "string"
        ? sub.qrCodeImageUrl
        : typeof pixRecurring.qrCodeImage === "string"
          ? pixRecurring.qrCodeImage
          : undefined;
  const paymentLinkUrl =
    typeof sub.paymentLinkUrl === "string"
      ? sub.paymentLinkUrl
      : typeof raw.paymentLinkUrl === "string"
        ? raw.paymentLinkUrl
        : undefined;

  return {
    providerSubId,
    correlationId: input.correlationId,
    status: "PENDING_APPROVAL",
    brCode,
    qrCodeImageUrl,
    paymentLinkUrl,
    mocked: false,
  };
}

/**
 * Cancela assinatura recorrente na Woovi API v1 (`DELETE /api/v1/subscriptions/:id`).
 */
export async function cancelWooviSubscription(
  env: WooviEnv,
  providerSubId: string,
  fetchImpl: FetchLike = fetch
): Promise<CancelWooviSubscriptionResult> {
  if (!providerSubId.trim()) {
    throw new Error("Woovi: providerSubId é obrigatório para cancelamento.");
  }

  const appId = env.WOOVI_APP_ID?.trim() ?? "";
  if (!appId) {
    if (!isLocalEnvironment(env)) {
      throw new Error(
        "WOOVI_APP_ID é obrigatória fora do ambiente local (defina via `wrangler secret put WOOVI_APP_ID`)."
      );
    }
    console.log(
      "[woovi:dev-mock] cancelSubscription",
      JSON.stringify({ providerSubId })
    );
    return {
      providerSubId,
      cancelled: true,
      mocked: true,
    };
  }

  const response = await fetchImpl(
    `${WOOVI_API_BASE_URL}/api/v1/subscriptions/${encodeURIComponent(providerSubId)}`,
    {
      method: "DELETE",
      headers: {
        Authorization: appId,
        "Content-Type": "application/json",
      },
    }
  );

  if (!response.ok && response.status !== 404) {
    const errorText = await response.text().catch(() => "");
    throw new Error(
      `Woovi cancelSubscription error (${response.status}): ${errorText.slice(0, 300)}`
    );
  }

  return {
    providerSubId,
    cancelled: true,
    mocked: false,
  };
}

export function createWooviClient(
  env: WooviEnv,
  fetchImpl: FetchLike = fetch
): WooviClient {
  return {
    createPixAutoSubscription: (input) =>
      createWooviPixAutoSubscription(env, input, fetchImpl),
    cancelSubscription: (providerSubId) =>
      cancelWooviSubscription(env, providerSubId, fetchImpl),
  };
}
