/// <reference types="node" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDb } from "./db";
import type { Env } from "./env";
import { createApp } from "./index";
import { hmacSha256Base64 } from "./lib/crypto";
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
    ENCRYPTION_KEY: btoa("0123456789abcdef0123456789abcdef"),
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

function frontCard(email: string, idempotencyKey?: string) {
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
    },
    body: JSON.stringify({
      paymentMethod: "CARD",
      cardSingleUseToken: "ctok_single_abc",
      customer: { name: "Comprador Teste", email, taxId: "52998224725" },
    }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Checkout — regressões de segurança (revisão IB-010/IB-011/IB-013)", () => {
  it("não emite sessão quando o e-mail pertence a conta pré-existente (anti account takeover)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env, sqlite } = setup();
    const past = Date.now() - 60_000;
    sqlite
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('victim', 'Vítima', 'vitima@exemplo.com', 1, ?, ?)"
      )
      .run(past, past);
    const app = createApp();

    const res = await app.request(
      "/api/checkout/front",
      frontCard("vitima@exemplo.com"),
      env
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: "PAID",
      nextStep: "CHECK_EMAIL",
      autoLogin: false,
    });
    const cookies = cookiesOf(res);
    expect(cookies).not.toContain("better-auth.session_token=");
    expect(cookies).toContain("ib_order=");
  });

  it("replay de Idempotency-Key sem cookie ib_order do pedido retorna 409 sem sessão", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env } = setup();
    const app = createApp();

    const first = await app.request(
      "/api/checkout/front",
      frontCard("novo@exemplo.com", "idem-front-1"),
      env
    );
    expect(first.status).toBe(200);
    expect(cookiesOf(first)).toContain("better-auth.session_token=");
    const orderCookie = cookiesOf(first)
      .split("; ")
      .find((c) => c.startsWith("ib_order="))!;

    const attacker = await app.request(
      "/api/checkout/front",
      frontCard("novo@exemplo.com", "idem-front-1"),
      env
    );
    expect(attacker.status).toBe(409);
    expect(cookiesOf(attacker)).not.toContain("better-auth.session_token=");

    const owner = await app.request(
      "/api/checkout/front",
      {
        ...frontCard("novo@exemplo.com", "idem-front-1"),
        headers: {
          "content-type": "application/json",
          "idempotency-key": "idem-front-1",
          cookie: orderCookie,
        },
      },
      env
    );
    expect(owner.status).toBe(200);
    expect(await owner.json()).toMatchObject({ status: "PAID", autoLogin: true });
  });

  it("OTO com Idempotency-Key repetida não cobra duas vezes", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => {
      logs.push(a.map(String).join(" "));
    });
    const { env, sqlite } = setup();
    const app = createApp();
    const front = await app.request(
      "/api/checkout/front",
      frontCard("oto@exemplo.com"),
      env
    );
    const cookie = cookiesOf(front);
    const oto = () =>
      app.request(
        "/api/checkout/oto",
        {
          method: "POST",
          headers: {
            cookie,
            "content-type": "application/json",
            "idempotency-key": "idem-oto-1",
          },
          body: JSON.stringify({
            plan: "PRO_ANNUAL_297",
            paymentMethod: "SAVED_CARD",
            installments: 1,
          }),
        },
        env
      );
    expect((await oto()).status).toBe(200);
    const again = await oto();
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ status: "PAID", duplicate: true });
    const charges = logs.filter(
      (l) => l.includes("createCardCharge") && l.includes('"oneClick":true')
    );
    expect(charges).toHaveLength(1);
    const subs = sqlite
      .prepare("SELECT count(*) AS n FROM subscriptions")
      .get() as { n: number };
    expect(subs.n).toBe(1);
  });

  it("webhook de pedido de cartão já pago não reenvia CAPI; quiz migra no máximo 4 imóveis no Lite", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env, sqlite } = setup({
      META_PIXEL_ID: "123",
      META_CAPI_TOKEN: "tok",
    });
    sqlite
      .prepare(
        "INSERT INTO quiz_sessions (id, email, answers_json, created_at) VALUES ('quiz-big', 'q@exemplo.com', ?, ?)"
      )
      .run(
        JSON.stringify({ propertyCount: 9, monthlyRevenueBrl: 45000 }),
        Date.now()
      );
    const capiCalls: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        capiCalls.push(String(input));
        return new Response("{}", { status: 200 });
      });
    const app = createApp();

    const front = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          quizSessionId: "quiz-big",
          paymentMethod: "CARD",
          cardSingleUseToken: "ctok_1",
          customer: {
            name: "Quiz Comprador",
            email: "q@exemplo.com",
            taxId: "52998224725",
          },
        }),
      },
      env
    );
    const { orderId } = (await front.json()) as { orderId: string };
    // Aguarda o disparo assíncrono (waitUntil) da CAPI — setTimeout(0) era
    // insuficiente sob carga (teste intermitente).
    for (let i = 0; i < 50 && !capiCalls.some((u) => u.includes("graph.facebook.com")); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const capiAfterFront = capiCalls.filter((u) =>
      u.includes("graph.facebook.com")
    ).length;
    expect(capiAfterFront).toBe(1);

    const body = JSON.stringify({
      id: "evt_card_paid_1",
      event: "transparent.completed",
      data: { externalId: orderId },
    });
    const res = await app.request(
      "/api/webhooks/abacatepay",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-secret": "whsec_test_123",
          "x-webhook-signature": await hmacSha256Base64(
            body,
            "whpub_test_456"
          ),
        },
        body,
      },
      env
    );
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 0));
    expect(
      capiCalls.filter((u) => u.includes("graph.facebook.com")).length
    ).toBe(1);
    fetchSpy.mockRestore();

    const props = sqlite
      .prepare("SELECT count(*) AS n FROM properties")
      .get() as { n: number };
    expect(props.n).toBe(4);
  });

  it("falha no processamento libera o event_id para a retentativa do provedor", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { env, sqlite } = setup();
    const now = Date.now();
    // Pedido sem userId nem e-mail: o provisionamento lança erro.
    sqlite
      .prepare(
        `INSERT INTO orders (id, funnel, order_kind, provider, payment_method, installments, amount_cents, status, refund_status, tracking_event_id, idempotency_key, created_at)
         VALUES ('ord-broken', 'FUNNEL_A', 'FRONT_LITE', 'ABACATEPAY', 'PIX', 1, 9700, 'PENDING', 'NONE', 'trk-1', 'idem-broken', ?)`
      )
      .run(now);
    const app = createApp();
    const body = JSON.stringify({
      id: "evt_broken_1",
      event: "transparent.completed",
      data: { externalId: "ord-broken" },
    });
    const send = async () =>
      app.request(
        "/api/webhooks/abacatepay?webhookSecret=whsec_test_123",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-webhook-signature": await hmacSha256Base64(
              body,
              "whpub_test_456"
            ),
          },
          body,
        },
        env
      );
    expect((await send()).status).toBe(500);
    const left = sqlite
      .prepare(
        "SELECT count(*) AS n FROM webhook_events WHERE event_id = 'evt_broken_1'"
      )
      .get() as { n: number };
    expect(left.n).toBe(0);
    // Retentativa não é tratada como duplicata.
    const retry = await send();
    expect(retry.status).toBe(500);
  });

  it("exige CPF válido (dígitos verificadores) e nome completo (mín. 2 palavras) em Front, OTO (com customer), SaaS e Pix Auto", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env } = setup();
    const app = createApp();

    // 1. Front: sem CPF, CPF inválido e nome com 1 palavra -> 400 VALIDATION_ERROR
    for (const customer of [
      { name: "Ana Silva", email: "a@exemplo.com" },
      { name: "Ana Silva", email: "a@exemplo.com", taxId: "12345678901" },
      { name: "Ana Silva", email: "a@exemplo.com", taxId: "11111111111" },
      { name: "Ana", email: "a@exemplo.com", taxId: "52998224725" },
    ]) {
      const res = await app.request(
        "/api/checkout/front",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            paymentMethod: "PIX",
            customer,
          }),
        },
        env,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    }

    // 2. SaaS: CPF inválido e nome com 1 palavra -> 400 VALIDATION_ERROR
    for (const customer of [
      { name: "Carlos Silva", email: "c@exemplo.com", taxId: "00000000000" },
      { name: "Carlos", email: "c@exemplo.com", taxId: "52998224725" },
    ]) {
      const res = await app.request(
        "/api/checkout/saas",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            plan: "SAAS_ANNUAL_397",
            method: "PIX",
            customer,
          }),
        },
        env,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    }

    // 3. Pix Auto: CPF inválido e nome com 1 palavra -> 400 VALIDATION_ERROR
    for (const customer of [
      { name: "Maria Souza", email: "m@exemplo.com", taxId: "12345678901" },
      { name: "Maria", email: "m@exemplo.com", taxId: "52998224725" },
    ]) {
      const res = await app.request(
        "/api/checkout/pix-auto",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            plan: "PRO_MONTHLY_39",
            customer,
            address: {
              zipcode: "01310-100",
              street: "Av. Paulista",
              number: "1000",
              neighborhood: "Bela Vista",
              city: "São Paulo",
              state: "SP",
            },
          }),
        },
        env,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    }

    // 4. OTO (quando envia customer): CPF inválido ou nome incompleto -> 400 VALIDATION_ERROR
    const frontOk = await app.request(
      "/api/checkout/front",
      frontCard("oto-val@exemplo.com"),
      env,
    );
    expect(frontOk.status).toBe(200);
    const sessionCookie = cookiesOf(frontOk);

    for (const customer of [
      { name: "João Silva", email: "oto-val@exemplo.com", taxId: "12345678901" },
      { name: "João", email: "oto-val@exemplo.com", taxId: "52998224725" },
    ]) {
      const res = await app.request(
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
            installments: 1,
            customer,
          }),
        },
        env,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    }
  });

  it("webhook AbacatePay rejeita divergência de valor pago (200 amount_mismatch sem marcar PAID) e aceita valor exato", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { env, sqlite } = setup();
    const app = createApp();

    // Cria pedido PIX de R$ 97,00 (9700 centavos)
    const pixRes = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          includeBump: false,
          paymentMethod: "PIX",
          customer: {
            name: "Paula Auditoria",
            email: "paula.amount@exemplo.com",
            taxId: "52998224725",
          },
        }),
      },
      env,
    );
    expect(pixRes.status).toBe(200);
    const { orderId } = (await pixRes.json()) as { orderId: string };

    const sendWebhook = async (payloadObj: Record<string, unknown>) => {
      const body = JSON.stringify(payloadObj);
      return app.request(
        "/api/webhooks/abacatepay?webhookSecret=whsec_test_123",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-webhook-signature": await hmacSha256Base64(
              body,
              "whpub_test_456",
            ),
          },
          body,
        },
        env,
      );
    };

    // 1. Divergência em data.transparent.amount (100 centavos != 9700)
    const mismatch1 = await sendWebhook({
      id: "evt_mismatch_1",
      event: "transparent.completed",
      data: {
        transparent: {
          externalId: orderId,
          amount: 100,
        },
      },
    });
    expect(mismatch1.status).toBe(200);
    expect(await mismatch1.json()).toMatchObject({
      ok: true,
      processed: false,
      reason: "amount_mismatch",
      orderId,
    });
    expect(warnSpy).toHaveBeenCalled();

    // Pedido continua PENDING
    const orderAfterMismatch = sqlite
      .prepare("SELECT status FROM orders WHERE id = ?")
      .get(orderId) as { status: string };
    expect(orderAfterMismatch.status).toBe("PENDING");

    // 2. Divergência em data.amount (9699 != 9700)
    const mismatch2 = await sendWebhook({
      id: "evt_mismatch_2",
      event: "transparent.completed",
      data: {
        externalId: orderId,
        amount: 9699,
      },
    });
    expect(mismatch2.status).toBe(200);
    expect(await mismatch2.json()).toMatchObject({
      processed: false,
      reason: "amount_mismatch",
    });

    // 3. Valor bruto exato (amount 9700) -> marca PAID, mesmo com `paidAmount`
    //    líquido de taxa e `platformFee` (campos ignorados na conferência).
    const exact = await sendWebhook({
      id: "evt_exact_1",
      event: "transparent.completed",
      data: {
        transparent: {
          externalId: orderId,
          amount: 9700,
          paidAmount: 9620,
          platformFee: 80,
          customerFee: null,
          status: "PAID",
        },
      },
    });
    expect(exact.status).toBe(200);
    expect(await exact.json()).toMatchObject({
      ok: true,
      processed: true,
      orderId,
    });

    const orderAfterExact = sqlite
      .prepare("SELECT status FROM orders WHERE id = ?")
      .get(orderId) as { status: string };
    expect(orderAfterExact.status).toBe("PAID");
  });

  it("webhook AbacatePay aceita repasse de taxa (amount - customerFee = pedido) em checkout.completed", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { env, sqlite } = setup();
    const app = createApp();

    const pixRes = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          includeBump: false,
          paymentMethod: "PIX",
          customer: {
            name: "Rita Repasse",
            email: "rita.repasse@exemplo.com",
            taxId: "52998224725",
          },
        }),
      },
      env,
    );
    expect(pixRes.status).toBe(200);
    const { orderId } = (await pixRes.json()) as { orderId: string };

    const body = JSON.stringify({
      id: "evt_customer_fee_1",
      event: "checkout.completed",
      apiVersion: 2,
      data: {
        checkout: {
          id: "bill_fee_1",
          externalId: orderId,
          amount: 10500,
          paidAmount: 10500,
          customerFee: 800,
          platformFee: 300,
          status: "PAID",
        },
      },
    });
    const res = await app.request(
      "/api/webhooks/abacatepay?webhookSecret=whsec_test_123",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-webhook-signature": await hmacSha256Base64(body, "whpub_test_456"),
        },
        body,
      },
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, processed: true, orderId });
    const row = sqlite
      .prepare("SELECT status FROM orders WHERE id = ?")
      .get(orderId) as { status: string };
    expect(row.status).toBe("PAID");
  });
});
