/// <reference types="node" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionForUser } from "./auth";
import { createDb } from "./db";
import type { Env } from "./env";
import { createApp } from "./index";
import { hmacSha256Base64 } from "./lib/crypto";
import { provisionAfterPaidOrder } from "./lib/provisioning";
import { createNodeD1 } from "./test-utils/node-d1";

const MIGRATIONS = [
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0001_initial.sql"
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0002_entitlements_lite_lifetime.sql"
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0003_monthly_ledger_unique.sql"
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0004_woovi_and_renewals.sql"
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0005_funnel_b_google_ec.sql"
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0006_lifecycle_indexes.sql"
  ),
];

const TEST_AES_KEY_B64 = btoa("0123456789abcdef0123456789abcdef");

function setup(overrides: Partial<Env> = {}) {
  const { d1, sqlite } = createNodeD1(MIGRATIONS);
  const env: Env = {
    DB: d1,
    MEDIA_BUCKET: {} as R2Bucket,
    ASSETS: {
      fetch: async () => new Response("Not Found", { status: 404 }),
    } as unknown as Fetcher,
    ENVIRONMENT: "test",
    BETTER_AUTH_SECRET: "test-secret-0123456789-abcdefghijklmnopqrstuvwxyz",
    BETTER_AUTH_URL: "http://localhost:8787",
    ENCRYPTION_KEY: TEST_AES_KEY_B64,
    ABACATE_WEBHOOK_SECRET: "whsec_test_123",
    ABACATE_WEBHOOK_PUBLIC_KEY: "whpub_test_456",
    ADMIN_API_SECRET: "admin_secret_test_789",
    ...overrides,
  };
  return { env, sqlite, db: createDb(d1) };
}

