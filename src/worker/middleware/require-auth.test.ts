import { describe, expect, it, vi } from "vitest";
import type { Env } from "../env";
import { createApp } from "../index";
import { sendEmail } from "../lib/millionsend";
import type {
  AuthSession,
  AuthUser,
  UserEntitlement,
} from "./require-auth";

const NOW_MS = 1_800_000_000_000;

function createMockEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as D1Database,
    MEDIA_BUCKET: {} as R2Bucket,
    ASSETS: { fetch: async () => new Response("Not Found", { status: 404 }) } as unknown as Fetcher,
    ENVIRONMENT: "dev",
    ...overrides,
  };
}

function makeFakeSession(userId: string): {
  user: AuthUser;
  session: AuthSession;
} {
  return {
    user: {
      id: userId,
      email: `${userId}@exemplo.com.br`,
      name: "Usuário Teste",
      emailVerified: true,
      image: null,
    },
    session: {
      id: `sess-${userId}`,
      userId,
      expiresAt: new Date(NOW_MS + 3_600_000),
      token: `tok-${userId}`,
    },
  };
}

describe("IB-003 — Middlewares requireAuth / requireTier e MillionSend", () => {
  it("retorna 401 UNAUTHENTICATED em /api/portfolio/ping sem sessão", async () => {
    const app = createApp({
      authMiddlewareDeps: {
        getSession: async () => null,
        getEntitlement: async () => {
          throw new Error("Não deveria buscar entitlement sem sessão");
        },
        now: () => NOW_MS,
      },
    });

    const res = await app.request("/api/portfolio/ping", {}, createMockEnv());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ code: "UNAUTHENTICATED" });
  });

  it("permite acesso em /api/portfolio/ping com sessão válida e injeta user/entitlement", async () => {
    const app = createApp({
      authMiddlewareDeps: {
        getSession: async () => makeFakeSession("usr_lite"),
        getEntitlement: async (_env, userId): Promise<UserEntitlement> => ({
          userId,
          tier: "LITE",
          hasBumpKit: true,
          proExpiresAt: null,
          updatedAt: NOW_MS,
        }),
        now: () => NOW_MS,
      },
    });

    const res = await app.request("/api/portfolio/ping", {}, createMockEnv());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      tier: "LITE",
    });
  });

  it("retorna 403 PRO_REQUIRED em /api/pro/ping para usuário LITE", async () => {
    const app = createApp({
      authMiddlewareDeps: {
        getSession: async () => makeFakeSession("usr_lite"),
        getEntitlement: async (_env, userId): Promise<UserEntitlement> => ({
          userId,
          tier: "LITE",
          hasBumpKit: false,
          proExpiresAt: null,
          updatedAt: NOW_MS,
        }),
        now: () => NOW_MS,
      },
    });

    const res = await app.request("/api/pro/ping", {}, createMockEnv());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: "PRO_REQUIRED" });
  });

  it("retorna 403 PRO_REQUIRED em /api/pro/ping para usuário PRO com assinatura expirada", async () => {
    const app = createApp({
      authMiddlewareDeps: {
        getSession: async () => makeFakeSession("usr_pro_expired"),
        getEntitlement: async (_env, userId): Promise<UserEntitlement> => ({
          userId,
          tier: "PRO",
          hasBumpKit: true,
          proExpiresAt: NOW_MS - 1_000,
          updatedAt: NOW_MS - 86_400_000,
        }),
        now: () => NOW_MS,
      },
    });

    const res = await app.request("/api/pro/ping", {}, createMockEnv());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: "PRO_REQUIRED" });
  });

  it("permite acesso em /api/pro/ping para usuário PRO com pro_expires_at no futuro", async () => {
    const app = createApp({
      authMiddlewareDeps: {
        getSession: async () => makeFakeSession("usr_pro_active"),
        getEntitlement: async (_env, userId): Promise<UserEntitlement> => ({
          userId,
          tier: "PRO",
          hasBumpKit: true,
          proExpiresAt: NOW_MS + 86_400_000,
          updatedAt: NOW_MS,
        }),
        now: () => NOW_MS,
      },
    });

    const res = await app.request("/api/pro/ping", {}, createMockEnv());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      tier: "PRO",
    });
  });

  it("MillionSend em modo dev/mock (sem API key) loga o link sem fazer chamada de rede", async () => {
    const fetchSpy = vi.fn();
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const result = await sendEmail(
      { MILLIONSEND_API_KEY: "", MILLIONSEND_FROM: "" },
      {
        to: "host@exemplo.com.br",
        subject: "Magic Link",
        html: "<p>link</p>",
        idempotencyKey: "magic-link:abc",
        debugLink: "http://localhost:8787/api/auth/magic-link/verify?token=abc",
      },
      fetchSpy
    );

    expect(result.mocked).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledOnce();
    logSpy.mockRestore();
  });

  it("MillionSend envia Bearer token e Idempotency-Key quando configurado", async () => {
    const fetchSpy = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => {
        return new Response(JSON.stringify({ id: "ms_123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    );

    const result = await sendEmail(
      {
        MILLIONSEND_API_KEY: "ms_live_secret",
        MILLIONSEND_FROM: "ImovelBlindado <noreply@imovelblindado.com.br>",
      },
      {
        to: "host@exemplo.com.br",
        subject: "Acesso",
        html: "<p>Olá</p>",
        idempotencyKey: "idem-001",
      },
      fetchSpy
    );

    expect(result).toEqual({ id: "ms_123", mocked: false });
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://api.millionsend.com/emails");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer ms_live_secret"
    );
    expect((init?.headers as Record<string, string>)["Idempotency-Key"]).toBe(
      "idem-001"
    );
  });
});
