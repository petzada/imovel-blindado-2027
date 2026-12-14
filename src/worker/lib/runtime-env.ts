import type { Env } from "../env";

const LOCAL_ENVIRONMENTS = new Set(["development", "dev", "local", "test"]);

/**
 * `true` apenas em ambiente local explícito: `ENVIRONMENT` local
 * (development/dev/local/test) OU, sem `ENVIRONMENT`, `BETTER_AUTH_URL`
 * ausente/localhost. `ENVIRONMENT=production` nunca é local. Usado para liberar
 * fallbacks de desenvolvimento (segredo efêmero, mock de e-mail) de forma
 * fail-closed em produção.
 */
export function isLocalEnvironment(
  env: Pick<Env, "ENVIRONMENT" | "BETTER_AUTH_URL">
): boolean {
  const environment = env.ENVIRONMENT?.trim().toLowerCase();
  if (environment === "production") return false;
  if (environment && LOCAL_ENVIRONMENTS.has(environment)) return true;
  if (environment) return false;

  const baseURL = env.BETTER_AUTH_URL?.trim();
  if (!baseURL) return true;
  try {
    const host = new URL(baseURL).hostname;
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return false;
  }
}
