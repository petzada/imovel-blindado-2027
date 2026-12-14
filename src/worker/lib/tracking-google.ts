import { and, eq } from "drizzle-orm";
import { type Database, trackingClaims } from "../db";
import type { Env } from "../env";
import { sha256Hex } from "./crypto";
import type { FetchLike } from "./millionsend";
import { isLocalEnvironment } from "./runtime-env";

export const GOOGLE_ADS_API_VERSION = "v18";
export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_ADS_PROVIDER = "GOOGLE_ADS";

export type GoogleConversionEventName =
  | "Lead_Express"
  | "Purchase_Pro"
  | "Purchase_Front";

export interface GoogleClickConversionInput {
  eventName: GoogleConversionEventName;
  /** Chave única de deduplicação no banco (ex.: `order:${orderId}` ou `lead:${leadId}`). */
  claimKey: string;
  /** Click ID do Google Ads (`gclid`). Sem gclid, a conversão não é enviada. */
  gclid?: string | null;
  /** Timestamp UTC em milissegundos (default: Date.now()). */
  conversionTimeMs?: number;
  /** Valor em BRL (ex.: 397.00). */
  conversionValue?: number;
  /** `order_id` para deduplicação no Google Ads (usar `order.id` em compras). */
  orderId?: string | null;
  userData?: {
    email?: string | null;
    phone?: string | null;
  };
}

export interface GoogleConversionResult {
  sent: boolean;
  skipped?: boolean;
  reason?:
    | "missing_gclid"
    | "missing_credentials"
    | "missing_conversion_action"
    | "duplicate"
    | "oauth_failed"
    | "api_error"
    | "mock_local";
  status?: number;
}

// Cache simples de access token em memória por refreshToken (expira 60s antes do TTL real)
let cachedOAuthToken: {
  refreshToken: string;
  accessToken: string;
  expiresAtMs: number;
} | null = null;

export function clearGoogleOAuthCache(): void {
  cachedOAuthToken = null;
}

/**
 * Normaliza e-mail conforme Google Enhanced Conversions: trim + lowercase e,
 * para gmail.com/googlemail.com, remove os pontos antes do domínio.
 */
export function normalizeGoogleEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf("@");
  if (at <= 0) return normalized;
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  if (domain === "gmail.com" || domain === "googlemail.com") {
    return `${local.replace(/\./g, "")}@${domain}`;
  }
  return normalized;
}

/**
 * Normaliza telefone brasileiro para E.164 (`+55DD9XXXXXXXX` ou `+55DDXXXXXXXX`).
 * Remove formatação e garante prefixo `+55` para números brasileiros.
 */
export function normalizeGooglePhoneBR(phone: string): string {
  const trimmed = phone.trim();
  if (!trimmed) return "";

  let digits = trimmed.replace(/\D+/g, "");
  if (!digits) return "";

  // Remove zero à esquerda do DDD (ex.: 011999998888 -> 11999998888)
  if (digits.startsWith("0") && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }

  // Já possui DDI 55 (12 ou 13 dígitos: 55 + DDD + 8/9 dígitos)
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) {
    return `+${digits}`;
  }

  // DDD + número nacional (10 ou 11 dígitos)
  if (digits.length === 10 || digits.length === 11) {
    return `+55${digits}`;
  }

  // Outro formato internacional com `+` explícito
  if (trimmed.startsWith("+") && digits.length >= 8 && digits.length <= 15) {
    return `+${digits}`;
  }

  return "";
}

/**
 * Formata timestamp UTC em milissegundos no formato exigido pela Google Ads API:
 * `yyyy-mm-dd hh:mm:ss+00:00`
 */
