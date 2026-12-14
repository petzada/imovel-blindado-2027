/// <reference types="node" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuth, createSessionForUser, resolveAuthSecret } from "./auth";
import type { Env } from "./env";
import { createApp } from "./index";
import { sendEmail } from "./lib/millionsend";
import { createD1IpcaRepository } from "./routes/cron-ipca";
import { createNodeD1 } from "./test-utils/node-d1";

const MIGRATION = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "db/migrations/0001_initial.sql"
);

function setup(overrides: Partial<Env> = {}) {
  const { d1, sqlite } = createNodeD1([MIGRATION]);
  const env: Env = {
    DB: d1,
    MEDIA_BUCKET: {} as R2Bucket,
    ASSETS: {
      fetch: async () => new Response("Not Found", { status: 404 }),
    } as unknown as Fetcher,
    ENVIRONMENT: "test",
    BETTER_AUTH_SECRET: "test-secret-0123456789-abcdefghijklmnopqrstuvwxyz",
    BETTER_AUTH_URL: "http://localhost:8787",
    ...overrides,
  };
  const now = Date.now();
  sqlite
    .prepare(
      "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)"
    )
    .run("user-1", "Ana Host", "ana@exemplo.com.br", now, now);
  return { env, sqlite };
}

function cookiePair(setCookie: string): string {
  return setCookie.split(";")[0]!;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("IB-002/IB-003 — integração D1 (migration real) + Better Auth", () => {
  it("migration aplica do zero e semeia IPCA nov/2026 = 1.0892", async () => {
    const { env } = setup();
    const latest = await createD1IpcaRepository(env.DB).getLatestIpca();
    expect(latest).toEqual({
      yearMonth: "2026-11",
      monthlyRate: 0.39,
      cumulativeFactor: 1.0892,
    });
  });

  it("createSessionForUser emite cookie assinado aceito por auth.api.getSession (http)", async () => {
    const { env } = setup();
    const { session, setCookie } = await createSessionForUser(env, "user-1", {
      ipAddress: "203.0.113.7",
      userAgent: "vitest",
    });

    expect(setCookie).toMatch(/^better-auth\.session_token=/);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).not.toContain("Secure");

    const auth = createAuth(env);
    const result = await auth.api.getSession({
      headers: new Headers({ cookie: cookiePair(setCookie) }),
    });
    expect(result?.user.id).toBe("user-1");
    expect(result?.session.token).toBe(session.token);

    // Assinatura adulterada é rejeitada.
    const tampered = cookiePair(setCookie).replace(/.(%3D|=)?$/, "x");
    const rejected = await auth.api.getSession({
      headers: new Headers({ cookie: tampered }),
    });
    expect(rejected).toBeNull();
  });

  it("em https usa prefixo __Secure- e flag Secure, e getSession aceita", async () => {
    const { env } = setup({ BETTER_AUTH_URL: "https://imovelblindado.com.br" });
    const { setCookie } = await createSessionForUser(env, "user-1");
    expect(setCookie).toMatch(/^__Secure-better-auth\.session_token=/);
    expect(setCookie).toContain("Secure");

    const result = await createAuth(env).api.getSession({
      headers: new Headers({ cookie: cookiePair(setCookie) }),
    });
    expect(result?.user.id).toBe("user-1");
  });

  it("middlewares reais: 401 sem cookie, 200 com sessão LITE, 403 PRO_REQUIRED e 200 com PRO ativo", async () => {
    const { env, sqlite } = setup();
    const app = createApp();
    const { setCookie } = await createSessionForUser(env, "user-1");
    const headers = { cookie: cookiePair(setCookie) };

    const anon = await app.request("/api/portfolio/ping", {}, env);
    expect(anon.status).toBe(401);
    expect(await anon.json()).toEqual({ code: "UNAUTHENTICATED" });

    const now = Date.now();
    sqlite
      .prepare(
        "INSERT INTO entitlements (user_id, tier, has_bump_kit, pro_expires_at, updated_at) VALUES (?, 'LITE', 1, NULL, ?)"
      )
      .run("user-1", now);

    const lite = await app.request("/api/portfolio/ping", { headers }, env);
    expect(lite.status).toBe(200);
    expect(await lite.json()).toEqual({ ok: true, tier: "LITE" });

    const liteOnPro = await app.request("/api/pro/ping", { headers }, env);
    expect(liteOnPro.status).toBe(403);
    expect(await liteOnPro.json()).toEqual({ code: "PRO_REQUIRED" });

    sqlite
      .prepare(
        "UPDATE entitlements SET tier = 'PRO', pro_expires_at = ? WHERE user_id = ?"
      )
      .run(now + 86_400_000, "user-1");
    const pro = await app.request("/api/pro/ping", { headers }, env);
    expect(pro.status).toBe(200);
  });

  it("magic link ponta a ponta: /api/auth/sign-in/magic-link (mock MillionSend) -> verify cria sessão", async () => {
    const { env } = setup();
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    const app = createApp();

    const res = await app.request(
      "/api/auth/sign-in/magic-link",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:8787",
        },
        body: JSON.stringify({ email: "novo@exemplo.com.br" }),
      },
      env
    );
    expect(res.status).toBe(200);

    const mockLog = logs.find((line) => line.includes("[millionsend:dev-mock]"));
    expect(mockLog).toBeDefined();
    const link = JSON.parse(mockLog!.replace("[millionsend:dev-mock] ", ""))
      .link as string;
    const verifyUrl = new URL(link);
    expect(verifyUrl.pathname).toBe("/api/auth/magic-link/verify");

    const verify = await app.request(
      `${verifyUrl.pathname}${verifyUrl.search}`,
      { redirect: "manual" },
      env
    );
    const setCookie = verify.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("better-auth.session_token=");
  });
});

