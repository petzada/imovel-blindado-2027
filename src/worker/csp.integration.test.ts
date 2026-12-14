// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "./env";
import { createApp } from "./index";
import { MAX_CSP_REPORT_BYTES } from "./routes/csp-report";

const originalHTMLRewriter = (globalThis as Record<string, unknown>).HTMLRewriter;

beforeAll(() => {
  if (!originalHTMLRewriter) {
    (globalThis as Record<string, unknown>).HTMLRewriter = class {
      on() {
        return this;
      }
      transform(res: Response) {
        return res;
      }
    };
  }
});

afterAll(() => {
  if (!originalHTMLRewriter) {
    delete (globalThis as Record<string, unknown>).HTMLRewriter;
  }
});

function createMockAssets(): Fetcher {
  return {
    fetch: async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const pathname = new URL(url).pathname;
      if (pathname === "/express-manifest.json") {
        return Response.json({
          "src/web/entries/express.tsx": { file: "assets/express-test123.js" },
        });
      }
      return new Response(
        '<!doctype html><html lang="pt-BR"><head><title>SPA</title></head><body><div id="root"></div></body></html>',
        {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }
      );
    },
  } as unknown as Fetcher;
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ASSETS: createMockAssets(),
    META_PIXEL_ID: "123456789",
    GOOGLE_ADS_TAG_ID: "AW-123456",
    ...overrides,
  } as Env;
}

