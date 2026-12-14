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
      customer: { name: "Comprador", email },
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
          customer: { name: "Quiz", email: "q@exemplo.com" },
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
});
