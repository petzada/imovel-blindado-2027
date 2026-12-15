import type { Env } from "../env";
import type { FetchLike } from "./millionsend";
import { isLocalEnvironment } from "./runtime-env";
import { MAX_CARD_INSTALLMENTS } from "./installments";

export const ABACATEPAY_API_BASE_URL = "https://api.abacatepay.com";

export interface AbacateCustomerInput {
  name: string;
  email: string;
  taxId?: string;
  cellphone?: string;
}

export interface CreateCardChargeInput {
  amountCents: number;
  /** Token single-use do abacatepay.js (`ctok_...`). Mutuamente exclusivo com `cardToken`. */
  token?: string;
  /** Token reutilizável salvo para 1-Click/renovação. Mutuamente exclusivo com `token`. */
  cardToken?: string;
  installmentCount: number;
  passFeesToCustomer?: boolean;
  customer?: AbacateCustomerInput;
  description?: string;
  externalId?: string;
  metadata?: Record<string, string>;
}

export interface CreateCardChargeResult {
  id: string;
  status: "APPROVED" | "PAID" | "PENDING" | "FAILED";
  cardToken?: string;
  brand?: string;
  last4?: string;
  mocked: boolean;
}

export interface CreatePixChargeInput {
  amountCents: number;
  description: string;
  expiresInSeconds?: number;
  externalId: string;
  customer?: AbacateCustomerInput;
  metadata?: Record<string, string>;
}

export interface CreatePixChargeResult {
  id: string;
  status: "PENDING" | "PAID" | "EXPIRED";
  brCode: string;
  brCodeBase64: string;
  expiresAt: string;
  mocked: boolean;
}

export interface GetChargeResult {
  id: string;
  status: string;
  amountCents?: number;
  mocked: boolean;
}

export interface RefundChargeResult {
  id: string;
  status: "REFUNDED" | "PENDING";
  mocked: boolean;
}

export interface AbacatePayClient {
  createCardCharge(
    input: CreateCardChargeInput
  ): Promise<CreateCardChargeResult>;
  createPixCharge(input: CreatePixChargeInput): Promise<CreatePixChargeResult>;
  getCharge(chargeId: string): Promise<GetChargeResult>;
  refundCharge(
    chargeId: string,
    amountCents?: number
  ): Promise<RefundChargeResult>;
}

type AbacateEnv = Pick<
  Env,
  "ABACATEPAY_API_KEY" | "ENVIRONMENT" | "BETTER_AUTH_URL"
>;

/**
 * Valida a regra crítica da AbacatePay v2 (Doc 02 §3.3):
 * NUNCA enviar `token` e `cardToken` simultaneamente — sempre XOR.
 */
export function assertCardTokenXor(
  input: Pick<CreateCardChargeInput, "token" | "cardToken">
): void {
  const hasToken = Boolean(input.token?.trim());
  const hasCardToken = Boolean(input.cardToken?.trim());

  if (hasToken && hasCardToken) {
    throw new Error(
      "AbacatePay: não é permitido enviar 'token' e 'cardToken' simultaneamente."
    );
  }
  if (!hasToken && !hasCardToken) {
    throw new Error(
      "AbacatePay: informe exatamente um entre 'token' ou 'cardToken'."
    );
  }
}