function extractDirective(policy: string, directive: string): string {
  const found = policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${directive} `));
  return found ?? "";
}

describe("CSP Report-Only, Nonces e /api/csp-report", () => {
  const app = createApp();

  it("aplica Content-Security-Policy-Report-Only e Reporting-Endpoints em todas as páginas SSR e SPA", async () => {
    const htmlPaths = [
      "/",
      "/saas",
      "/quiz",
      "/reforma-tributaria-airbnb-2027",
      "/pf-ou-holding-aluguel-2027",
      "/regra-90-dias-locacao-temporada",
      "/carne-leao-airbnb-taxa-limpeza",
      "/checkout",
      "/app",
      "/app/guia/modulo-01",
    ];

    for (const path of htmlPaths) {
      const res = await app.request(`https://imovelblindado.com.br${path}`, {}, makeEnv());
      expect(res.status, `status esperado 200 em ${path}`).toBe(200);

      const csp = res.headers.get("content-security-policy-report-only");
      expect(csp, `CSP ausente em ${path}`).toBeTruthy();
      expect(res.headers.get("content-security-policy")).toBeNull();
      expect(res.headers.get("reporting-endpoints")).toBe(
        'csp-endpoint="/api/csp-report"'
      );

      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("report-uri /api/csp-report");
      expect(csp).toContain("report-to csp-endpoint");
    }
  });

  it("não aplica CSP em respostas JSON ou texto puro", async () => {
    const health = await app.request("https://imovelblindado.com.br/api/health", {}, makeEnv());
    expect(health.status).toBe(200);
    expect(health.headers.get("content-security-policy-report-only")).toBeNull();
    expect(health.headers.get("content-security-policy")).toBeNull();

    const llms = await app.request("https://imovelblindado.com.br/llms.txt", {}, makeEnv());
    expect(llms.status).toBe(200);
    expect(llms.headers.get("content-security-policy-report-only")).toBeNull();
  });

  it("inclui 'unsafe-eval' SOMENTE em /app e /app/*", async () => {
    const env = makeEnv();

    for (const path of ["/app", "/app/guia/modulo-01", "/app/imoveis"]) {
      const res = await app.request(`https://imovelblindado.com.br${path}`, {}, env);
      const scriptSrc = extractDirective(
        res.headers.get("content-security-policy-report-only") ?? "",
        "script-src"
      );
      expect(scriptSrc, `esperado 'unsafe-eval' em ${path}`).toContain("'unsafe-eval'");
    }

    for (const path of [
      "/",
      "/saas",
      "/quiz",
      "/checkout",
      "/reforma-tributaria-airbnb-2027",
      "/app-outro",
    ]) {
      const res = await app.request(`https://imovelblindado.com.br${path}`, {}, env);
      const scriptSrc = extractDirective(
        res.headers.get("content-security-policy-report-only") ?? "",
        "script-src"
      );
      expect(scriptSrc, `não esperado 'unsafe-eval' em ${path}`).not.toContain("'unsafe-eval'");
    }
  });

  it("gera nonce único por requisição e injeta nos scripts inline SSR (/ e /saas)", async () => {
    const env = makeEnv();

    const resA1 = await app.request("https://imovelblindado.com.br/", {}, env);
    const htmlA1 = await resA1.text();
    const cspA1 = resA1.headers.get("content-security-policy-report-only") ?? "";
    const nonceA1 = cspA1.match(/'nonce-([^']+)'/)?.[1];
    expect(nonceA1).toBeTruthy();
    expect(htmlA1).toContain(`<script nonce="${nonceA1}">`);

    const resA2 = await app.request("https://imovelblindado.com.br/", {}, env);
    const cspA2 = resA2.headers.get("content-security-policy-report-only") ?? "";
    const nonceA2 = cspA2.match(/'nonce-([^']+)'/)?.[1];
    expect(nonceA2).toBeTruthy();
    expect(nonceA2).not.toBe(nonceA1);

    const resB = await app.request("https://imovelblindado.com.br/saas", {}, env);
    const htmlB = await resB.text();
    const cspB = resB.headers.get("content-security-policy-report-only") ?? "";
    const nonceB = cspB.match(/'nonce-([^']+)'/)?.[1];
    expect(nonceB).toBeTruthy();
    expect(htmlB).toContain(`<script nonce="${nonceB}">`);
  });

  it("promove para Content-Security-Policy (bloqueante) quando CSP_ENFORCE=true", async () => {
    const res = await app.request(
      "https://imovelblindado.com.br/",
      {},
      makeEnv({ CSP_ENFORCE: "true" })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("content-security-policy-report-only")).toBeNull();
  });

  it("POST /api/csp-report aceita application/csp-report e remove query string (sem PII)", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const payload = {
        "csp-report": {
          "document-uri": "https://imovelblindado.com.br/saas?email=user@example.com&token=secret",
          "violated-directive": "script-src 'self' 'nonce-abc'",
          "effective-directive": "script-src",
          "blocked-uri": "https://evil.example.com/inject.js?session=123",
          disposition: "report",
          "status-code": 200,
          "source-file": "https://imovelblindado.com.br/saas?email=user@example.com",
          "line-number": 12,
          "column-number": 4,
          "script-sample": "alert('pii')",
        },
      };

      const res = await app.request(
        "https://imovelblindado.com.br/api/csp-report",
        {
          method: "POST",
          headers: { "content-type": "application/csp-report" },
          body: JSON.stringify(payload),
        },
        makeEnv()
      );

      expect(res.status).toBe(204);
      expect(logSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
      expect(logged).toMatchObject({
        event: "csp_violation",
        format: "csp-report",
        documentUri: "https://imovelblindado.com.br/saas",
        blockedUri: "https://evil.example.com/inject.js",
        effectiveDirective: "script-src",
        violatedDirective: "script-src",
        disposition: "report",
        statusCode: 200,
        sourceFile: "https://imovelblindado.com.br/saas",
        lineNumber: 12,
        columnNumber: 4,
      });
      expect(JSON.stringify(logged)).not.toContain("user@example.com");
      expect(JSON.stringify(logged)).not.toContain("secret");
      expect(JSON.stringify(logged)).not.toContain("alert('pii')");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("POST /api/csp-report aceita application/reports+json", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const payload = [
        {
          type: "csp-violation",
          url: "https://imovelblindado.com.br/app/guia/modulo-01?token=abc",
          body: {
            documentURL: "https://imovelblindado.com.br/app/guia/modulo-01?token=abc",
            blockedURL: "inline",
            effectiveDirective: "script-src-elem",
            disposition: "report",
            statusCode: 200,
          },
        },
      ];

      const res = await app.request(
        "https://imovelblindado.com.br/api/csp-report",
        {
          method: "POST",
          headers: { "content-type": "application/reports+json; charset=utf-8" },
          body: JSON.stringify(payload),
        },
        makeEnv()
      );

      expect(res.status).toBe(204);
      expect(logSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(String(logSpy.mock.calls[0]?.[0]));
      expect(logged).toMatchObject({
        event: "csp_violation",
        format: "reports+json",
        documentUri: "https://imovelblindado.com.br/app/guia/modulo-01",
        blockedUri: "inline",
        effectiveDirective: "script-src-elem",
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  it("POST /api/csp-report rejeita content-type inválido (415), payload > 16KB (413) e aplica rate limit (429)", async () => {
    const badType = await app.request(
      "https://imovelblindado.com.br/api/csp-report",
      {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "hello",
      },
      makeEnv()
    );
    expect(badType.status).toBe(415);

    const tooBig = await app.request(
      "https://imovelblindado.com.br/api/csp-report",
      {
        method: "POST",
        headers: { "content-type": "application/csp-report" },
        body: JSON.stringify({ pad: "x".repeat(MAX_CSP_REPORT_BYTES + 100) }),
      },
      makeEnv()
    );
    expect(tooBig.status).toBe(413);

    const rateLimited = await app.request(
      "https://imovelblindado.com.br/api/csp-report",
      {
        method: "POST",
        headers: { "content-type": "application/csp-report" },
        body: JSON.stringify({ "csp-report": { "blocked-uri": "inline" } }),
      },
      makeEnv({
        CSP_REPORT_RATE_LIMITER: {
          limit: async () => ({ success: false }),
        },
      })
    );
    expect(rateLimited.status).toBe(429);
  });

  it("POST /api/csp-report limita o corpo em stream sem Content-Length (413)", async () => {
    const chunk = new TextEncoder().encode("x".repeat(4096));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > MAX_CSP_REPORT_BYTES * 4) return controller.close();
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const req = new Request("https://imovelblindado.com.br/api/csp-report", {
      method: "POST",
      headers: { "content-type": "application/csp-report" },
      body: stream,
      // @ts-expect-error duplex é exigido pelo undici para corpo em stream
      duplex: "half",
    });
    expect(req.headers.get("content-length")).toBeNull();
    const res = await app.request(req, undefined, makeEnv());
    expect(res.status).toBe(413);
    expect(sent).toBeLessThan(MAX_CSP_REPORT_BYTES * 4);
  });

  it("HTML com nonce (/ e /saas) não é cacheável por caches compartilhados", async () => {
    for (const path of ["/", "/saas"]) {
      const res = await app.request(`https://imovelblindado.com.br${path}`, {}, makeEnv());
      expect(res.headers.get("cache-control")).toBe("private, no-cache");
    }
  });

  it("source-file relativo tem query string removida no log", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const res = await app.request(
        "https://imovelblindado.com.br/api/csp-report",
        {
          method: "POST",
          headers: { "content-type": "application/csp-report" },
          body: JSON.stringify({
            "csp-report": { "source-file": "/app?email=a@b.com#x", "blocked-uri": "eval" },
          }),
        },
        makeEnv()
      );
      expect(res.status).toBe(204);
      const logged = logSpy.mock.calls.map((call) => String(call[0])).join("\n");
      expect(logged).toContain('"sourceFile":"/app"');
      expect(logged).not.toContain("a@b.com");
    } finally {
      logSpy.mockRestore();
    }
  });
});