export function formatGoogleConversionDateTime(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(
    d.getUTCDate()
  )} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(
    d.getUTCSeconds()
  )}+00:00`;
}

/**
 * Monta `userIdentifiers` com SHA-256 hex (lowercase) para Enhanced Conversions.
 */
export async function buildGoogleUserIdentifiers(
  userData?: GoogleClickConversionInput["userData"]
): Promise<Array<{ hashedEmail?: string; hashedPhoneNumber?: string }>> {
  const identifiers: Array<{ hashedEmail?: string; hashedPhoneNumber?: string }> =
    [];
  if (!userData) return identifiers;

  if (userData.email?.trim()) {
    const normalized = normalizeGoogleEmail(userData.email);
    if (normalized) {
      identifiers.push({ hashedEmail: await sha256Hex(normalized) });
    }
  }

  if (userData.phone?.trim()) {
    const normalized = normalizeGooglePhoneBR(userData.phone);
    if (normalized) {
      identifiers.push({ hashedPhoneNumber: await sha256Hex(normalized) });
    }
  }

  return identifiers;
}

/**
 * Mapeia `orderKind` para o evento Google Ads correspondente.
 */
export function resolveGooglePurchaseEventName(
  orderKind: string
): "Purchase_Front" | "Purchase_Pro" {
  if (
    orderKind === "FRONT_LITE" ||
    orderKind === "FRONT_PLUS_BUMP" ||
    orderKind === "BUMP_ONLY"
  ) {
    return "Purchase_Front";
  }
  return "Purchase_Pro";
}

function resolveConversionActionId(
  env: Pick<
    Env,
    | "GOOGLE_ADS_CONVERSION_ACTION"
    | "GOOGLE_ADS_CONVERSION_ACTION_LEAD_EXPRESS"
    | "GOOGLE_ADS_CONVERSION_ACTION_PURCHASE_PRO"
    | "GOOGLE_ADS_CONVERSION_ACTION_PURCHASE_FRONT"
  >,
  eventName: GoogleConversionEventName
): string {
  switch (eventName) {
    case "Lead_Express":
      return (
        env.GOOGLE_ADS_CONVERSION_ACTION_LEAD_EXPRESS?.trim() ||
        env.GOOGLE_ADS_CONVERSION_ACTION?.trim() ||
        ""
      );
    case "Purchase_Pro":
      return (
        env.GOOGLE_ADS_CONVERSION_ACTION_PURCHASE_PRO?.trim() ||
        env.GOOGLE_ADS_CONVERSION_ACTION?.trim() ||
        ""
      );
    case "Purchase_Front":
      return (
        env.GOOGLE_ADS_CONVERSION_ACTION_PURCHASE_FRONT?.trim() ||
        env.GOOGLE_ADS_CONVERSION_ACTION?.trim() ||
        ""
      );
  }
}

function formatConversionActionResource(
  customerId: string,
  actionIdOrResource: string
): string {
  if (actionIdOrResource.startsWith("customers/")) {
    return actionIdOrResource;
  }
  return `customers/${customerId}/conversionActions/${actionIdOrResource}`;
}

async function fetchGoogleAccessToken(
  env: Pick<
    Env,
    | "GOOGLE_ADS_OAUTH_CLIENT_ID"
    | "GOOGLE_ADS_OAUTH_CLIENT_SECRET"
    | "GOOGLE_ADS_OAUTH_REFRESH_TOKEN"
  >,
  fetchImpl: FetchLike,
  nowMs: number
): Promise<string | null> {
  const clientId = env.GOOGLE_ADS_OAUTH_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.GOOGLE_ADS_OAUTH_CLIENT_SECRET?.trim() ?? "";
  const refreshToken = env.GOOGLE_ADS_OAUTH_REFRESH_TOKEN?.trim() ?? "";

  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }

  if (
    cachedOAuthToken &&
    cachedOAuthToken.refreshToken === refreshToken &&
    cachedOAuthToken.expiresAtMs > nowMs
  ) {
    return cachedOAuthToken.accessToken;
  }

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });

  const res = await fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.error(
      "[google-ec] erro ao obter OAuth access token",
      JSON.stringify({ status: res.status, body: errText.slice(0, 200) })
    );
    return null;
  }

  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    return null;
  }

  const expiresInMs = Math.max((json.expires_in ?? 3600) - 60, 60) * 1000;
  cachedOAuthToken = {
    refreshToken,
    accessToken: json.access_token,
    expiresAtMs: nowMs + expiresInMs,
  };
  return json.access_token;
}

/**
 * Envia conversão para a Google Ads API (`uploadClickConversions`).
 * - Sem `gclid`: não envia (retorna `skipped: true, reason: "missing_gclid"`).
 * - Sem credenciais `GOOGLE_ADS_*`: no-op logado sem vazar PII.
 */
export async function uploadGoogleClickConversion(
  env: Env,
  input: GoogleClickConversionInput,
  fetchImpl: FetchLike = fetch,
  nowMs: number = Date.now()
): Promise<GoogleConversionResult> {
  const gclid = input.gclid?.trim() ?? "";
  if (!gclid) {
    return { sent: false, skipped: true, reason: "missing_gclid" };
  }

  const customerId = (env.GOOGLE_ADS_CUSTOMER_ID?.trim() ?? "").replace(
    /\D+/g,
    ""
  );
  const developerToken = env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim() ?? "";
  const refreshToken = env.GOOGLE_ADS_OAUTH_REFRESH_TOKEN?.trim() ?? "";
  const clientId = env.GOOGLE_ADS_OAUTH_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.GOOGLE_ADS_OAUTH_CLIENT_SECRET?.trim() ?? "";
  const actionId = resolveConversionActionId(env, input.eventName);

  if (
    !customerId ||
    !developerToken ||
    !refreshToken ||
    !clientId ||
    !clientSecret
  ) {
    console.log(
      isLocalEnvironment(env) ? "[google-ec:mock]" : "[google-ec:noop]",
      JSON.stringify({
        reason: "missing_credentials",
        eventName: input.eventName,
        claimKey: input.claimKey,
        orderId: input.orderId ?? null,
      })
    );
    return { sent: false, skipped: true, reason: "missing_credentials" };
  }

  if (!actionId) {
    console.log(
      "[google-ec:noop]",
      JSON.stringify({
        reason: "missing_conversion_action",
        eventName: input.eventName,
        claimKey: input.claimKey,
      })
    );
    return { sent: false, skipped: true, reason: "missing_conversion_action" };
  }

  const accessToken = await fetchGoogleAccessToken(env, fetchImpl, nowMs);
  if (!accessToken) {
    return { sent: false, reason: "oauth_failed" };
  }

  const userIdentifiers = await buildGoogleUserIdentifiers(input.userData);
  const conversion: Record<string, unknown> = {
    gclid,
    conversionAction: formatConversionActionResource(customerId, actionId),
    conversionDateTime: formatGoogleConversionDateTime(
      input.conversionTimeMs ?? nowMs
    ),
    currencyCode: "BRL",
    ...(input.conversionValue !== undefined
      ? { conversionValue: input.conversionValue }
      : {}),
    ...(input.orderId?.trim() ? { orderId: input.orderId.trim() } : {}),
    ...(userIdentifiers.length > 0 ? { userIdentifiers } : {}),
  };

  const url = `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${encodeURIComponent(
    customerId
  )}:uploadClickConversions`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${accessToken}`,
    "developer-token": developerToken,
  };
  const loginCustomerId = (env.GOOGLE_ADS_LOGIN_CUSTOMER_ID?.trim() ?? "").replace(
    /\D+/g,
    ""
  );
  if (loginCustomerId) {
    headers["login-customer-id"] = loginCustomerId;
  }

  const response = await fetchImpl(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      conversions: [conversion],
      partialFailure: true,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    console.error(
      "[google-ec] erro ao enviar uploadClickConversions",
      JSON.stringify({
        status: response.status,
        eventName: input.eventName,
        claimKey: input.claimKey,
        body: errText.slice(0, 200),
      })
    );
    return { sent: false, status: response.status, reason: "api_error" };
  }

  // Com `partialFailure: true`, a API responde 200 mesmo quando a conversão é rejeitada
  // (ex.: gclid inválido/expirado). Registra o erro sem PII; o claim é mantido (não há
  // ganho em reenviar a mesma conversão rejeitada).
  const payload = (await response.json().catch(() => null)) as {
    partialFailureError?: { code?: number; message?: string };
  } | null;
  if (payload?.partialFailureError) {
    console.error(
      "[google-ec] conversão rejeitada (partial failure)",
      JSON.stringify({
        eventName: input.eventName,
        claimKey: input.claimKey,
        code: payload.partialFailureError.code ?? null,
        message: (payload.partialFailureError.message ?? "").slice(0, 200),
      })
    );
    return { sent: false, skipped: true, reason: "api_error", status: response.status };
  }

  return { sent: true, status: response.status };
}

