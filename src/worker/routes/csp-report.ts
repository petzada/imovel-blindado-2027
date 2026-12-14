import { Hono } from "hono";
import { createIpRateLimitMiddleware } from "../middleware/rate-limit";
import type { AppBindings } from "../middleware/require-auth";

export const MAX_CSP_REPORT_BYTES = 16 * 1024;
const MAX_REPORTS_PER_REQUEST = 10;

const ALLOWED_CONTENT_TYPES = new Set([
  "application/csp-report",
  "application/reports+json",
  "application/json",
]);

function normalizeContentType(header: string | undefined): string {
  return (header ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * Remove query string e fragmento de URLs HTTP(S) para evitar logar tokens,
 * e-mails ou qualquer PII nos Workers Logs.
 */
function sanitizeUri(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://")
  ) {
    try {
      const parsed = new URL(trimmed);
      return `${parsed.origin}${parsed.pathname}`.slice(0, 200);
    } catch {
      return "invalid-url";
    }
  }

  // Keywords/esquemas (ex.: "inline", "eval", "data", "blob", "about", "wasm-eval")
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx > 0) {
    return trimmed.slice(0, colonIdx).toLowerCase().slice(0, 40);
  }
  // Caminhos relativos: remove query string e fragmento
  return trimmed.split(/[?#]/)[0]!.slice(0, 80);
}

async function readBodyWithLimit(
  request: Request,
  limit: number
): Promise<Uint8Array | "too_large" | "error"> {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return "too_large";
      }
      chunks.push(value);
    }
  } catch {
    return "error";
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function sanitizeDirective(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // Mantém apenas o nome da diretiva (primeiro token) para evitar logar nonces/política inteira
  return trimmed.split(/\s+/)[0]?.slice(0, 64);
}

function sanitizePositiveInt(raw: unknown): number | undefined {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 10_000_000) return undefined;
  return n;
}

interface SanitizedCspViolation {
  event: "csp_violation";
  format: "csp-report" | "reports+json";
  documentUri?: string;
  blockedUri?: string;
  effectiveDirective?: string;
  violatedDirective?: string;
  disposition?: string;
  statusCode?: number;
  sourceFile?: string;
  lineNumber?: number;
  columnNumber?: number;
}

function extractReports(parsed: unknown): SanitizedCspViolation[] {
  const results: SanitizedCspViolation[] = [];

  if (Array.isArray(parsed)) {
    for (const item of parsed.slice(0, MAX_REPORTS_PER_REQUEST)) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      const type = typeof entry.type === "string" ? entry.type : "";
      if (type && type !== "csp-violation") continue;
      const body =
        entry.body && typeof entry.body === "object"
          ? (entry.body as Record<string, unknown>)
          : null;
      if (!body) continue;

      const disposition =
        body.disposition === "enforce" || body.disposition === "report"
          ? body.disposition
          : undefined;

      results.push({
        event: "csp_violation",
        format: "reports+json",
        documentUri: sanitizeUri(body.documentURL ?? entry.url),
        blockedUri: sanitizeUri(body.blockedURL),
        effectiveDirective: sanitizeDirective(body.effectiveDirective),
        disposition,
        statusCode: sanitizePositiveInt(body.statusCode),
        sourceFile: sanitizeUri(body.sourceFile),
        lineNumber: sanitizePositiveInt(body.lineNumber),
        columnNumber: sanitizePositiveInt(body.columnNumber),
      });
    }
    return results;
  }

  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    const body =
      obj["csp-report"] && typeof obj["csp-report"] === "object"
        ? (obj["csp-report"] as Record<string, unknown>)
        : obj;

    const disposition =
      body.disposition === "enforce" || body.disposition === "report"
        ? body.disposition
        : undefined;

    results.push({
      event: "csp_violation",
      format: "csp-report",
      documentUri: sanitizeUri(body["document-uri"]),
      blockedUri: sanitizeUri(body["blocked-uri"]),
      effectiveDirective: sanitizeDirective(body["effective-directive"]),
      violatedDirective: sanitizeDirective(body["violated-directive"]),
      disposition,
      statusCode: sanitizePositiveInt(body["status-code"]),
      sourceFile: sanitizeUri(body["source-file"]),
      lineNumber: sanitizePositiveInt(body["line-number"]),
      columnNumber: sanitizePositiveInt(body["column-number"]),
    });
  }

  return results;
}

export function createCspReportRoutes() {
  const routes = new Hono<AppBindings>();

  routes.use(
    "/api/csp-report",
    createIpRateLimitMiddleware(
      (env) => env.CSP_REPORT_RATE_LIMITER ?? env.QUIZ_RATE_LIMITER,
      "csp-report"
    )
  );

  routes.post("/api/csp-report", async (c) => {
    const contentType = normalizeContentType(c.req.header("content-type"));
    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
      return c.json({ code: "UNSUPPORTED_MEDIA_TYPE" }, 415);
    }

    const contentLengthHeader = c.req.header("content-length");
    if (contentLengthHeader) {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > MAX_CSP_REPORT_BYTES) {
        return c.json({ code: "PAYLOAD_TOO_LARGE" }, 413);
      }
    }

    // Lê o corpo em stream e aborta assim que exceder o limite, mesmo sem
    // Content-Length (chunked) ou com Content-Length falso.
    const rawBytes = await readBodyWithLimit(c.req.raw, MAX_CSP_REPORT_BYTES);
    if (rawBytes === "too_large") {
      return c.json({ code: "PAYLOAD_TOO_LARGE" }, 413);
    }
    if (rawBytes === "error") {
      return c.json({ code: "INVALID_PAYLOAD" }, 400);
    }

    if (rawBytes.byteLength === 0) {
      return c.body(null, 204);
    }

    let parsed: unknown;
    try {
      const text = new TextDecoder("utf-8").decode(rawBytes);
      parsed = JSON.parse(text);
    } catch {
      return c.json({ code: "INVALID_JSON" }, 400);
    }

    const reports = extractReports(parsed);
    for (const report of reports) {
      console.log(JSON.stringify(report));
    }

    return c.body(null, 204);
  });

  return routes;
}