function extractCookies(res: Response): string {
  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie")!]
        : [];
  return setCookies.map((c) => c.split(";")[0]!).join("; ");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("IB-014 — CRUD /api/portfolio/properties (trava Lite 4 imóveis + isolamento)", () => {
  it("impõe limite de 4 imóveis no LITE, valida entrada, isola por user_id e libera ilimitado no PRO", async () => {
    const { env, sqlite } = setup();
    const now = Date.now();
    sqlite
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)"
      )
      .run("u-lite", "Maria Lite", "maria@exemplo.com", now, now);
    sqlite
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)"
      )
      .run("u-other", "Carlos Outro", "carlos@exemplo.com", now, now);
    sqlite
      .prepare(
        "INSERT INTO entitlements (user_id, tier, lite_lifetime, has_bump_kit, pro_expires_at, updated_at) VALUES ('u-lite', 'LITE', 1, 0, NULL, ?)"
      )
      .run(now);
    sqlite
      .prepare(
        "INSERT INTO entitlements (user_id, tier, lite_lifetime, has_bump_kit, pro_expires_at, updated_at) VALUES ('u-other', 'LITE', 1, 0, NULL, ?)"
      )
      .run(now);

    const app = createApp();
    const { setCookie: cookieLite } = await createSessionForUser(env, "u-lite");
    const { setCookie: cookieOther } = await createSessionForUser(
      env,
      "u-other"
    );
    const headersLite = {
      cookie: cookieLite.split(";")[0]!,
      "content-type": "application/json",
    };
    const headersOther = {
      cookie: cookieOther.split(";")[0]!,
      "content-type": "application/json",
    };

    // Validação 400
    const badRes = await app.request(
      "/api/portfolio/properties",
      {
        method: "POST",
        headers: headersLite,
        body: JSON.stringify({
          name: "",
          rentalType: "INVALID",
          monthlyGrossCents: -10,
          primarySharePct: 1.5,
        }),
      },
      env
    );
    expect(badRes.status).toBe(400);
    const badBody = (await badRes.json()) as { code: string; issues: string[] };
    expect(badBody.code).toBe("VALIDATION_ERROR");
    expect(badBody.issues.length).toBeGreaterThanOrEqual(3);

    // Cria 4 imóveis no LITE
    let firstPropId = "";
    for (let i = 1; i <= 4; i++) {
      const res = await app.request(
        "/api/portfolio/properties",
        {
          method: "POST",
          headers: headersLite,
          body: JSON.stringify({
            name: `Studio ${i}`,
            rentalType: "SHORT_STAY",
            monthlyGrossCents: 600_000,
            monthlyCleaningFeeCents: 50_000,
          }),
        },
        env
      );
      expect(res.status).toBe(201);
      const data = (await res.json()) as { property: { id: string } };
      if (i === 1) firstPropId = data.property.id;
    }

    // 5º imóvel bloqueado no LITE
    const fifthRes = await app.request(
      "/api/portfolio/properties",
      {
        method: "POST",
        headers: headersLite,
        body: JSON.stringify({
          name: "Studio 5",
          rentalType: "SHORT_STAY",
          monthlyGrossCents: 500_000,
        }),
      },
      env
    );
    expect(fifthRes.status).toBe(403);
    expect(await fifthRes.json()).toEqual({
      code: "LIMIT_4_PROPERTIES",
      limit: 4,
    });

    // Isolamento: outro usuário não vê nem edita nem apaga imóvel de u-lite
    const otherList = await app.request(
      "/api/portfolio/properties",
      { headers: headersOther },
      env
    );
    expect(await otherList.json()).toEqual({ properties: [], limit: 4 });

    const otherPatch = await app.request(
      `/api/portfolio/properties/${firstPropId}`,
      {
        method: "PATCH",
        headers: headersOther,
        body: JSON.stringify({ name: "Hack" }),
      },
      env
    );
    expect(otherPatch.status).toBe(404);

    const otherDel = await app.request(
      `/api/portfolio/properties/${firstPropId}`,
      { method: "DELETE", headers: headersOther },
      env
    );
    expect(otherDel.status).toBe(404);

    // PATCH e DELETE do próprio dono funcionam
    const patchRes = await app.request(
      `/api/portfolio/properties/${firstPropId}`,
      {
        method: "PATCH",
        headers: headersLite,
        body: JSON.stringify({ name: "Studio 1 Editado", monthlyGrossCents: 750_000 }),
      },
      env
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      property: { name: string; monthlyGrossCents: number };
    };
    expect(patched.property.name).toBe("Studio 1 Editado");
    expect(patched.property.monthlyGrossCents).toBe(750_000);

    // Eleva para PRO -> limite vira null e 5º imóvel passa
    sqlite
      .prepare(
        "UPDATE entitlements SET tier = 'PRO', pro_expires_at = ? WHERE user_id = 'u-lite'"
      )
      .run(now + 86_400_000);

    const proList = await app.request(
      "/api/portfolio/properties",
      { headers: headersLite },
      env
    );
    expect((await proList.json() as { limit: number | null }).limit).toBeNull();

    const fifthPro = await app.request(
      "/api/portfolio/properties",
      {
        method: "POST",
        headers: headersLite,
        body: JSON.stringify({
          name: "Studio 5 Pro",
          rentalType: "RESIDENTIAL_LONG",
          monthlyGrossCents: 400_000,
        }),
      },
      env
    );
    expect(fifthPro.status).toBe(201);

    const delRes = await app.request(
      `/api/portfolio/properties/${firstPropId}`,
      { method: "DELETE", headers: headersLite },
      env
    );
    expect(delRes.status).toBe(204);
  });
});

