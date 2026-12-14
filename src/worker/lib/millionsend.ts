import type { Env } from "../env";
import { isLocalEnvironment } from "./runtime-env";

export const MILLIONSEND_API_URL = "https://api.millionsend.com/emails";
const DEFAULT_FROM = "ImovelBlindado <noreply@imovelblindado.com.br>";

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
  idempotencyKey: string;
  /** Usado apenas para log legível em modo dev/mock (ex.: magic link). */
  debugLink?: string;
}

export interface SendEmailResult {
  id: string;
  mocked: boolean;
}

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;

export async function sendEmail(
  env: Pick<
    Env,
    "MILLIONSEND_API_KEY" | "MILLIONSEND_FROM" | "ENVIRONMENT" | "BETTER_AUTH_URL"
  >,
  input: SendEmailInput,
  fetchImpl: FetchLike = fetch
): Promise<SendEmailResult> {
  const apiKey = env.MILLIONSEND_API_KEY?.trim();
  const from = input.from ?? env.MILLIONSEND_FROM?.trim() ?? DEFAULT_FROM;

  if (!apiKey) {
    // Mock só fora de produção: em prod, sem chave, falha fechada (nunca loga
    // magic links/tokens nem "finge" envio).
    if (!isLocalEnvironment(env)) {
      throw new Error(
        "MILLIONSEND_API_KEY é obrigatório fora do ambiente local"
      );
    }
    console.log(
      "[millionsend:dev-mock]",
      JSON.stringify({
        to: input.to,
        subject: input.subject,
        idempotencyKey: input.idempotencyKey,
        ...(input.debugLink ? { link: input.debugLink } : {}),
      })
    );
    return {
      id: `mock-${input.idempotencyKey}`,
      mocked: true,
    };
  }

  const response = await fetchImpl(MILLIONSEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": input.idempotencyKey,
    },
    body: JSON.stringify({
      from,
      to: input.to,
      subject: input.subject,
      html: input.html,
      ...(input.text ? { text: input.text } : {}),
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    throw new Error(
      `MillionSend API error (${response.status}): ${errorBody.slice(0, 300)}`
    );
  }

  const data = (await response.json().catch(() => ({}))) as { id?: string };
  return {
    id: data.id ?? `ms-${input.idempotencyKey}`,
    mocked: false,
  };
}
