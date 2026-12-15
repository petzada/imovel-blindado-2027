/// <reference types="node" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionForUser } from "./auth";
import {
  createDb,
  entitlements,
  orders,
  paymentMethods,
  subscriptions,
  user,
} from "./db";
import type { Env } from "./env";
import { createApp } from "./index";
import type { AbacatePayClient } from "./lib/abacatepay";
import { encryptCardToken } from "./lib/crypto";
import { createRenewalCancelToken } from "./lib/email-templates";
import { clearWooviPublicKeyCache } from "./lib/woovi";
import { runRenewalsCron } from "./routes/cron-renewals";
import { createNodeD1 } from "./test-utils/node-d1";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = [
  path.resolve(here, "db/migrations/0001_initial.sql"),
  path.resolve(here, "db/migrations/0002_entitlements_lite_lifetime.sql"),
  path.resolve(here, "db/migrations/0003_monthly_ledger_unique.sql"),
  path.resolve(here, "db/migrations/0004_woovi_and_renewals.sql"),
  path.resolve(here, "db/migrations/0005_funnel_b_google_ec.sql"),
  path.resolve(here, "db/migrations/0006_lifecycle_indexes.sql"),
];

const TEST_AES_KEY_B64 = btoa("0123456789abcdef0123456789abcdef");
const DAY_MS = 24 * 60 * 60 * 1000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

async function generateRsaTestKeyPair(): Promise<{
  publicKeyPem: string;
  privateKey: CryptoKey;
}> {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;

  const spki = (await crypto.subtle.exportKey(
    "spki",
    keyPair.publicKey,
  )) as ArrayBuffer;
  const b64 = bytesToBase64(new Uint8Array(spki));
  const publicKeyPem = `-----BEGIN PUBLIC KEY-----\n${b64}\n-----END PUBLIC KEY-----`;
  return { publicKeyPem, privateKey: keyPair.privateKey };
}

async function signRsaSha256(
  rawBody: string,
  privateKey: CryptoKey,
): Promise<string> {
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(rawBody),
  );
  return bytesToBase64(new Uint8Array(sig));
}

function setup(overrides: Partial<Env> = {}) {
  clearWooviPublicKeyCache();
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

function cookiesOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .join("; ");
}

function samplePixAutoPayload(overrides: Record<string, unknown> = {}) {
  return {
    plan: "PRO_MONTHLY_39",
    customer: {
      name: "Ana Proprietario",
      email: "ana.pixauto@exemplo.com",
      taxId: "529.982.247-25",
      phone: "11999998888",
    },
    address: {
      zipcode: "01310-100",
      street: "Av. Paulista",
      number: "1000",
      neighborhood: "Bela Vista",
      city: "São Paulo",
      state: "SP",
    },
    tracking: {
      utmSource: "meta",
      utmCampaign: "r2_pix_auto",
      fbp: "fb.1.123.456",
    },
    ...overrides,
  };
}

afterEach(() => {
  clearWooviPublicKeyCache();
  vi.restoreAllMocks();
});

// ============================================================================
// IB-024 — Woovi Pix Automático + Webhook RSA-SHA256
// ============================================================================

