/// <reference types="node" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionForUser } from "./auth";
import {
  createDb,
  emailLogs,
  entitlements,
  ipcaHistory,
  monthlyLedger,
  quizSessions,
  subscriptions,
  user,
} from "./db";
import type { Env } from "./env";
import { createApp } from "./index";
import { hmacSha256Base64, sha256Hex } from "./lib/crypto";
import {
  emailRecipientKey,
  UNSUBSCRIBED_TEMPLATE_KEY,
} from "./lib/email-templates";
import {
  buildGoogleUserIdentifiers,
  clearGoogleOAuthCache,
  normalizeGoogleEmail,
  normalizeGooglePhoneBR,
  sendGoogleConversionOnce,
  uploadGoogleClickConversion,
} from "./lib/tracking-google";
import { GEO_ARTICLE_SLUGS } from "./pages/llms-txt";
import { runIpcaCronJob } from "./routes/cron-ipca";
import { runLifecycleCron } from "./routes/cron-lifecycle";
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

function cookiesOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .join("; ");
}

function setup(overrides: Partial<Env> = {}) {
  clearGoogleOAuthCache();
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
    ADMIN_API_TOKEN: "admin_token_hls_999",
    ...overrides,
  };
  return { env, sqlite, db: createDb(d1) };
}

afterEach(() => {
  clearGoogleOAuthCache();
  vi.restoreAllMocks();
});

// ============================================================================
// IB-026 — Funil B: /api/express/lead, /api/checkout/saas e E4 Dia 3
// ============================================================================

