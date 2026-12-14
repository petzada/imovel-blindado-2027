import type { MiddlewareHandler } from "hono";
import type { Env } from "../env";
import type { AppBindings } from "./require-auth";

export const CSP_REPORT_ENDPOINT = "/api/csp-report";
export const CSP_REPORT_GROUP = "csp-endpoint";

export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function isAppPath(pathname: string): boolean {
  return pathname === "/app" || pathname.startsWith("/app/");
}

export function isCspEnforced(env?: Pick<Env, "CSP_ENFORCE">): boolean {
  return env?.CSP_ENFORCE?.trim().toLowerCase() === "true";
}

export interface BuildCspPolicyOptions {
  nonce: string;
  allowUnsafeEval: boolean;
}

export function buildCspPolicy({
  nonce,
  allowUnsafeEval,
}: BuildCspPolicyOptions): string {
  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    ...(allowUnsafeEval ? ["'unsafe-eval'"] : []),
    "https://connect.facebook.net",
    "https://www.googletagmanager.com",
    "https://challenges.cloudflare.com",
    "https://abacatepay.com",
    "https://*.abacatepay.com",
    "https://googleads.g.doubleclick.net",
    "https://www.google.com",
    "https://www.googleadservices.com",
  ];

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self' https://accounts.google.com https://abacatepay.com https://*.abacatepay.com https://www.facebook.com",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://www.facebook.com https://www.google-analytics.com https://www.googletagmanager.com https://www.google.com https://www.google.com.br https://googleads.g.doubleclick.net https://www.googleadservices.com https://api.woovi.com https://*.woovi.com https://api.openpix.com.br https://*.openpix.com.br",
    "font-src 'self' data:",
    "connect-src 'self' https://viacep.com.br https://api.abacatepay.com https://abacatepay.com https://*.abacatepay.com https://challenges.cloudflare.com https://connect.facebook.net https://www.facebook.com https://www.google-analytics.com https://region1.google-analytics.com https://www.googletagmanager.com https://googleads.g.doubleclick.net https://www.google.com https://www.googleadservices.com",
    "frame-src 'self' https://challenges.cloudflare.com https://abacatepay.com https://*.abacatepay.com https://www.googletagmanager.com https://td.doubleclick.net",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    `report-uri ${CSP_REPORT_ENDPOINT}`,
    `report-to ${CSP_REPORT_GROUP}`,
  ];

  return directives.join("; ");
}

/**
 * Aplica Content-Security-Policy-Report-Only (ou Content-Security-Policy quando
 * `CSP_ENFORCE=true`) e Reporting-Endpoints a todas as respostas `text/html`,
 * incluindo páginas SSR e o fallback `index.html` servido via ASSETS.
 */
export function createCspMiddleware(): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const nonce = generateCspNonce();
    c.set("cspNonce", nonce);

    await next();

    const contentType = c.res.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.includes("text/html")) {
      return;
    }

    const pathname = new URL(c.req.url).pathname;
    const policy = buildCspPolicy({
      nonce,
      allowUnsafeEval: isAppPath(pathname),
    });
    const headerName = isCspEnforced(c.env)
      ? "Content-Security-Policy"
      : "Content-Security-Policy-Report-Only";

    // Clona a Response para suportar respostas com Headers imutáveis (ex.: ASSETS.fetch).
    const headers = new Headers(c.res.headers);
    headers.set(headerName, policy);
    headers.set(
      "Reporting-Endpoints",
      `${CSP_REPORT_GROUP}="${CSP_REPORT_ENDPOINT}"`
    );

    c.res = new Response(c.res.body, {
      status: c.res.status,
      statusText: c.res.statusText,
      headers,
    });
  };
}