describe("IB-024 — Woovi Pix Automático + Webhook RSA-SHA256", () => {
  it("sequência COBR_COMPLETED -> PIX_AUTOMATIC_REJECTED mantém acesso pago com auto_renew=0, rejeita RSA inválida (401) e deduplica", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { publicKeyPem, privateKey } = await generateRsaTestKeyPair();
    const { privateKey: wrongPrivateKey } = await generateRsaTestKeyPair();

    const capiCalls: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("graph.facebook.com")) {
        capiCalls.push(url);
      }
      return new Response(JSON.stringify({ events_received: 1 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const { env, db } = setup({
      WOOVI_WEBHOOK_PUBLIC_KEY: publicKeyPem,
      META_PIXEL_ID: "1234567890",
      META_CAPI_TOKEN: "capi_test_token",
    });

    const app = createApp({
      checkoutDeps: { fetchImpl: fakeFetch },
      webhookDeps: { fetchImpl: fakeFetch },
    });

    // 1. Cria assinatura Pix Auto anônima (sem sessão)
    const createRes = await app.request(
      "/api/checkout/pix-auto",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "idem-pixauto-1",
        },
        body: JSON.stringify(samplePixAutoPayload()),
      },
      env,
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      subscriptionId: string;
      status: string;
      brCode?: string;
      qrCodeImageUrl?: string;
      paymentLinkUrl?: string;
      trackingEventId: string;
    };
    expect(created.status).toBe("PENDING_APPROVAL");
    expect(created.brCode).toBeTruthy();
    expect(created.trackingEventId).toBeTruthy();

    const subCookie = cookiesOf(createRes);
    expect(subCookie).toContain("ib_sub=");

    // 2. Assinatura RSA inválida -> 401
    const cobrPayload = JSON.stringify({
      id: "evt_cobr_001",
      event: "PIX_AUTOMATIC_COBR_COMPLETED",
      subscription: { correlationID: created.subscriptionId },
      charge: { transactionID: "woovi_tx_001", value: 3900 },
    });
    const wrongSig = await signRsaSha256(cobrPayload, wrongPrivateKey);
    const invalidRes = await app.request(
      "/api/webhooks/woovi",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": wrongSig,
        },
        body: cobrPayload,
      },
      env,
    );
    expect(invalidRes.status).toBe(401);

    // 3. PIX_AUTOMATIC_COBR_COMPLETED assinado -> provisiona PRO e estende pro_expires_at
    const validCobrSig = await signRsaSha256(cobrPayload, privateKey);
    const cobrRes = await app.request(
      "/api/webhooks/woovi",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": validCobrSig,
        },
        body: cobrPayload,
      },
      env,
    );
    expect(cobrRes.status).toBe(200);
    const cobrJson = (await cobrRes.json()) as {
      ok: boolean;
      processed: boolean;
      proExpiresAt: number;
    };
    expect(cobrJson.processed).toBe(true);
    expect(cobrJson.proExpiresAt).toBeGreaterThan(Date.now());
    await vi.waitFor(() => {
      expect(capiCalls).toHaveLength(1);
    });

    // 4. Dedup: reenvio do mesmo evento -> 200 duplicate:true sem novo pedido nem nova CAPI
    const dupRes = await app.request(
      "/api/webhooks/woovi",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": validCobrSig,
        },
        body: cobrPayload,
      },
      env,
    );
    expect(dupRes.status).toBe(200);
    expect(await dupRes.json()).toMatchObject({ ok: true, duplicate: true });
    expect(capiCalls).toHaveLength(1);

    // 5. PIX_AUTOMATIC_REJECTED -> auto_renew = 0, status = REJECTED, SEM revogar período pago!
    const rejectPayload = JSON.stringify({
      id: "evt_reject_001",
      event: "PIX_AUTOMATIC_REJECTED",
      subscription: { correlationID: created.subscriptionId },
    });
    const rejectSig = await signRsaSha256(rejectPayload, privateKey);
    const rejectRes = await app.request(
      "/api/webhooks/woovi",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": rejectSig,
        },
        body: rejectPayload,
      },
      env,
    );
    expect(rejectRes.status).toBe(200);

    const subRow = (
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, created.subscriptionId))
        .limit(1)
    )[0]!;
    expect(subRow.autoRenew).toBe(0);
    expect(subRow.status).toBe("REJECTED");
    expect(subRow.userId).toBeTruthy();

    const entRow = (
      await db
        .select()
        .from(entitlements)
        .where(eq(entitlements.userId, subRow.userId!))
        .limit(1)
    )[0]!;
    expect(entRow.tier).toBe("PRO");
    expect(entRow.proExpiresAt).toBe(cobrJson.proExpiresAt);

    // 6. Polling GET /api/subscriptions/:id/status com cookie ib_sub retorna PRO ativo + autoLogin
    const statusRes = await app.request(
      `/api/subscriptions/${created.subscriptionId}/status`,
      {
        method: "GET",
        headers: { cookie: subCookie },
      },
      env,
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      status: string;
      proExpiresAt: number | null;
      autoLogin: boolean;
    };
    expect(statusJson.status).toBe("REJECTED");
    expect(statusJson.proExpiresAt).toBe(cobrJson.proExpiresAt);
    expect(statusJson.autoLogin).toBe(true);
    expect(cookiesOf(statusRes)).toContain("better-auth.session_token=");
  });

  it("anti-takeover no polling Pix Auto + suporte a planos SAAS_ANNUAL_397 e cache 6h de chaves públicas Woovi", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { publicKeyPem, privateKey } = await generateRsaTestKeyPair();

    let publicKeysFetchCount = 0;
    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/v1/webhook/public-keys")) {
        publicKeysFetchCount += 1;
        // Formato oficial da Woovi (developers.woovi.com, GET /api/v1/webhook/public-keys)
        return new Response(JSON.stringify({
          public_keys: [{ key_identifier: "k1", is_current: true, key: publicKeyPem }],
        }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/api/v1/subscriptions")) {
        return new Response(
          JSON.stringify({
            subscription: {
              globalID: "woovi_live_sub_999",
              brCode: "000201LIVE",
              qrCodeImage: "https://woovi.com/qr.png",
              paymentLinkUrl: "https://woovi.com/pay/999",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const { env, sqlite, db } = setup({
      WOOVI_APP_ID: "woovi_app_id_live_test",
    });

    // Conta pré-existente (vítima) -> polling NÃO pode fazer autoLogin
    const past = Date.now() - 60_000;
    sqlite
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('existing_u', 'Existente', 'vitima@exemplo.com', 1, ?, ?)",
      )
      .run(past, past);

    const app = createApp({
      checkoutDeps: { fetchImpl: fakeFetch },
      webhookDeps: { fetchImpl: fakeFetch },
    });

    const createRes = await app.request(
      "/api/checkout/pix-auto",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          samplePixAutoPayload({
            plan: "SAAS_ANNUAL_397",
            customer: {
              name: "Comprador Teste",
              email: "vitima@exemplo.com",
              taxId: "52998224725",
              phone: "11999998888",
            },
          }),
        ),
      },
      env,
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { subscriptionId: string };
    const subCookie = cookiesOf(createRes);

    // Ping de cadastro do painel Woovi: 200 só com assinatura válida
    const pingRaw = JSON.stringify({
      data_criacao: "2026-12-15T00:55:35.428Z",
      evento: "teste_webhook",
      event: "PIX_AUTOMATIC_APPROVED",
    });
    const pingSigned = await app.request(
      "/api/webhooks/woovi",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": await signRsaSha256(pingRaw, privateKey),
        },
        body: pingRaw,
      },
      env,
    );
    expect(pingSigned.status).toBe(200);
    const pingUnsigned = await app.request(
      "/api/webhooks/woovi",
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-webhook-signature": "invalida" },
        body: pingRaw,
      },
      env,
    );
    expect(pingUnsigned.status).toBe(401);

    // Envia APPROVED + COBR_COMPLETED -> verifica cache de chaves (apenas 1 fetch!)
    for (const evt of [
      {
        id: "evt_app_1",
        event: "PIX_AUTOMATIC_APPROVED",
        subscription: { globalID: "woovi_live_sub_999" },
      },
      {
        id: "evt_cobr_1",
        event: "PIX_AUTOMATIC_COBR_COMPLETED",
        subscription: { globalID: "woovi_live_sub_999" },
        charge: { transactionID: "tx_saas_397" },
      },
    ]) {
      const raw = JSON.stringify(evt);
      const sig = await signRsaSha256(raw, privateKey);
      const res = await app.request(
        "/api/webhooks/woovi",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-webhook-signature": sig,
          },
          body: raw,
        },
        env,
      );
      expect(res.status).toBe(200);
    }

    expect(publicKeysFetchCount).toBe(1);

    const statusRes = await app.request(
      `/api/subscriptions/${created.subscriptionId}/status`,
      { method: "GET", headers: { cookie: subCookie } },
      env,
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      status: string;
      proExpiresAt: number | null;
      autoLogin: boolean;
    };
    expect(statusJson.status).toBe("ACTIVE");
    expect(statusJson.proExpiresAt).toBeGreaterThan(Date.now());
    expect(statusJson.autoLogin).toBe(false);
    expect(cookiesOf(statusRes)).not.toContain("better-auth.session_token=");

    // Verifica que pedido SAAS_ANNUAL_397 foi gravado com valor server-side R$ 397,00
    const orderRows = await db
      .select()
      .from(orders)
      .where(eq(orders.userId, "existing_u"));
    expect(orderRows[0]?.amountCents).toBe(39700);
    expect(orderRows[0]?.orderKind).toBe("SAAS_DIRECT");
  });
});