describe("IB-026 — Backend Funil B (Express Lead + Checkout SaaS + E4 Dia 3)", () => {
  it("POST /api/express/lead persiste SAAS_EXPRESS, grava cookies ib_lead/ib_gclid e dispara Meta CAPI + Google EC", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env, db } = setup({
      META_PIXEL_ID: "1234567890",
      META_CAPI_TOKEN: "capi_token_test",
      GOOGLE_ADS_CUSTOMER_ID: "123-456-7890",
      GOOGLE_ADS_DEVELOPER_TOKEN: "dev_tok_test",
      GOOGLE_ADS_CONVERSION_ACTION_LEAD_EXPRESS: "111222333",
      GOOGLE_ADS_OAUTH_CLIENT_ID: "cid",
      GOOGLE_ADS_OAUTH_CLIENT_SECRET: "csec",
      GOOGLE_ADS_OAUTH_REFRESH_TOKEN: "rtok",
    });

    const calledUrls: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const app = createApp({ expressDeps: { fetchImpl: fakeFetch } });
    const res = await app.request(
      "/api/express/lead",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "  Host.Pro@Exemplo.COM ",
          whatsapp: "(11) 98888-7777",
          inputs: { monthlyRevenue: 35000, properties: 5, rentalType: "SHORT_STAY" },
          tracking: {
            utm_source: "google",
            utm_medium: "cpc",
            gclid: "gclid_abc_123",
            fbp: "fb.1.111.222",
          },
        }),
      },
      env,
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      leadId: string;
      leadEventId: string;
      preview: { isPfTaxpayerIbsCbs: boolean };
    };
    expect(json.leadId).toBeTruthy();
    expect(json.leadEventId).toBe(`lead_${json.leadId}`);
    expect(json.preview.isPfTaxpayerIbsCbs).toBe(true);

    const setCookies = res.headers.getSetCookie().join("; ");
    expect(setCookies).toContain(`ib_lead=${json.leadId}`);
    expect(setCookies).toContain("ib_gclid=gclid_abc_123");

    const row = (
      await db.select().from(quizSessions).where(eq(quizSessions.id, json.leadId))
    )[0]!;
    expect(row.funnel).toBe("SAAS_EXPRESS");
    expect(row.email).toBe("host.pro@exemplo.com");
    expect(row.gclid).toBe("gclid_abc_123");

    // Aguarda tasks assíncronas de waitUntil de forma determinística
    await vi.waitFor(() => {
      expect(calledUrls.some((u) => u.includes("graph.facebook.com"))).toBe(true);
      expect(calledUrls.some((u) => u.includes(":uploadClickConversions"))).toBe(
        true,
      );
    });
  });

  it("POST /api/checkout/saas (PIX anual + bump) -> webhook AbacatePay -> /api/me PRO + hasBumpKit", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env } = setup();
    const app = createApp();

    // 1) Cria pedido PIX anual com bump (R$ 397 + R$ 47 = R$ 444)
    const checkoutRes = await app.request(
      "/api/checkout/saas",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": "saas-pix-001",
        },
        body: JSON.stringify({
          plan: "SAAS_ANNUAL_397",
          bump: true,
          method: "PIX",
          customer: {
            name: "Carlos Investidor",
            email: "carlos.saas@exemplo.com",
            phone: "11999990000",
            taxId: "52998224725",
          },
          tracking: { gclid: "gclid_saas_pix" },
        }),
      },
      env,
    );

    expect(checkoutRes.status).toBe(200);
    const checkoutData = (await checkoutRes.json()) as {
      orderId: string;
      status: string;
      brCode: string;
      pix: { brCode: string };
      trackingEventId: string;
    };
    expect(checkoutData.status).toBe("PENDING");
    expect(checkoutData.brCode).toBeTruthy();
    expect(checkoutData.pix.brCode).toBe(checkoutData.brCode);
    const orderCookie = cookiesOf(checkoutRes);
    expect(orderCookie).toContain("ib_order=");

    // 2) Webhook AbacatePay confirma pagamento
    const webhookPayload = JSON.stringify({
      id: "evt_saas_pix_1",
      event: "transparent.completed",
      data: { id: "pix_mock_1", externalId: checkoutData.orderId },
    });
    const sig = await hmacSha256Base64(
      webhookPayload,
      env.ABACATE_WEBHOOK_PUBLIC_KEY!,
    );
    const whRes = await app.request(
      `/api/webhooks/abacatepay?webhookSecret=${env.ABACATE_WEBHOOK_SECRET}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": sig,
        },
        body: webhookPayload,
      },
      env,
    );
    expect(whRes.status).toBe(200);

    // 3) Polling /api/orders/:id/status devolve autoLogin=true + nextStep="APP" + sessão
    const pollRes = await app.request(
      `/api/orders/${checkoutData.orderId}/status`,
      { method: "GET", headers: { cookie: orderCookie } },
      env,
    );
    expect(pollRes.status).toBe(200);
    const pollJson = (await pollRes.json()) as {
      status: string;
      nextStep: string;
      autoLogin: boolean;
    };
    expect(pollJson).toMatchObject({
      status: "PAID",
      nextStep: "APP",
      autoLogin: true,
    });
    const sessionCookie = cookiesOf(pollRes);

    // 4) /api/me confirma PRO ativo + hasBumpKit = true
    const meRes = await app.request(
      "/api/me",
      { method: "GET", headers: { cookie: sessionCookie } },
      env,
    );
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as {
      entitlement: { tier: string; hasBumpKit: boolean; isProActive: boolean };
    };
    expect(meJson.entitlement.tier).toBe("PRO");
    expect(meJson.entitlement.isProActive).toBe(true);
    expect(meJson.entitlement.hasBumpKit).toBe(true);
  });

  it("POST /api/checkout/saas mensal rejeita PIX (400) e aceita CARD criando assinatura CARD_TOKEN_CRON MONTHLY", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env, db } = setup();
    const app = createApp();

    const pixMonthly = await app.request(
      "/api/checkout/saas",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          plan: "SAAS_MONTHLY_49",
          method: "PIX",
          customer: { name: "Ana", email: "ana.mensal@exemplo.com" },
        }),
      },
      env,
    );
    expect(pixMonthly.status).toBe(400);

    const cardMonthly = await app.request(
      "/api/checkout/saas",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          plan: "SAAS_MONTHLY_49",
          bump: true,
          method: "CARD",
          card: { cardToken: "ctok_monthly_123", installments: 1 },
          customer: {
            name: "Ana Mensal",
            email: "ana.mensal@exemplo.com",
            taxId: "52998224725",
          },
        }),
      },
      env,
    );
    expect(cardMonthly.status).toBe(200);
    const cardJson = (await cardMonthly.json()) as {
      status: string;
      nextStep: string;
      autoLogin: boolean;
    };
    expect(cardJson.status).toBe("PAID");
    expect(cardJson.nextStep).toBe("APP");
    expect(cardJson.autoLogin).toBe(true);

    const subs = await db.select().from(subscriptions);
    expect(subs).toHaveLength(1);
    expect(subs[0]!.billingMethod).toBe("CARD_TOKEN_CRON");
    expect(subs[0]!.cycle).toBe("MONTHLY");
    expect(subs[0]!.amountCents).toBe(4900); // renovação nunca cobra bump
    expect(subs[0]!.autoRenew).toBe(1);
  });

  it("E4 Downsell Ponte (Dia 3): envia 1x para leads SAAS_EXPRESS, ignora compradores PRO e respeita unsubscribe", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const nowMs = Date.UTC(2027, 4, 10, 14, 0, 0);
    const { env, db } = setup({ MILLIONSEND_API_KEY: "ms_test_e4" });

    // 1) Lead elegível (3 dias e meio)
    await db.insert(quizSessions).values({
      id: "lead-e4-ok",
      funnel: "SAAS_EXPRESS",
      email: "lead.e4@exemplo.com",
      answersJson: JSON.stringify({ name: "Pedro Express" }),
      computedPreviewJson: JSON.stringify({ leadEventId: "lead_lead-e4-ok" }),
      createdAt: nowMs - 3.5 * DAY_MS,
    });
    // 2) Lead recente (1 dia — ainda não)
    await db.insert(quizSessions).values({
      id: "lead-e4-new",
      funnel: "SAAS_EXPRESS",
      email: "recente@exemplo.com",
      answersJson: JSON.stringify({ name: "Novo" }),
      computedPreviewJson: null,
      createdAt: nowMs - 1 * DAY_MS,
    });
    // 3) Lead descadastrado
    await db.insert(quizSessions).values({
      id: "lead-e4-unsub",
      funnel: "SAAS_EXPRESS",
      email: "unsub.e4@exemplo.com",
      answersJson: JSON.stringify({ name: "Optout" }),
      computedPreviewJson: null,
      createdAt: nowMs - 4 * DAY_MS,
    });
    await db.insert(emailLogs).values({
      recipientKey: emailRecipientKey("unsub.e4@exemplo.com"),
      templateKey: UNSUBSCRIBED_TEMPLATE_KEY,
      millionsendId: null,
      sentAt: nowMs - 2 * DAY_MS,
    });

    const sent: Array<{ to: string; subject: string }> = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        to: string;
        subject: string;
      };
      sent.push({ to: body.to, subject: body.subject });
      return new Response(JSON.stringify({ id: `ms_${sent.length}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const run1 = await runLifecycleCron(env, nowMs, { fetchImpl: fakeFetch });
    expect(run1.sent.E4).toBe(1);
    expect(run1.sent.E2).toBe(0);
    expect(run1.sent.E3).toBe(0);
    // Opt-out é filtrado diretamente no SQL via NOT EXISTS (email_logs ...)
    expect(run1.skippedUnsubscribed).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("lead.e4@exemplo.com");

    // Segunda execução deduplica E4 diretamente no SQL (ZERO reenvio)
    const run2 = await runLifecycleCron(env, nowMs + 60_000, {
      fetchImpl: fakeFetch,
    });
    expect(run2.sent.E4).toBe(0);
    expect(run2.skippedDuplicate).toBe(0);
    expect(sent).toHaveLength(1);
  });
});