describe("IB-003 — fail-closed de segredos fora do ambiente local", () => {
  it("exige BETTER_AUTH_SECRET em produção/host público e usa segredo aleatório só em dev local", () => {
    expect(() =>
      resolveAuthSecret({ ENVIRONMENT: "production", BETTER_AUTH_URL: "http://localhost:8787" })
    ).toThrow(/BETTER_AUTH_SECRET/);
    expect(() =>
      resolveAuthSecret({ BETTER_AUTH_URL: "https://imovelblindado.com.br" })
    ).toThrow(/BETTER_AUTH_SECRET/);

    vi.spyOn(console, "warn").mockImplementation(() => {});
    const devSecret = resolveAuthSecret({ BETTER_AUTH_URL: "http://localhost:8787" });
    expect(devSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(devSecret).not.toContain("imovelblindado");
  });

  it("MillionSend sem API key em produção lança erro (não mocka nem loga link)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(
      sendEmail(
        { ENVIRONMENT: "production", BETTER_AUTH_URL: "https://imovelblindado.com.br" },
        {
          to: "a@b.com",
          subject: "x",
          html: "x",
          idempotencyKey: "k",
          debugLink: "https://imovelblindado.com.br/api/auth/magic-link/verify?token=secreto",
        }
      )
    ).rejects.toThrow(/MILLIONSEND_API_KEY/);
    expect(log).not.toHaveBeenCalled();
  });
});

describe("IB-008 — repositório D1 real do IPCA", () => {
  it("upsert idempotente e soma de receita anual só para PRO ativo", async () => {
    const { env, sqlite } = setup();
    const repo = createD1IpcaRepository(env.DB);
    const points = [
      { yearMonth: "2026-11", monthlyRate: 0.39, cumulativeFactor: 1.0892 },
      { yearMonth: "2026-12", monthlyRate: 0.5, cumulativeFactor: 1.094646 },
    ];
    await repo.upsertIpcaPoints(points, 1);
    await repo.upsertIpcaPoints(points, 2);
    const count = sqlite
      .prepare("SELECT COUNT(*) AS n FROM ipca_history")
      .get() as { n: number };
    expect(count.n).toBe(2);
    expect((await repo.getLatestIpca())?.yearMonth).toBe("2026-12");

    const now = Date.now();
    sqlite
      .prepare(
        "INSERT INTO entitlements (user_id, tier, has_bump_kit, pro_expires_at, updated_at) VALUES ('user-1', 'PRO', 0, ?, ?)"
      )
      .run(now + 86_400_000, now);
    const insertLedger = sqlite.prepare(
      "INSERT INTO monthly_ledger (id, user_id, year_month, source, gross_rent_cents, cleaning_fee_cents, platform_fee_cents, deductible_expenses_cents, non_deductible_expenses_cents, created_at) VALUES (?, 'user-1', ?, 'MANUAL', ?, ?, 0, 0, 0, ?)"
    );
    insertLedger.run("l1", "2026-01", 10_000_00, 500_00, now);
    insertLedger.run("l2", "2026-02", 12_000_00, 0, now);
    insertLedger.run("l3", "2025-12", 99_000_00, 0, now);

    const rows = await repo.listActiveProAnnualRevenues("2026", now);
    expect(rows).toEqual([
      {
        userId: "user-1",
        email: "ana@exemplo.com.br",
        name: "Ana Host",
        annualRevenueCents: 22_500_00,
      },
    ]);
    expect(await repo.listActiveProAnnualRevenues("2026", now + 2 * 86_400_000)).toEqual([]);

    expect(await repo.hasEmailBeenSent("user-1", "E7_2026_75")).toBe(false);
    await repo.recordEmailSent("user-1", "E7_2026_75", "ms_1", now);
    await repo.recordEmailSent("user-1", "E7_2026_75", "ms_2", now);
    expect(await repo.hasEmailBeenSent("user-1", "E7_2026_75")).toBe(true);
  });
});