// ============================================================================
// IB-025 — Cron de Renovação cardToken + Cancelamento Self-Service
// ============================================================================

describe("IB-025 — Cron de renovação cardToken + cancelamento self-service", () => {
  async function seedCardSub(
    env: Env,
    db: ReturnType<typeof createDb>,
    nowMs: number,
    overrides: Partial<typeof subscriptions.$inferInsert> = {},
  ) {
    const userId = "user_renew_1";
    const pmId = "pm_renew_1";
    const subId = "sub_renew_1";

    await db.insert(user).values({
      id: userId,
      name: "Carlos Renova",
      email: "carlos@exemplo.com",
      emailVerified: true,
      image: null,
      createdAt: new Date(nowMs - 365 * DAY_MS),
      updatedAt: new Date(nowMs - 365 * DAY_MS),
    });

    const encrypted = await encryptCardToken("ctok_reusable_abc", TEST_AES_KEY_B64);
    await db.insert(paymentMethods).values({
      id: pmId,
      userId,
      provider: "ABACATEPAY",
      encryptedCardToken: encrypted,
      brand: "VISA",
      last4: "4242",
      createdAt: nowMs - 365 * DAY_MS,
    });

    const periodEnd = overrides.currentPeriodEnd ?? nowMs + 7 * DAY_MS;
    await db.insert(subscriptions).values({
      id: subId,
      userId,
      provider: "ABACATEPAY",
      providerSubId: `cardtoken:${subId}`,
      paymentMethodId: pmId,
      billingMethod: "CARD_TOKEN_CRON",
      cycle: "ANNUALLY",
      planKey: "PRO_ANNUAL_297",
      status: "ACTIVE",
      autoRenew: 1,
      amountCents: 29700,
      renewalNoticeSentAt: null,
      renewalAttempts: 0,
      nextRetryAt: null,
      currentPeriodEnd: periodEnd,
      createdAt: nowMs - 365 * DAY_MS,
      updatedAt: nowMs - 365 * DAY_MS,
      ...overrides,
    });

    await db.insert(entitlements).values({
      userId,
      tier: "PRO",
      liteLifetime: 1,
      hasBumpKit: 0,
      proExpiresAt: periodEnd,
      updatedAt: nowMs - 365 * DAY_MS,
    });

    return { userId, pmId, subId };
  }

  it("ACEITE: nenhuma cobrança dispara sem que renewal_notice_sent_at tenha sido enviado antes", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const nowMs = Date.UTC(2027, 5, 1, 14, 0, 0);
    const { env, db } = setup();

    // Assinatura JÁ vencida hoje, porém SEM aviso prévio enviado ainda
    await seedCardSub(env, db, nowMs, {
      currentPeriodEnd: nowMs - 1000,
      renewalNoticeSentAt: null,
    });

    const createCardCharge = vi.fn();
    const fakeAbacate: AbacatePayClient = {
      createCardCharge,
      createPixCharge: vi.fn(),
      getCharge: vi.fn(),
      refundCharge: vi.fn(),
    };

    const res = await runRenewalsCron(env, nowMs, {
      createAbacatePay: () => fakeAbacate,
    });

    // Enviou o aviso prévio, mas NÃO cobrou na mesma execução!
    expect(res.noticesSent).toBe(1);
    expect(res.renewed).toBe(0);
    expect(res.skippedNoNotice).toBe(1);
    expect(createCardCharge).not.toHaveBeenCalled();

    const sub = (
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, "sub_renew_1"))
        .limit(1)
    )[0]!;
    expect(sub.renewalNoticeSentAt).toBe(nowMs);
  });

  it("envia aviso prévio 7d antes e renova no vencimento cobrando cardToken + estendendo entitlements", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const t0 = Date.UTC(2027, 5, 1, 14, 0, 0);
    const periodEnd = t0 + 7 * DAY_MS;
    const { env, db } = setup();
    await seedCardSub(env, db, t0, { currentPeriodEnd: periodEnd });

    // Dia -7: envia aviso prévio
    const rNotice = await runRenewalsCron(env, t0);
    expect(rNotice.noticesSent).toBe(1);
    expect(rNotice.renewed).toBe(0);

    // Dia 0 (vencimento): cobra cardToken mock, cria order PAID e estende pro_expires_at
    const rCharge = await runRenewalsCron(env, periodEnd + 1000);
    expect(rCharge.renewed).toBe(1);

    const sub = (
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, "sub_renew_1"))
        .limit(1)
    )[0]!;
    expect(sub.status).toBe("ACTIVE");
    expect(sub.renewalNoticeSentAt).toBeNull();
    expect(sub.renewalAttempts).toBe(0);
    expect(sub.currentPeriodEnd).toBeGreaterThan(periodEnd);

    const ent = (
      await db
        .select()
        .from(entitlements)
        .where(eq(entitlements.userId, "user_renew_1"))
        .limit(1)
    )[0]!;
    expect(ent.tier).toBe("PRO");
    expect(ent.proExpiresAt).toBe(sub.currentPeriodEnd);
  });

  it("falhas na cobrança seguem retentativas D+1 / D+3 / D+5 e após esgotar desligam auto_renew", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const tDue = Date.UTC(2027, 5, 8, 14, 0, 0);
    const { env, db } = setup();
    await seedCardSub(env, db, tDue, {
      currentPeriodEnd: tDue,
      renewalNoticeSentAt: tDue - 7 * DAY_MS,
    });

    const failingAbacate: AbacatePayClient = {
      createCardCharge: vi.fn().mockResolvedValue({
        id: "chg_fail",
        status: "FAILED",
        mocked: true,
      }),
      createPixCharge: vi.fn(),
      getCharge: vi.fn(),
      refundCharge: vi.fn(),
    };

    // D+0 -> tentativa 1 falha -> agenda D+1
    const r1 = await runRenewalsCron(env, tDue, {
      createAbacatePay: () => failingAbacate,
    });
    expect(r1.retried).toBe(1);
    let sub = (await db.select().from(subscriptions).where(eq(subscriptions.id, "sub_renew_1")))[0]!;
    expect(sub.status).toBe("PAST_DUE");
    expect(sub.renewalAttempts).toBe(1);
    expect(sub.nextRetryAt).toBe(tDue + 1 * DAY_MS);

    // D+1 -> tentativa 2 falha -> agenda D+3 (+2d)
    const r2 = await runRenewalsCron(env, tDue + 1 * DAY_MS, {
      createAbacatePay: () => failingAbacate,
    });
    expect(r2.retried).toBe(1);
    sub = (await db.select().from(subscriptions).where(eq(subscriptions.id, "sub_renew_1")))[0]!;
    expect(sub.renewalAttempts).toBe(2);
    expect(sub.nextRetryAt).toBe(tDue + 3 * DAY_MS);

    // D+3 -> tentativa 3 falha -> agenda D+5 (+2d)
    const r3 = await runRenewalsCron(env, tDue + 3 * DAY_MS, {
      createAbacatePay: () => failingAbacate,
    });
    expect(r3.retried).toBe(1);
    sub = (await db.select().from(subscriptions).where(eq(subscriptions.id, "sub_renew_1")))[0]!;
    expect(sub.renewalAttempts).toBe(3);
    expect(sub.nextRetryAt).toBe(tDue + 5 * DAY_MS);

    // D+5 -> tentativa 4 falha -> esgotou -> auto_renew = 0, EXPIRED
    const r4 = await runRenewalsCron(env, tDue + 5 * DAY_MS, {
      createAbacatePay: () => failingAbacate,
    });
    expect(r4.exhausted).toBe(1);
    sub = (await db.select().from(subscriptions).where(eq(subscriptions.id, "sub_renew_1")))[0]!;
    expect(sub.autoRenew).toBe(0);
    expect(sub.status).toBe("EXPIRED");
    expect(sub.nextRetryAt).toBeNull();
  });

  it("claim atômico: execuções concorrentes e repetidas do cron cobram o período UMA única vez", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const tDue = Date.UTC(2027, 5, 8, 14, 0, 0);
    const { env, db } = setup();
    await seedCardSub(env, db, tDue, {
      currentPeriodEnd: tDue,
      renewalNoticeSentAt: tDue - 7 * DAY_MS,
    });

    const createCardCharge = vi.fn().mockResolvedValue({
      id: "chg_ok_once",
      status: "APPROVED",
      mocked: true,
    });
    const okAbacate: AbacatePayClient = {
      createCardCharge,
      createPixCharge: vi.fn(),
      getCharge: vi.fn(),
      refundCharge: vi.fn(),
    };

    const [a, b] = await Promise.all([
      runRenewalsCron(env, tDue + 1000, { createAbacatePay: () => okAbacate }),
      runRenewalsCron(env, tDue + 1000, { createAbacatePay: () => okAbacate }),
    ]);
    const again = await runRenewalsCron(env, tDue + 2000, {
      createAbacatePay: () => okAbacate,
    });

    expect(createCardCharge).toHaveBeenCalledTimes(1);
    expect(a.renewed + b.renewed + again.renewed).toBe(1);

    const paid = (await db.select().from(orders)).filter(
      (o) => o.status === "PAID" && o.userId === "user_renew_1",
    );
    expect(paid).toHaveLength(1);
    expect(paid[0]!.idempotencyKey).toBe(`renewal:sub_renew_1:${tDue}`);
  });

  it("POST /api/billing/cancel cancela assinatura Woovi na API e link HMAC 1-clique desliga auto_renew sem revogar acesso", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const nowMs = Date.UTC(2027, 5, 1, 14, 0, 0);
    const { env, db } = setup();
    await seedCardSub(env, db, nowMs, {
      provider: "WOOVI",
      providerSubId: "woovi_sub_to_cancel",
      billingMethod: "WOOVI_PIX_AUTO",
      currentPeriodEnd: nowMs + 20 * DAY_MS,
    });

    const cancelWooviSpy = vi.fn().mockResolvedValue({
      providerSubId: "woovi_sub_to_cancel",
      cancelled: true,
      mocked: true,
    });

    const app = createApp({
      billingManageDeps: {
        createWoovi: () => ({
          createPixAutoSubscription: vi.fn(),
          cancelSubscription: cancelWooviSpy,
        }),
      },
    });

    // 1. Link HMAC GET apenas mostra confirmação (não cancela)
    const token = await createRenewalCancelToken(env, "sub_renew_1");
    const getRes = await app.request(
      `/api/billing/cancel-renewal?token=${encodeURIComponent(token)}`,
      { method: "GET" },
      env,
    );
    expect(getRes.status).toBe(200);
    expect(cancelWooviSpy).not.toHaveBeenCalled();

    // 2. POST /api/billing/cancel autenticado chama Woovi e desliga auto_renew preservando proExpiresAt
    const session = await createSessionForUser(env, "user_renew_1");
    const cancelRes = await app.request(
      "/api/billing/cancel",
      {
        method: "POST",
        headers: {
          cookie: session.setCookie.split(";")[0]!,
          "content-type": "application/json",
        },
        body: JSON.stringify({}),
      },
      env,
    );
    expect(cancelRes.status).toBe(200);
    const cancelJson = (await cancelRes.json()) as {
      ok: boolean;
      wooviCancelled: boolean;
      subscription: { autoRenew: boolean; status: string };
    };
    expect(cancelJson.ok).toBe(true);
    expect(cancelJson.wooviCancelled).toBe(true);
    expect(cancelJson.subscription.autoRenew).toBe(false);
    expect(cancelJson.subscription.status).toBe("CANCELLED");
    expect(cancelWooviSpy).toHaveBeenCalledWith("woovi_sub_to_cancel");

    const ent = (
      await db
        .select()
        .from(entitlements)
        .where(eq(entitlements.userId, "user_renew_1"))
        .limit(1)
    )[0]!;
    expect(ent.proExpiresAt).toBe(nowMs + 20 * DAY_MS);
  });
});

