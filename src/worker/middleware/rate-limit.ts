import type { MiddlewareHandler } from "hono";
import type { Env, RateLimitBinding } from "../env";
import type { AppBindings } from "./require-auth";

function getClientIp(headers: Headers): string {
  return (
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/**
 * Middleware de rate limiting por IP usando o binding nativo do Cloudflare
 * Workers (`ratelimits` no `wrangler.jsonc`).
 * Quando o binding está ausente (ex.: testes unitários/ambiente local sem
 * binding configurado), atua como no-op.
 */
export function createIpRateLimitMiddleware(
  getBinding: (env: Env) => RateLimitBinding | undefined,
  keyPrefix: string
): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const limiter = getBinding(c.env);
    if (!limiter) {
      await next();
      return;
    }

    const ip = getClientIp(c.req.raw.headers);
    const { success } = await limiter.limit({ key: `${keyPrefix}:${ip}` });
    if (!success) {
      return c.json({ code: "RATE_LIMITED" }, 429);
    }

    await next();
  };
}