describe("IB-010 + IB-012 — Front CARD -> OTO 1-Click SAVED_CARD -> /api/me PRO -> Estornos", () => {
  it("executa fluxo completo Front CARD+Bump -> OTO 1-Click 10x -> estorno parcial (mantém LITE) -> estorno total (FREE)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env, sqlite } = setup();
    const app = createApp();

    // 1. Checkout Front CARD + Bump (R$ 144)
    const frontRes = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          includeBump: true,
          paymentMethod: "CARD",
          cardSingleUseToken: "ctok_single_123",
          installments: 3,
          customer: {
            name: "João Anfitrião",
            email: "joao@exemplo.com",
            phone: "11999998888",
            taxId: "12345678909",
          },
        }),
      },
      env
    );
    expect(frontRes.status).toBe(200);
    const frontData = (await frontRes.json()) as {
      orderId: string;
      status: string;
      nextStep: string;
      trackingEventId: string;
    };
    expect(frontData.status).toBe("PAID");
    expect(frontData.nextStep).toBe("OTO");
    expect(frontData.trackingEventId).toBeTruthy();

    const sessionCookie = extractCookies(frontRes);
    expect(sessionCookie).toContain("better-auth.session_token=");

    // /api/me mostra LITE + hasBumpKit
    const meLite = await app.request(
      "/api/me",
      { headers: { cookie: sessionCookie } },
      env
    );
    expect(meLite.status).toBe(200);
    const meLiteData = (await meLite.json()) as {
      entitlement: { tier: string; isProActive: boolean; hasBumpKit: boolean };
    };
    expect(meLiteData.entitlement).toMatchObject({
      tier: "LITE",
      isProActive: false,
      hasBumpKit: true,
    });

    // Valida regra de parcelamento: > 10x bloqueado em todos os planos
    const badInstallments = await app.request(
      "/api/checkout/oto",
      {
        method: "POST",
        headers: {
          cookie: sessionCookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          plan: "PRO_SEMI_197",
          paymentMethod: "SAVED_CARD",
          installments: 11,
        }),
      },
      env
    );
    expect(badInstallments.status).toBe(400);

    // 2. OTO 1-Click SAVED_CARD (PRO_ANNUAL_297, 10x)
    const otoRes = await app.request(
      "/api/checkout/oto",
      {
        method: "POST",
        headers: {
          cookie: sessionCookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          plan: "PRO_ANNUAL_297",
          paymentMethod: "SAVED_CARD",
          installments: 10,
        }),
      },
      env
    );
    expect(otoRes.status).toBe(200);
    const otoData = (await otoRes.json()) as {
      orderId: string;
      status: string;
      proExpiresAt: number;
    };
    expect(otoData.status).toBe("PAID");
    expect(otoData.proExpiresAt).toBeGreaterThan(Date.now());

    // Verifica subscription CARD_TOKEN_CRON
    const subRow = sqlite
      .prepare("SELECT billing_method, auto_renew, provider_sub_id, payment_method_id FROM subscriptions")
      .get() as {
      billing_method: string;
      auto_renew: number;
      provider_sub_id: string;
      payment_method_id: string;
    };
    expect(subRow.billing_method).toBe("CARD_TOKEN_CRON");
    expect(subRow.auto_renew).toBe(1);
    expect(subRow.provider_sub_id).toMatch(/^cardtoken:/);
    expect(subRow.payment_method_id).toBeTruthy();

    // /api/me mostra PRO ativo
    const mePro = await app.request(
      "/api/me",
      { headers: { cookie: sessionCookie } },
      env
    );
    expect((await mePro.json() as { entitlement: { tier: string; isProActive: boolean } }).entitlement).toMatchObject({
      tier: "PRO",
      isProActive: true,
    });

    // 3. Estorno sem auth -> 401
    const unauthRefund = await app.request(
      "/api/admin/refunds",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: otoData.orderId }),
      },
      env
    );
    expect(unauthRefund.status).toBe(401);

    // 4. Estorno PARCIAL (só OTO) -> rebaixa para LITE, preserva hasBumpKit, desliga auto_renew
    const partialRefund = await app.request(
      "/api/admin/refunds",
      {
        method: "POST",
        headers: {
          authorization: "Bearer admin_secret_test_789",
          "content-type": "application/json",
        },
        body: JSON.stringify({ orderId: otoData.orderId }),
      },
      env
    );
    expect(partialRefund.status).toBe(200);
    expect(await partialRefund.json()).toMatchObject({
      ok: true,
      refundStatus: "REFUNDED",
      entitlement: {
        tier: "LITE",
        liteLifetime: true,
        hasBumpKit: true,
        proExpiresAt: null,
      },
    });
    const subAfterPartial = sqlite
      .prepare("SELECT auto_renew, status FROM subscriptions")
      .get() as { auto_renew: number; status: string };
    expect(subAfterPartial).toEqual({ auto_renew: 0, status: "CANCELLED" });

    // 5. Estorno TOTAL (Front+Bump) -> rebaixa para FREE e zera lite_lifetime + has_bump_kit
    const totalRefund = await app.request(
      "/api/admin/refunds",
      {
        method: "POST",
        headers: {
          authorization: "Bearer admin_secret_test_789",
          "content-type": "application/json",
        },
        body: JSON.stringify({ orderId: frontData.orderId }),
      },
      env
    );
    expect(totalRefund.status).toBe(200);
    expect(await totalRefund.json()).toMatchObject({
      ok: true,
      refundStatus: "REFUNDED",
      entitlement: {
        tier: "FREE",
        liteLifetime: false,
        hasBumpKit: false,
        proExpiresAt: null,
      },
    });
  });

  it("rejeita estorno fora da janela de 7 dias", async () => {
    const { env, sqlite } = setup();
    const app = createApp();
    const tenDaysAgo = Date.now() - 10 * 24 * 60 * 60 * 1000;
    sqlite
      .prepare(
        "INSERT INTO orders (id, funnel, order_kind, provider, payment_method, installments, amount_cents, status, refund_status, tracking_event_id, idempotency_key, customer_email, created_at, paid_at) VALUES ('ord-old', 'FUNNEL_A', 'FRONT_LITE', 'ABACATEPAY', 'PIX', 1, 9700, 'PAID', 'NONE', 'trk-1', 'idem-old', 'old@exemplo.com', ?, ?)"
      )
      .run(tenDaysAgo, tenDaysAgo);

    const res = await app.request(
      "/api/admin/refunds",
      {
        method: "POST",
        headers: {
          authorization: "Bearer admin_secret_test_789",
          "content-type": "application/json",
        },
        body: JSON.stringify({ orderId: "ord-old" }),
      },
      env
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "REFUND_WINDOW_EXPIRED" });
  });
});

