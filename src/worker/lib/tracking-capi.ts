import type { Env } from "../env";
import { sha256Hex } from "./crypto";
import type { FetchLike } from "./millionsend";

export const META_GRAPH_API_VERSION = "v21.0";

export interface MetaCapiEventInput {
  eventName: "Lead" | "InitiateCheckout" | "Purchase" | "ViewContent";
  eventId: string;
  eventTimeSeconds?: number;
  eventSourceUrl?: string | null;
  userData: {
    email?: string | null;
    phone?: string | null;
    name?: string | null;
    clientIpAddress?: string | null;
    clientUserAgent?: string | null;
    fbp?: string | null;
    fbc?: string | null;
  };
  customData?: {
    currency?: string;
    value?: number;
    contentIds?: string[];
    contentName?: string;
  };
}

export interface MetaCapiResult {
  sent: boolean;
  skipped?: boolean;
  status?: number;
}

/**
 * Normaliza e-mail conforme especificação Meta CAPI: trim + lowercase.
 */
export function normalizeMetaEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Normaliza telefone brasileiro conforme Meta CAPI (Doc 06 §1.1):
 * apenas dígitos com prefixo `55` quando DDD+número (10 ou 11 dígitos).
 */
export function normalizeMetaPhone(phone: string): string {
  const digits = phone.replace(/\D+/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && digits.length >= 12) {
    return digits;
  }
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

/**
 * Normaliza primeiro nome conforme Meta CAPI:
 * primeiro token, trim, lowercase e remoção de acentos.
 */
export function normalizeMetaFirstName(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0] ?? "";
  return first
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

export async function buildMetaUserData(
  input: MetaCapiEventInput["userData"]
): Promise<Record<string, unknown>> {
  const userData: Record<string, unknown> = {
    country: [await sha256Hex("br")],
  };

  if (input.email?.trim()) {
    const normalized = normalizeMetaEmail(input.email);
    if (normalized) {
      userData.em = [await sha256Hex(normalized)];
    }
  }

  if (input.phone?.trim()) {
    const normalized = normalizeMetaPhone(input.phone);
    if (normalized) {
      userData.ph = [await sha256Hex(normalized)];
    }
  }

  if (input.name?.trim()) {
    const normalized = normalizeMetaFirstName(input.name);
    if (normalized) {
      userData.fn = [await sha256Hex(normalized)];
    }
  }

  if (input.clientIpAddress?.trim()) {
    userData.client_ip_address = input.clientIpAddress.trim();
  }
  if (input.clientUserAgent?.trim()) {
    userData.client_user_agent = input.clientUserAgent.trim();
  }
  if (input.fbp?.trim()) {
    userData.fbp = input.fbp.trim();
  }
  if (input.fbc?.trim()) {
    userData.fbc = input.fbc.trim();
  }

  return userData;
}

/**
 * Envia evento para Meta Conversions API (`v21.0`) com SHA-256 server-side.
 * Se `META_PIXEL_ID` ou `META_CAPI_TOKEN` estiverem ausentes, executa no-op
 * logado sem vazar PII. Deve sempre ser disparado em `executionCtx.waitUntil`.
 */
export async function sendMetaCapiEvent(
  env: Pick<Env, "META_PIXEL_ID" | "META_CAPI_TOKEN">,
  input: MetaCapiEventInput,
  fetchImpl: FetchLike = fetch
): Promise<MetaCapiResult> {
  const pixelId = env.META_PIXEL_ID?.trim() ?? "";
  const accessToken = env.META_CAPI_TOKEN?.trim() ?? "";

  if (!pixelId || !accessToken) {
    console.log(
      "[meta-capi:noop]",
      JSON.stringify({
        reason: "missing_credentials",
        eventName: input.eventName,
        eventId: input.eventId,
      })
    );
    return { sent: false, skipped: true };
  }

  const userData = await buildMetaUserData(input.userData);
  const eventPayload: Record<string, unknown> = {
    event_name: input.eventName,
    event_time: input.eventTimeSeconds ?? Math.floor(Date.now() / 1000),
    event_id: input.eventId,
    action_source: "website",
    ...(input.eventSourceUrl?.trim()
      ? { event_source_url: input.eventSourceUrl.trim() }
      : {}),
    user_data: userData,
    ...(input.customData
      ? {
          custom_data: {
            currency: input.customData.currency ?? "BRL",
            ...(input.customData.value !== undefined
              ? { value: input.customData.value }
              : {}),
            ...(input.customData.contentIds
              ? { content_ids: input.customData.contentIds }
              : {}),
            ...(input.customData.contentName
              ? { content_name: input.customData.contentName }
              : {}),
          },
        }
      : {}),
  };

  const url = `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${encodeURIComponent(
    pixelId
  )}/events?access_token=${encodeURIComponent(accessToken)}`;

  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ data: [eventPayload] }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    console.error(
      "[meta-capi] erro ao enviar evento",
      JSON.stringify({
        status: response.status,
        eventName: input.eventName,
        eventId: input.eventId,
        body: errText.slice(0, 200),
      })
    );
    return { sent: false, status: response.status };
  }

  return { sent: true, status: response.status };
}

/**
 * Executa uma promessa em background via `executionCtx.waitUntil` quando
 * disponível (Cloudflare Workers), ou com captura segura em testes sem `ctx`.
 */
export function runInWaitUntil(
  c: { executionCtx?: { waitUntil: (promise: Promise<unknown>) => void } },
  task: Promise<unknown>
): void {
  const safeTask = task.catch((err) => {
    console.error(
      "[background-task] erro não tratado",
      err instanceof Error ? err.message : String(err)
    );
  });

  try {
    if (c.executionCtx && typeof c.executionCtx.waitUntil === "function") {
      c.executionCtx.waitUntil(safeTask);
      return;
    }
  } catch {
    // Em Hono `app.request()` sem executionCtx, acessar `c.executionCtx` lança erro.
  }
  void safeTask;
}