function deterministicMockSuffix(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function createMockPixQrSvgBase64(chargeId: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180"><rect width="100%" height="100%" fill="#fff"/><text x="12" y="95" font-family="monospace" font-size="12" fill="#111">MOCK PIX ${chargeId}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

/**
 * Client tipado da AbacatePay API v2 (Doc 02 §3.3).
 *
 * Suposições de payload documentadas:
 * 1. `POST /v2/transparents/create` retorna `{ data: { id, status, cardToken?, card?: { brand?, last4? }, brCode?, brCodeBase64?, expiresAt? } }`
 *    (também aceita campos na raiz caso a API devolva sem envelope `data`).
 * 2. Consulta de cobrança usa `GET /v2/transparents/get?id={chargeId}`.
 * 3. Reembolso usa `POST /v2/transparents/refund` com `{ id: chargeId, amount? }`.
 * 4. Fallback dev/mock determinístico só é ativado quando `ABACATEPAY_API_KEY`
 *    está vazia E `isLocalEnvironment(env)` é `true`. Fora do ambiente local,
 *    falha fechada imediatamente.
 */
export function createAbacatePayClient(
  env: AbacateEnv,
  fetchImpl: FetchLike = fetch
): AbacatePayClient {
  const apiKey = env.ABACATEPAY_API_KEY?.trim() ?? "";

  const ensureConfiguredOrMock = (): boolean => {
    if (apiKey) return false;
    if (!isLocalEnvironment(env)) {
      throw new Error(
        "ABACATEPAY_API_KEY é obrigatória fora do ambiente local (defina via `wrangler secret put ABACATEPAY_API_KEY`)."
      );
    }
    return true;
  };

  async function requestJson<T>(
    path: string,
    init: RequestInit
  ): Promise<T> {
    const response = await fetchImpl(`${ABACATEPAY_API_BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `AbacatePay API error (${response.status}): ${errorText.slice(0, 300)}`
      );
    }

    return (await response.json()) as T;
  }

  return {
    async createCardCharge(
      input: CreateCardChargeInput
    ): Promise<CreateCardChargeResult> {
      assertCardTokenXor(input);

      if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        throw new Error("AbacatePay: amountCents deve ser inteiro positivo.");
      }
      if (
        !Number.isInteger(input.installmentCount) ||
        input.installmentCount < 1 ||
        input.installmentCount > MAX_CARD_INSTALLMENTS
      ) {
        throw new Error(
          `AbacatePay: installmentCount deve ser inteiro entre 1 e ${MAX_CARD_INSTALLMENTS}.`
        );
      }

      if (ensureConfiguredOrMock()) {
        const suffix = deterministicMockSuffix(
          input.externalId ?? `${input.amountCents}:${input.installmentCount}`
        );
        const chargeId = `mock_card_${suffix}`;
        const savedCardToken = input.cardToken
          ? input.cardToken
          : `mock_ctoken_${suffix}`;
        console.log(
          "[abacatepay:dev-mock] createCardCharge",
          JSON.stringify({
            chargeId,
            amountCents: input.amountCents,
            installmentCount: input.installmentCount,
            oneClick: Boolean(input.cardToken),
          })
        );
        return {
          id: chargeId,
          status: "APPROVED",
          cardToken: savedCardToken,
          brand: "VISA",
          last4: "4242",
          mocked: true,
        };
      }

      const dataPayload: Record<string, unknown> = {
        amount: input.amountCents,
        installmentCount: input.installmentCount,
        ...(input.token ? { token: input.token } : {}),
        ...(input.cardToken ? { cardToken: input.cardToken } : {}),
        ...(input.passFeesToCustomer ?? input.installmentCount > 1
          ? { passFeesToCustomer: true }
          : {}),
        ...(input.customer ? { customer: input.customer } : {}),
        ...(input.description ? { description: input.description } : {}),
        ...(input.externalId ? { externalId: input.externalId } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
      };

      const raw = await requestJson<Record<string, unknown>>(
        "/v2/transparents/create",
        {
          method: "POST",
          body: JSON.stringify({
            method: "CARD",
            data: dataPayload,
          }),
        }
      );

      const data =
        (raw.data as Record<string, unknown> | undefined) ?? raw;
      const card = data.card as Record<string, unknown> | undefined;
      const statusRaw = String(data.status ?? "PENDING").toUpperCase();
      const status: CreateCardChargeResult["status"] =
        statusRaw === "APPROVED" ||
        statusRaw === "PAID" ||
        statusRaw === "FAILED"
          ? (statusRaw as CreateCardChargeResult["status"])
          : "PENDING";

      return {
        id: String(data.id ?? ""),
        status,
        cardToken:
          typeof data.cardToken === "string" ? data.cardToken : undefined,
        brand:
          typeof card?.brand === "string"
            ? card.brand
            : typeof data.brand === "string"
              ? data.brand
              : undefined,
        last4:
          typeof card?.last4 === "string"
            ? card.last4
            : typeof data.last4 === "string"
              ? data.last4
              : undefined,
        mocked: false,
      };
    },

    async createPixCharge(
      input: CreatePixChargeInput
    ): Promise<CreatePixChargeResult> {
      if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
        throw new Error("AbacatePay: amountCents deve ser inteiro positivo.");
      }

      const expiresIn = input.expiresInSeconds ?? 900;

      if (ensureConfiguredOrMock()) {
        const suffix = deterministicMockSuffix(input.externalId);
        const chargeId = `mock_pix_${suffix}`;
        const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
        const brCode = `00020126580014BR.GOV.BCB.PIX0136mock-${suffix}-imovelblindado5204000053039865802BR5914IMOVELBLINDADO6009SAOPAULO62070503***6304MOCK`;
        console.log(
          "[abacatepay:dev-mock] createPixCharge",
          JSON.stringify({
            chargeId,
            amountCents: input.amountCents,
            externalId: input.externalId,
          })
        );
        return {
          id: chargeId,
          status: "PENDING",
          brCode,
          brCodeBase64: createMockPixQrSvgBase64(chargeId),
          expiresAt,
          mocked: true,
        };
      }

      const raw = await requestJson<Record<string, unknown>>(
        "/v2/transparents/create",
        {
          method: "POST",
          body: JSON.stringify({
            method: "PIX",
            data: {
              amount: input.amountCents,
              description: input.description,
              expiresIn,
              externalId: input.externalId,
              ...(input.customer ? { customer: input.customer } : {}),
              ...(input.metadata ? { metadata: input.metadata } : {}),
            },
          }),
        }
      );

      const data =
        (raw.data as Record<string, unknown> | undefined) ?? raw;

      return {
        id: String(data.id ?? ""),
        status:
          String(data.status ?? "PENDING").toUpperCase() === "PAID"
            ? "PAID"
            : "PENDING",
        brCode: String(data.brCode ?? ""),
        brCodeBase64: String(data.brCodeBase64 ?? ""),
        expiresAt:
          typeof data.expiresAt === "string"
            ? data.expiresAt
            : new Date(Date.now() + expiresIn * 1000).toISOString(),
        mocked: false,
      };
    },

    async getCharge(chargeId: string): Promise<GetChargeResult> {
      if (!chargeId.trim()) {
        throw new Error("AbacatePay: chargeId é obrigatório.");
      }

      if (ensureConfiguredOrMock()) {
        return {
          id: chargeId,
          status: chargeId.startsWith("mock_card_") ? "PAID" : "PENDING",
          mocked: true,
        };
      }

      const raw = await requestJson<Record<string, unknown>>(
        `/v2/transparents/get?id=${encodeURIComponent(chargeId)}`,
        { method: "GET" }
      );
      const data =
        (raw.data as Record<string, unknown> | undefined) ?? raw;

      return {
        id: String(data.id ?? chargeId),
        status: String(data.status ?? "PENDING").toUpperCase(),
        amountCents:
          typeof data.amount === "number" ? data.amount : undefined,
        mocked: false,
      };
    },

    async refundCharge(
      chargeId: string,
      amountCents?: number
    ): Promise<RefundChargeResult> {
      if (!chargeId.trim()) {
        throw new Error("AbacatePay: chargeId é obrigatório para reembolso.");
      }

      if (ensureConfiguredOrMock()) {
        console.log(
          "[abacatepay:dev-mock] refundCharge",
          JSON.stringify({ chargeId, amountCents })
        );
        return {
          id: chargeId,
          status: "REFUNDED",
          mocked: true,
        };
      }

      const raw = await requestJson<Record<string, unknown>>(
        "/v2/transparents/refund",
        {
          method: "POST",
          body: JSON.stringify({
            id: chargeId,
            ...(amountCents !== undefined ? { amount: amountCents } : {}),
          }),
        }
      );
      const data =
        (raw.data as Record<string, unknown> | undefined) ?? raw;

      return {
        id: String(data.id ?? chargeId),
        status:
          String(data.status ?? "REFUNDED").toUpperCase() === "PENDING"
            ? "PENDING"
            : "REFUNDED",
        mocked: false,
      };
    },
  };
}
