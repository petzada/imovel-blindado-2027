import type { Env } from "../env";
import type { FetchLike } from "./millionsend";
import { isLocalEnvironment } from "./runtime-env";

export const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Chaves secretas de TESTE da Cloudflare (sempre aprovam/reprovam qualquer token).
 * Fora do ambiente local equivalem a um bypass e por isso falham fechado.
 */
const TURNSTILE_TEST_SECRET_REGEX = /^[123]x0{31}AA$/;

export interface TurnstileVerificationResult {
  ok: boolean;
  bypassed?: boolean;
  errorCodes?: string[];
}

/**
 * Valida token Cloudflare Turnstile via `/turnstile/v0/siteverify`.
 * Bypass é permitido EXCLUSIVAMENTE quando `isLocalEnvironment(env)` é `true`
 * E `secret` está vazio. Fora do ambiente local, sem secret falha fechado.
 */
export async function verifyTurnstileToken(
  token: string | undefined | null,
  ip: string | undefined | null,
  secret: string | undefined,
  env: Pick<Env, "ENVIRONMENT" | "BETTER_AUTH_URL"> = {},
  fetchImpl: FetchLike = fetch
): Promise<TurnstileVerificationResult> {
  const trimmedSecret = secret?.trim() ?? "";

  if (!trimmedSecret) {
    if (isLocalEnvironment(env)) {
      return { ok: true, bypassed: true };
    }
    return { ok: false, errorCodes: ["missing-secret-key"] };
  }

  if (
    TURNSTILE_TEST_SECRET_REGEX.test(trimmedSecret) &&
    !isLocalEnvironment(env)
  ) {
    return { ok: false, errorCodes: ["test-secret-in-production"] };
  }

  const trimmedToken = token?.trim() ?? "";
  if (!trimmedToken) {
    return { ok: false, errorCodes: ["missing-input-response"] };
  }

  const form = new URLSearchParams();
  form.set("secret", trimmedSecret);
  form.set("response", trimmedToken);
  if (ip?.trim()) {
    form.set("remoteip", ip.trim());
  }

  const response = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });

  if (!response.ok) {
    return { ok: false, errorCodes: [`http-${response.status}`] };
  }

  const data = (await response.json().catch(() => ({}))) as {
    success?: boolean;
    "error-codes"?: string[];
  };

  if (data.success === true) {
    return { ok: true };
  }

  return {
    ok: false,
    errorCodes: Array.isArray(data["error-codes"])
      ? data["error-codes"]
      : ["verification-failed"],
  };
}
