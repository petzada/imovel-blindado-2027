import { Hono, type MiddlewareHandler } from "hono";
import type { AppBindings } from "../middleware/require-auth";

const ALLOWED_PATH_RE = /^[a-z0-9/_.-]+$/;
const ALLOWED_EXTENSIONS: Record<string, string> = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".m4s": "video/iso.segment",
  ".mp4": "video/mp4",
  ".vtt": "text/vtt; charset=utf-8",
};

export function validateMediaPath(
  rawPath: string
): { ok: true; key: string; contentType: string } | { ok: false; reason: string } {
  if (!rawPath || rawPath.length > 256) {
    return { ok: false, reason: "path ausente ou muito longo" };
  }
  if (rawPath.startsWith("/") || rawPath.endsWith("/")) {
    return { ok: false, reason: "path não pode iniciar ou terminar com /" };
  }
  if (!ALLOWED_PATH_RE.test(rawPath)) {
    return { ok: false, reason: "caracteres inválidos no path" };
  }
  if (rawPath.includes("..") || rawPath.includes("//")) {
    return { ok: false, reason: "sequência de traversal não permitida" };
  }
  if (!rawPath.startsWith("guides/")) {
    return { ok: false, reason: "path deve iniciar com guides/" };
  }

  const dotIdx = rawPath.lastIndexOf(".");
  if (dotIdx === -1) {
    return { ok: false, reason: "extensão ausente" };
  }
  const ext = rawPath.slice(dotIdx);
  const contentType = ALLOWED_EXTENSIONS[ext];
  if (!contentType) {
    return { ok: false, reason: "extensão não permitida" };
  }

  return { ok: true, key: rawPath, contentType };
}

type ParsedRange =
  | { kind: "slice"; start: number; end?: number }
  | { kind: "suffix"; suffix: number };

function parseRangeHeader(header: string): ParsedRange | null {
  const trimmed = header.trim();
  if (!trimmed.startsWith("bytes=")) return null;
  const spec = trimmed.slice("bytes=".length).trim();
  // Suporta apenas 1 intervalo (sem multi-range separado por vírgula)
  if (!spec || spec.includes(",")) return null;

  const suffixMatch = spec.match(/^-(\d+)$/);
  if (suffixMatch) {
    const suffix = Number.parseInt(suffixMatch[1]!, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    return { kind: "suffix", suffix };
  }

  const sliceMatch = spec.match(/^(\d+)-(\d*)$/);
  if (!sliceMatch) return null;
  const start = Number.parseInt(sliceMatch[1]!, 10);
  const endStr = sliceMatch[2]!;
  if (!Number.isFinite(start) || start < 0) return null;

  if (endStr === "") {
    return { kind: "slice", start };
  }
  const end = Number.parseInt(endStr, 10);
  if (!Number.isFinite(end) || end < start) return null;
  return { kind: "slice", start, end };
}

export function createMediaRoutes(
  requireAuth: MiddlewareHandler<AppBindings>,
  requireTier: (tier: "LITE" | "PRO") => MiddlewareHandler<AppBindings>
) {
  const routes = new Hono<AppBindings>();
  const guard = [requireAuth, requireTier("LITE")] as const;

  routes.get("/api/media/hls/:path{.+}", ...guard, async (c) => {
    // Checa também a URL crua antes da normalização para bloquear `%2e%2e` ou `..`
    const rawUrl = c.req.url;
    if (/%2e%2e|\.\.|%2f%2f/i.test(rawUrl)) {
      return c.json({ code: "INVALID_MEDIA_PATH" }, 400);
    }

    const mediaPath = c.req.param("path");
    const validated = validateMediaPath(mediaPath);
    if (!validated.ok) {
      return c.json(
        { code: "INVALID_MEDIA_PATH", reason: validated.reason },
        400
      );
    }

    const rangeHeader = c.req.header("range");
    let parsedRange: ParsedRange | null = null;
    let r2Range: R2Range | undefined;

    if (rangeHeader) {
      parsedRange = parseRangeHeader(rangeHeader);
      if (!parsedRange) {
        return c.json(
          { code: "RANGE_NOT_SATISFIABLE" },
          416,
          { "Accept-Ranges": "bytes" }
        );
      }
      // HEAD primeiro: o R2 lança erro (em vez de retornar null) quando o
      // offset/length excede o objeto. Resolvemos o intervalo contra o
      // tamanho real e respondemos 416 sem tocar o corpo.
      const head = await c.env.MEDIA_BUCKET.head(validated.key);
      if (!head) {
        return c.json({ code: "NOT_FOUND" }, 404);
      }
      const totalSize = head.size;
      const start =
        parsedRange.kind === "suffix"
          ? Math.max(0, totalSize - parsedRange.suffix)
          : parsedRange.start;
      const end =
        parsedRange.kind === "slice" && parsedRange.end !== undefined
          ? Math.min(parsedRange.end, totalSize - 1)
          : totalSize - 1;
      if (totalSize === 0 || start >= totalSize || end < start) {
        return new Response(JSON.stringify({ code: "RANGE_NOT_SATISFIABLE" }), {
          status: 416,
          headers: {
            "Content-Type": "application/json",
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes */${totalSize}`,
          },
        });
      }
      parsedRange = { kind: "slice", start, end };
      r2Range = { offset: start, length: end - start + 1 };
    }

    const object = r2Range
      ? await c.env.MEDIA_BUCKET.get(validated.key, { range: r2Range })
      : await c.env.MEDIA_BUCKET.get(validated.key);

    if (!object) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    const headers = new Headers();
    headers.set("Content-Type", validated.contentType);
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "private, max-age=3600");
    if (object.httpEtag) {
      headers.set("ETag", object.httpEtag);
    }

    if (parsedRange && parsedRange.kind === "slice") {
      const totalSize = object.size;
      const start = parsedRange.start;
      const end = parsedRange.end ?? totalSize - 1;
      headers.set("Content-Range", `bytes ${start}-${end}/${totalSize}`);
      headers.set("Content-Length", String(end - start + 1));

      return new Response(object.body, {
        status: 206,
        headers,
      });
    }

    headers.set("Content-Length", String(object.size));
    return new Response(object.body, {
      status: 200,
      headers,
    });
  });

  return routes;
}