// ============================================================================
// Ajustes R1 — QUIZ_RATE_LIMITER dedicado + ib_order em OTO cartão PENDING
// ============================================================================

describe("Ajustes R1 — QUIZ_RATE_LIMITER e cookie ib_order em OTO cartão PENDING", () => {
  it("usa QUIZ_RATE_LIMITER (e não CHECKOUT_RATE_LIMITER) em /api/quiz/*", async () => {
    const quizLimit = vi.fn().mockResolvedValue({ success: false });
    const checkoutLimit = vi.fn().mockResolvedValue({ success: true });
    const { env } = setup({
      QUIZ_RATE_LIMITER: { limit: quizLimit },
      CHECKOUT_RATE_LIMITER: { limit: checkoutLimit },
    });
    const app = createApp();

    const res = await app.request("/api/quiz/session", { method: "GET" }, env);
    expect(res.status).toBe(429);
    expect(quizLimit).toHaveBeenCalledTimes(1);
    expect(checkoutLimit).not.toHaveBeenCalled();
  });

  it("emite cookie ib_order em POST /api/checkout/oto quando cartão fica PENDING", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const nowMs = Date.now();
    const { env, db } = setup();

    await db.insert(user).values({
      id: "user_oto_pending",
      name: "Maria OTO",
      email: "maria.oto@exemplo.com",
      emailVerified: true,
      image: null,
      createdAt: new Date(nowMs),
      updatedAt: new Date(nowMs),
    });
    const session = await createSessionForUser(env, "user_oto_pending");

    const pendingAbacate: AbacatePayClient = {
      createCardCharge: vi.fn().mockResolvedValue({
        id: "chg_oto_pending_1",
        status: "PENDING",
        mocked: true,
      }),
      createPixCharge: vi.fn(),
      getCharge: vi.fn(),
      refundCharge: vi.fn(),
    };

    const app = createApp({
      checkoutDeps: { createAbacatePay: () => pendingAbacate },
    });

    const res = await app.request(
      "/api/checkout/oto",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: session.setCookie.split(";")[0]!,
        },
        body: JSON.stringify({
          plan: "PRO_ANNUAL_297",
          paymentMethod: "NEW_CARD",
          cardSingleUseToken: "ctok_pending_test",
          installments: 1,
        }),
      },
      env,
    );

    expect(res.status).toBe(402);
    const body = (await res.json()) as { orderId: string; status: string };
    expect(body.status).toBe("PENDING");
    expect(cookiesOf(res)).toContain("ib_order=");

    // Consegue consultar o status do pedido usando o cookie ib_order recém-emitido
    const pollRes = await app.request(
      `/api/orders/${body.orderId}/status`,
      {
        method: "GET",
        headers: { cookie: cookiesOf(res) },
      },
      env,
    );
    expect(pollRes.status).toBe(200);
    expect(await pollRes.json()).toMatchObject({
      orderId: body.orderId,
      status: "PENDING",
    });
  });

  it("PIX_AUTOMATIC_COBR_REJECTED muda ACTIVE -> PAST_DUE, envia e-mail de regularização 1x e guarda estado em CANCELLED/REJECTED", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { publicKeyPem, privateKey } = await generateRsaTestKeyPair();

    const sentEmails: Array<{ to: string; subject: string }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("api.millionsend.com/emails")) {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          to: string;
          subject: string;
        };
        sentEmails.push({ to: parsed.to, subject: parsed.subject });
        return new Response(JSON.stringify({ id: `ms_${sentEmails.length}` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const nowMs = Date.UTC(2027, 3, 1, 12, 0, 0);
    const { env, db } = setup({
      WOOVI_WEBHOOK_PUBLIC_KEY: publicKeyPem,
      MILLIONSEND_API_KEY: "ms_test_key",
    });

    const app = createApp({
      webhookDeps: { fetchImpl: fakeFetch, now: () => nowMs },
    });

    // Cria usuário e assinatura ACTIVE com período pago válido
    const userId = crypto.randomUUID();
    const activeSubId = crypto.randomUUID();
    const cancelledSubId = crypto.randomUUID();
    await db.insert(user).values({
      id: userId,
      name: "Mariana Host",
      email: "mariana.cobr@exemplo.com",
      emailVerified: true,
      image: null,
      createdAt: new Date(nowMs - 30 * DAY_MS),
      updatedAt: new Date(nowMs - 30 * DAY_MS),
    });
    await db.insert(entitlements).values({
      userId,
      tier: "PRO",
      liteLifetime: 0,
      hasBumpKit: 0,
      proExpiresAt: nowMs + 10 * DAY_MS,
      updatedAt: nowMs,
    });
    await db.insert(subscriptions).values([
      {
        id: activeSubId,
        userId,
        provider: "WOOVI",
        providerSubId: "woovi_sub_active_1",
        paymentMethodId: null,
        billingMethod: "WOOVI_PIX_AUTO",
        cycle: "MONTHLY",
        planKey: "SAAS_MONTHLY_49",
        status: "ACTIVE",
        autoRenew: 1,
        amountCents: 4900,
        currentPeriodEnd: nowMs + 10 * DAY_MS,
        customerName: "Mariana Host",
        customerEmail: "mariana.cobr@exemplo.com",
        createdAt: nowMs - 30 * DAY_MS,
        updatedAt: nowMs - 30 * DAY_MS,
      },
      {
        id: cancelledSubId,
        userId,
        provider: "WOOVI",
        providerSubId: "woovi_sub_cancelled_1",
        paymentMethodId: null,
        billingMethod: "WOOVI_PIX_AUTO",
        cycle: "MONTHLY",
        planKey: "SAAS_MONTHLY_49",
        status: "CANCELLED",
        autoRenew: 0,
        amountCents: 4900,
        currentPeriodEnd: nowMs + 10 * DAY_MS,
        customerName: "Mariana Host",
        customerEmail: "mariana.cobr@exemplo.com",
        createdAt: nowMs - 30 * DAY_MS,
        updatedAt: nowMs - 1 * DAY_MS,
      },
    ]);

    const sendWoovi = async (payload: Record<string, unknown>) => {
      const raw = JSON.stringify(payload);
      const sig = await signRsaSha256(raw, privateKey);
      return app.request(
        "/api/webhooks/woovi",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-webhook-signature": sig,
          },
          body: raw,
        },
        env,
      );
    };

    // 1) Primeiro evento PIX_AUTOMATIC_COBR_REJECTED -> PAST_DUE + e-mail 1x
    const res1 = await sendWoovi({
      event: "PIX_AUTOMATIC_COBR_REJECTED",
      eventId: "evt_cobr_rej_1",
      subscription: { correlationID: activeSubId, globalID: "woovi_sub_active_1" },
      charge: { transactionID: "tx_fail_001" },
    });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toMatchObject({ ok: true, processed: true });

    const activeRow = (
      await db.select().from(subscriptions).where(eq(subscriptions.id, activeSubId))
    )[0]!;
    expect(activeRow.status).toBe("PAST_DUE");
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]!.to).toBe("mariana.cobr@exemplo.com");

    // 2) Segundo evento diferente mas mesma chargeId -> dedup de e-mail (continua 1 envio)
    const res2 = await sendWoovi({
      event: "PIX_AUTOMATIC_COBR_REJECTED",
      eventId: "evt_cobr_rej_2",
      subscription: { correlationID: activeSubId, globalID: "woovi_sub_active_1" },
      charge: { transactionID: "tx_fail_001" },
    });
    expect(res2.status).toBe(200);
    expect(sentEmails).toHaveLength(1);

    // 3) Guarda de estado: assinatura CANCELLED não volta para PAST_DUE nem envia e-mail
    const res3 = await sendWoovi({
      event: "PIX_AUTOMATIC_COBR_REJECTED",
      eventId: "evt_cobr_rej_cancelled",
      subscription: { correlationID: cancelledSubId, globalID: "woovi_sub_cancelled_1" },
      charge: { transactionID: "tx_fail_002" },
    });
    expect(res3.status).toBe(200);
    expect(await res3.json()).toMatchObject({
      ok: true,
      processed: false,
      reason: "subscription_not_active",
    });

    const cancelledRow = (
      await db.select().from(subscriptions).where(eq(subscriptions.id, cancelledSubId))
    )[0]!;
    expect(cancelledRow.status).toBe("CANCELLED");
    expect(sentEmails).toHaveLength(1);

    // Período PRO já pago permanece preservado
    const ent = (
      await db.select().from(entitlements).where(eq(entitlements.userId, userId))
    )[0]!;
    expect(ent.tier).toBe("PRO");
    expect(ent.proExpiresAt).toBe(nowMs + 10 * DAY_MS);
  });
});