/**
 * Disparo atômico 1x via tabela `tracking_claims (provider='GOOGLE_ADS', claim_key)`:
 * - Sem `gclid`: não grava claim e não envia.
 * - Com `gclid`: tenta inserir o claim; se já existe, retorna `duplicate`.
 * - Se falhar por erro de rede/HTTP/OAuth, libera o claim para permitir retentativa.
 */
export async function sendGoogleConversionOnce(
  db: Database,
  env: Env,
  input: GoogleClickConversionInput,
  fetchImpl: FetchLike = fetch,
  nowMs: number = Date.now()
): Promise<GoogleConversionResult> {
  if (!input.gclid?.trim()) {
    return { sent: false, skipped: true, reason: "missing_gclid" };
  }

  let claimed = false;
  try {
    await db.insert(trackingClaims).values({
      provider: GOOGLE_ADS_PROVIDER,
      claimKey: input.claimKey,
      eventName: input.eventName,
      createdAt: nowMs,
    });
    claimed = true;
  } catch {
    claimed = false;
  }

  if (!claimed) {
    return { sent: false, skipped: true, reason: "duplicate" };
  }

  try {
    const result = await uploadGoogleClickConversion(
      env,
      input,
      fetchImpl,
      nowMs
    );
    if (!result.sent && !result.skipped) {
      await db
        .delete(trackingClaims)
        .where(
          and(
            eq(trackingClaims.provider, GOOGLE_ADS_PROVIDER),
            eq(trackingClaims.claimKey, input.claimKey)
          )
        );
    }
    return result;
  } catch (error) {
    await db
      .delete(trackingClaims)
      .where(
        and(
          eq(trackingClaims.provider, GOOGLE_ADS_PROVIDER),
          eq(trackingClaims.claimKey, input.claimKey)
        )
      )
      .catch(() => undefined);
    throw error;
  }
}