// ============================================================================
// IB-027 — Google Ads Enhanced Conversions
// ============================================================================

describe("IB-027 — Google Ads Enhanced Conversions (hash, normalização, dedup, sem gclid)", () => {
  it("normaliza e-mail e telefone E.164 BR e gera SHA-256 hex", async () => {
    expect(normalizeGoogleEmail("  USER@Example.COM ")).toBe("user@example.com");
    expect(normalizeGoogleEmail(" Joao.Silva@GMail.com")).toBe("joaosilva@gmail.com");
    expect(normalizeGoogleEmail("joao.silva@empresa.com.br")).toBe("joao.silva@empresa.com.br");
    expect(normalizeGooglePhoneBR("(11) 98765-4321")).toBe("+5511987654321");
    expect(normalizeGooglePhoneBR("011 98765-4321")).toBe("+5511987654321");
    expect(normalizeGooglePhoneBR("5511987654321")).toBe("+5511987654321");
    expect(normalizeGooglePhoneBR("+55 (21) 3333-4444")).toBe("+552133334444");

    const ids = await buildGoogleUserIdentifiers({
      email: "  USER@Example.COM ",
      phone: "(11) 98765-4321",
    });
    expect(ids).toEqual([
      { hashedEmail: await sha256Hex("user@example.com") },
      { hashedPhoneNumber: await sha256Hex("+5511987654321") },
    ]);
  });

  it("sem gclid não envia click conversion; com gclid deduplica atomicamente em tracking_claims", async () => {
    const { env, db } = setup({
      GOOGLE_ADS_CUSTOMER_ID: "123-456-7890",
      GOOGLE_ADS_DEVELOPER_TOKEN: "dev_token",
      GOOGLE_ADS_CONVERSION_ACTION_PURCHASE_PRO: "999888777",
      GOOGLE_ADS_OAUTH_CLIENT_ID: "cid",
      GOOGLE_ADS_OAUTH_CLIENT_SECRET: "csec",
      GOOGLE_ADS_OAUTH_REFRESH_TOKEN: "rtok",
    });

    const uploadCalls: Array<Record<string, unknown>> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({ access_token: "ya29.tok", expires_in: 3600 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes(":uploadClickConversions")) {
        uploadCalls.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ results: [{}] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    // 1) Sem gclid -> não chama API
    const noGclid = await uploadGoogleClickConversion(
      env,
      {
        eventName: "Purchase_Pro",
        claimKey: "order:no-gclid",
        gclid: null,
        conversionValue: 397,
        orderId: "no-gclid",
      },
      fakeFetch,
    );
    expect(noGclid).toEqual({
      sent: false,
      skipped: true,
      reason: "missing_gclid",
    });
    expect(uploadCalls).toHaveLength(0);

    // 2) Com gclid -> envia 1x e deduplica na 2ª tentativa
    const first = await sendGoogleConversionOnce(
      db,
      env,
      {
        eventName: "Purchase_Pro",
        claimKey: "order:ord-123",
        gclid: "gclid_xyz",
        conversionValue: 397,
        orderId: "ord-123",
        userData: { email: "buyer@exemplo.com", phone: "11999998888" },
      },
      fakeFetch,
    );
    expect(first.sent).toBe(true);
    expect(uploadCalls).toHaveLength(1);

    const dup = await sendGoogleConversionOnce(
      db,
      env,
      {
        eventName: "Purchase_Pro",
        claimKey: "order:ord-123",
        gclid: "gclid_xyz",
        conversionValue: 397,
        orderId: "ord-123",
      },
      fakeFetch,
    );
    expect(dup).toEqual({ sent: false, skipped: true, reason: "duplicate" });
    expect(uploadCalls).toHaveLength(1);
  });
});

// ============================================================================
// IB-028 — Motor GEO (/llms.txt, /sitemap.xml e 4 artigos SSR)
// ============================================================================

describe("IB-028 — Motor GEO (/llms.txt, /sitemap.xml e 4 artigos SSR)", () => {
  it("serve /llms.txt (text/plain) e /sitemap.xml (application/xml) com 200 OK", async () => {
    const { env } = setup();
    const app = createApp();

    const llmsRes = await app.request("https://imovelblindado.com.br/llms.txt", {}, env);
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const llmsBody = await llmsRes.text();
    expect(llmsBody).toContain("Art. 251");
    expect(llmsBody).toContain("6,30%");
    expect(llmsBody).toContain("/saas#calculadora");
    for (const slug of GEO_ARTICLE_SLUGS) {
      expect(llmsBody).toContain(slug);
    }

    const smRes = await app.request("https://imovelblindado.com.br/sitemap.xml", {}, env);
    expect(smRes.status).toBe(200);
    expect(smRes.headers.get("content-type")).toContain("application/xml");
    const smBody = await smRes.text();
    expect(smBody).toContain("<urlset");
    for (const slug of GEO_ARTICLE_SLUGS) {
      expect(smBody).toContain(`https://imovelblindado.com.br${slug}`);
    }
  });

  it("serve os 4 artigos GEO com 200, JSON-LD Article + FAQPage válidos, números-chave e CTA /saas#calculadora", async () => {
    const { env } = setup();
    const app = createApp();

    for (const slug of GEO_ARTICLE_SLUGS) {
      const res = await app.request(`https://imovelblindado.com.br${slug}`, {}, env);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      const html = await res.text();

      expect(html).toContain("/saas#calculadora");
      expect(html).toContain(`rel="canonical" href="https://imovelblindado.com.br${slug}"`);
      expect(html).toContain("<table");

      const jsonLdMatches = Array.from(
        html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g),
      );
      expect(jsonLdMatches.length).toBeGreaterThanOrEqual(2);
      const parsedSchemas = jsonLdMatches.map((m) => JSON.parse(m[1]!));
      const types = parsedSchemas.map((s) => s["@type"]);
      expect(types).toContain("Article");
      expect(types).toContain("FAQPage");
    }
  });
});

// ============================================================================
// IB-030 — Anúncio HLS + Streaming R2 dos 6 módulos
// ============================================================================

describe("IB-030 — Anúncio administrativo de vídeos HLS e verificação /api/media/hls/*", () => {
  it("POST /api/admin/announce/videos protege com ADMIN_API_TOKEN, suporta dryRun e envia 1x respeitando unsubscribe", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const nowMs = Date.UTC(2027, 5, 1, 12, 0, 0);
    const { env, db } = setup({ MILLIONSEND_API_KEY: "ms_hls_key" });

    // Sem ADMIN_API_TOKEN configurado -> 404
    const appNoToken = createApp();
    const res404 = await appNoToken.request(
      "/api/admin/announce/videos",
      { method: "POST" },
      { ...env, ADMIN_API_TOKEN: undefined },
    );
    expect(res404.status).toBe(404);

    // Token errado -> 401
    const res401 = await appNoToken.request(
      "/api/admin/announce/videos",
      {
        method: "POST",
        headers: { authorization: "Bearer wrong_token" },
      },
      env,
    );
    expect(res401.status).toBe(401);

    // Popula usuários: LITE, PRO, FREE e LITE unsubscribed
    await db.insert(user).values([
      {
        id: "u-lite",
        name: "Lite User",
        email: "lite@exemplo.com",
        emailVerified: true,
        image: null,
        createdAt: new Date(nowMs),
        updatedAt: new Date(nowMs),
      },
      {
        id: "u-pro",
        name: "Pro User",
        email: "pro@exemplo.com",
        emailVerified: true,
        image: null,
        createdAt: new Date(nowMs),
        updatedAt: new Date(nowMs),
      },
      {
        id: "u-free",
        name: "Free User",
        email: "free@exemplo.com",
        emailVerified: true,
        image: null,
        createdAt: new Date(nowMs),
        updatedAt: new Date(nowMs),
      },
      {
        id: "u-unsub",
        name: "Unsub User",
        email: "unsub@exemplo.com",
        emailVerified: true,
        image: null,
        createdAt: new Date(nowMs),
        updatedAt: new Date(nowMs),
      },
    ]);
    await db.insert(entitlements).values([
      { userId: "u-lite", tier: "LITE", liteLifetime: 1, hasBumpKit: 0, proExpiresAt: null, updatedAt: nowMs },
      { userId: "u-pro", tier: "PRO", liteLifetime: 0, hasBumpKit: 0, proExpiresAt: nowMs + 30 * DAY_MS, updatedAt: nowMs },
      { userId: "u-free", tier: "FREE", liteLifetime: 0, hasBumpKit: 0, proExpiresAt: null, updatedAt: nowMs },
      { userId: "u-unsub", tier: "LITE", liteLifetime: 1, hasBumpKit: 0, proExpiresAt: null, updatedAt: nowMs },
    ]);
    await db.insert(emailLogs).values({
      recipientKey: emailRecipientKey("unsub@exemplo.com"),
      templateKey: UNSUBSCRIBED_TEMPLATE_KEY,
      millionsendId: null,
      sentAt: nowMs,
    });

    const sentTo: string[] = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { to: string };
      sentTo.push(body.to);
      return new Response(JSON.stringify({ id: `ms_${sentTo.length}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const app = createApp({ adminAnnounceDeps: { fetchImpl: fakeFetch, now: () => nowMs } });

    // dryRun = true -> 2 elegíveis, 1 unsub, 0 enviados
    const dryRes = await app.request(
      "/api/admin/announce/videos",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.ADMIN_API_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ dryRun: true, batchSize: 2 }),
      },
      env,
    );
    expect(dryRes.status).toBe(200);
    expect(await dryRes.json()).toMatchObject({
      ok: true,
      dryRun: true,
      eligible: 2,
      sent: 0,
      skippedUnsubscribed: 1,
    });
    expect(sentTo).toHaveLength(0);

    // Disparo real -> envia 2 e-mails
    const realRes = await app.request(
      "/api/admin/announce/videos",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.ADMIN_API_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ dryRun: false, batchSize: 2 }),
      },
      env,
    );
    expect(realRes.status).toBe(200);
    expect(await realRes.json()).toMatchObject({
      ok: true,
      dryRun: false,
      eligible: 2,
      sent: 2,
      skippedUnsubscribed: 1,
    });
    expect(sentTo.sort()).toEqual(["lite@exemplo.com", "pro@exemplo.com"]);

    // Reexecução -> tudo pulado como duplicata
    const replayRes = await app.request(
      "/api/admin/announce/videos",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.ADMIN_API_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ dryRun: false }),
      },
      env,
    );
    expect(replayRes.status).toBe(200);
    expect(await replayRes.json()).toMatchObject({
      sent: 0,
      skippedDuplicate: 2,
      skippedUnsubscribed: 1,
    });

    // Paginação por cursor (keyset): continua após o último userId processado
    const cursorRes = await app.request(
      "/api/admin/announce/videos",
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.ADMIN_API_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ dryRun: true, cursor: "u-pro" }),
      },
      env,
    );
    expect(await cursorRes.json()).toMatchObject({
      eligible: 0,
      skippedDuplicate: 0,
      skippedUnsubscribed: 1,
      hasMore: false,
      nextCursor: null,
    });
  });

  it("GET /api/media/hls/guides/modulo-01..06/* serve manifest .m3u8 e segmentos .ts com Range 206", async () => {
    const store = new Map<string, Uint8Array>();
    for (let n = 1; n <= 6; n++) {
      const slug = `modulo-0${n}`;
      store.set(
        `guides/${slug}/index.m3u8`,
        new TextEncoder().encode("#EXTM3U\n#EXTINF:6.0,\nsegment-00000.ts\n"),
      );
      store.set(
        `guides/${slug}/segment-00000.ts`,
        new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]),
      );
    }

    const fakeBucket = {
      head: async (key: string) => {
        const data = store.get(key);
        return data ? { size: data.byteLength } : null;
      },
      get: async (key: string, opts?: { range?: { offset: number; length: number } }) => {
        const data = store.get(key);
        if (!data) return null;
        const slice = opts?.range
          ? data.slice(opts.range.offset, opts.range.offset + opts.range.length)
          : data;
        return {
          size: data.byteLength,
          httpEtag: `"etag-${key}"`,
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(slice);
              controller.close();
            },
          }),
        };
      },
    } as unknown as R2Bucket;

    const { env, db } = setup({ MEDIA_BUCKET: fakeBucket });
    const nowMs = Date.now();
    await db.insert(user).values({
      id: "hls-user",
      name: "HLS User",
      email: "hls@exemplo.com",
      emailVerified: true,
      image: null,
      createdAt: new Date(nowMs),
      updatedAt: new Date(nowMs),
    });
    await db.insert(entitlements).values({
      userId: "hls-user",
      tier: "LITE",
      liteLifetime: 1,
      hasBumpKit: 0,
      proExpiresAt: null,
      updatedAt: nowMs,
    });
    const sess = await createSessionForUser(env, "hls-user");
    const cookie = sess.setCookie.split(";")[0]!;
    const app = createApp();

    for (let n = 1; n <= 6; n++) {
      const slug = `modulo-0${n}`;
      const m3u8Res = await app.request(
        `/api/media/hls/guides/${slug}/index.m3u8`,
        { headers: { cookie } },
        env,
      );
      expect(m3u8Res.status).toBe(200);
      expect(m3u8Res.headers.get("content-type")).toBe(
        "application/vnd.apple.mpegurl",
      );

      const segRes = await app.request(
        `/api/media/hls/guides/${slug}/segment-00000.ts`,
        { headers: { cookie, range: "bytes=0-7" } },
        env,
      );
      expect(segRes.status).toBe(206);
      expect(segRes.headers.get("content-range")).toBe("bytes 0-7/16");
      expect((await segRes.arrayBuffer()).byteLength).toBe(8);
    }
  });
});

// ============================================================================
// Pendência R1/R2 — cron-ipca E7 claim atômico em execuções concorrentes
// ============================================================================

describe("Pendência R1/R2 — cron-ipca E7 claim atômico em execução concorrente", () => {
  it("duas execuções concorrentes de runIpcaCronJob sobre o mesmo D1 enviam E7 exatamente 1x", async () => {
    const nowMs = Date.UTC(2027, 2, 12, 12, 0, 0);
    const { env, db } = setup({ MILLIONSEND_API_KEY: "ms_ipca_concurrent" });

    await db.insert(ipcaHistory).values({
      yearMonth: "2027-01",
      monthlyRate: 9.0,
      cumulativeFactor: 1.09,
      syncedAt: nowMs - 30 * DAY_MS,
    });
    await db.insert(user).values({
      id: "pro-conc-1",
      name: "Concorrente",
      email: "conc@exemplo.com",
      emailVerified: true,
      image: null,
      createdAt: new Date(nowMs - 60 * DAY_MS),
      updatedAt: new Date(nowMs - 60 * DAY_MS),
    });
    await db.insert(entitlements).values({
      userId: "pro-conc-1",
      tier: "PRO",
      liteLifetime: 0,
      hasBumpKit: 0,
      proExpiresAt: nowMs + 180 * DAY_MS,
      updatedAt: nowMs,
    });
    await db.insert(monthlyLedger).values({
      id: "led-1",
      userId: "pro-conc-1",
      propertyId: null,
      yearMonth: "2027-02",
      source: "AIRBNB_CSV",
      grossRentCents: 24_500_000,
      cleaningFeeCents: 0,
      platformFeeCents: 0,
      deductibleExpensesCents: 0,
      nonDeductibleExpensesCents: 0,
      nightsCount: 25,
      staysOver90d: 0,
      createdAt: nowMs - 5 * DAY_MS,
    });

    let emailCount = 0;
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("api.bcb.gov.br")) {
        return new Response(
          JSON.stringify([
            { data: "01/01/2027", valor: "9,00" },
            { data: "01/02/2027", valor: "0,50" },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      emailCount += 1;
      await new Promise((r) => setTimeout(r, 10));
      return new Response(JSON.stringify({ id: `ms_conc_${emailCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const [r1, r2] = await Promise.all([
      runIpcaCronJob(env, { fetchImpl: fakeFetch, nowMs }),
      runIpcaCronJob(env, { fetchImpl: fakeFetch, nowMs }),
    ]);

    expect(r1.alertsSent + r2.alertsSent).toBe(1);
    expect(emailCount).toBe(1);
  });
});