describe("IB-010 + IB-011 + IB-013 — Front PIX -> Webhook HMAC -> Provisionamento + Migração Quiz + Idempotência", () => {
  it("valida assinatura HMAC, processa Pix idempotente, migra imóveis do quiz e faz auto-login no polling", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });

    const { env, sqlite, db } = setup();
    const now = Date.now();

    // Seed quiz_sessions com 2 imóveis
    sqlite
      .prepare(
        "INSERT INTO quiz_sessions (id, email, answers_json, created_at) VALUES (?, ?, ?, ?)"
      )
      .run(
        "quiz-001",
        "pix@exemplo.com",
        JSON.stringify({
          properties: [
            {
              name: "Apê Copacabana",
              rentalType: "SHORT_STAY",
              monthlyGrossCents: 900_000,
              monthlyCleaningFeeCents: 60_000,
            },
            {
              name: "Casa Floripa",
              rentalType: "RESIDENTIAL_LONG",
              monthlyGrossCents: 500_000,
            },
          ],
        }),
        now
      );

    const app = createApp();

    // 1. Cria pedido PIX
    const pixRes = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          quizSessionId: "quiz-001",
          includeBump: false,
          paymentMethod: "PIX",
          customer: {
            name: "Ana Pix",
            email: "pix@exemplo.com",
            taxId: "52998224725",
          },
        }),
      },
      env
    );
    expect(pixRes.status).toBe(200);
    const pixData = (await pixRes.json()) as {
      orderId: string;
      status: string;
      brCode: string;
      brCodeBase64: string;
      expiresAt: string;
      trackingEventId: string;
    };
    expect(pixData.status).toBe("PENDING");
    expect(pixData.brCode).toBeTruthy();
    expect(pixData.brCodeBase64).toContain("data:image/");

    const orderCookie = extractCookies(pixRes);
    expect(orderCookie).toContain("ib_order=");

    // Status sem cookie -> 403
    const statusForbidden = await app.request(
      `/api/orders/${pixData.orderId}/status`,
      {},
      env
    );
    expect(statusForbidden.status).toBe(403);

    // Status com cookie antes do pagamento -> PENDING
    const statusPending = await app.request(
      `/api/orders/${pixData.orderId}/status`,
      { headers: { cookie: orderCookie } },
      env
    );
    expect(statusPending.status).toBe(200);
    expect(await statusPending.json()).toMatchObject({ status: "PENDING" });

    // 2. Webhook com assinatura inválida -> 401
    const webhookBody = JSON.stringify({
      id: "evt_abacate_001",
      event: "transparent.completed",
      data: {
        externalId: pixData.orderId,
      },
    });
    const badWebhook = await app.request(
      "/api/webhooks/abacatepay?webhookSecret=whsec_test_123",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": "assinatura_invalida",
        },
        body: webhookBody,
      },
      env
    );
    expect(badWebhook.status).toBe(401);

    // 3. Webhook com assinatura HMAC-SHA256 Base64 válida -> 200 e provisiona
    const validSig = await hmacSha256Base64(
      webhookBody,
      env.ABACATE_WEBHOOK_PUBLIC_KEY!
    );
    const okWebhook = await app.request(
      "/api/webhooks/abacatepay?webhookSecret=whsec_test_123",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": validSig,
        },
        body: webhookBody,
      },
      env
    );
    expect(okWebhook.status).toBe(200);
    expect(await okWebhook.json()).toMatchObject({
      ok: true,
      processed: true,
      orderId: pixData.orderId,
    });

    const emailLogsAfterFirst = logs.filter((l) =>
      l.includes("[millionsend:dev-mock]")
    ).length;
    expect(emailLogsAfterFirst).toBe(1);

    // 4. Reenvio do mesmo webhook -> 200 { duplicate: true }, sem duplicar e-mail/imóveis
    const dupWebhook = await app.request(
      "/api/webhooks/abacatepay?webhookSecret=whsec_test_123",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": validSig,
        },
        body: webhookBody,
      },
      env
    );
    expect(dupWebhook.status).toBe(200);
    expect(await dupWebhook.json()).toEqual({ ok: true, duplicate: true });

    // 5. Segunda chamada direta a provisionAfterPaidOrder -> idempotente
    const secondProvision = await provisionAfterPaidOrder(
      db,
      env,
      pixData.orderId
    );
    expect(secondProvision.migratedPropertiesCount).toBe(0);
    expect(secondProvision.magicLinkSent).toBe(false);

    const emailLogsAfterSecond = logs.filter((l) =>
      l.includes("[millionsend:dev-mock]")
    ).length;
    expect(emailLogsAfterSecond).toBe(1);

    // 6. Polling GET /api/orders/:id/status com cookie ib_order retorna PAID e emite sessão
    const statusPaid = await app.request(
      `/api/orders/${pixData.orderId}/status`,
      { headers: { cookie: orderCookie } },
      env
    );
    expect(statusPaid.status).toBe(200);
    expect(await statusPaid.json()).toMatchObject({
      orderId: pixData.orderId,
      status: "PAID",
      nextStep: "OTO",
    });

    const autoLoginCookie = extractCookies(statusPaid);
    expect(autoLoginCookie).toContain("better-auth.session_token=");

    // 7. Com o cookie de auto-login, os 2 imóveis do quiz já estão em /api/portfolio/properties
    const propsRes = await app.request(
      "/api/portfolio/properties",
      { headers: { cookie: autoLoginCookie } },
      env
    );
    expect(propsRes.status).toBe(200);
    const propsData = (await propsRes.json()) as {
      properties: Array<{ name: string; rentalType: string }>;
      limit: number;
    };
    expect(propsData.limit).toBe(4);
    expect(propsData.properties).toHaveLength(2);
    expect(propsData.properties.map((p) => p.name)).toEqual([
      "Apê Copacabana",
      "Casa Floripa",
    ]);
  });
});