/**
 * Expõe configuração pública da tag Google Ads (apenas IDs/labels públicos, sem segredos).
 */
export function getPublicGoogleAdsConfig(
  env: Pick<
    Env,
    | "GOOGLE_ADS_TAG_ID"
    | "GOOGLE_ADS_CONVERSION_LABEL_LEAD"
    | "GOOGLE_ADS_CONVERSION_LABEL_PRO"
    | "GOOGLE_ADS_CONVERSION_LABEL_FRONT"
  >
): {
  tagId: string | null;
  labels: {
    leadExpress: string | null;
    purchasePro: string | null;
    purchaseFront: string | null;
  };
} {
  const rawTagId = env.GOOGLE_ADS_TAG_ID?.trim() ?? "";
  const tagId = /^AW-\d{5,20}$/.test(rawTagId) ? rawTagId : null;
  const cleanLabel = (val?: string) => {
    const t = val?.trim() ?? "";
    return /^[A-Za-z0-9_-]{4,64}$/.test(t) ? t : null;
  };
  return {
    tagId,
    labels: {
      leadExpress: cleanLabel(env.GOOGLE_ADS_CONVERSION_LABEL_LEAD),
      purchasePro: cleanLabel(env.GOOGLE_ADS_CONVERSION_LABEL_PRO),
      purchaseFront: cleanLabel(env.GOOGLE_ADS_CONVERSION_LABEL_FRONT),
    },
  };
}
