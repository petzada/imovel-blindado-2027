/// <reference types="node" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionForUser } from "./auth";
import { createDb } from "./db";
import type { Env, RateLimitBinding } from "./env";
import { createApp } from "./index";
import { addCalendarMonths } from "./lib/entitlements";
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

function createFakeR2Bucket(files: Record<string, Uint8Array>): R2Bucket {
  return {
    head: async (key: string) => {
      const data = files[key];
      if (!data) return null;
      return { key, size: data.byteLength, httpEtag: `"etag-${key}"` } as unknown as R2Object;
    },
    get: async (key: string, options?: R2GetOptions) => {
      const data = files[key];
      if (!data) return null;
      const range = options?.range as
        | { offset?: number; length?: number; suffix?: number }
        | undefined;
      // Espelha o R2 real: intervalo fora do objeto lança erro em vez de retornar null.
      if (range && typeof range.offset === "number" && range.offset >= data.byteLength) {
        throw new Error("R2 InvalidRange (10039)");
      }

      let slice = data;
      if (range) {
        if (typeof range.suffix === "number") {
          const start = Math.max(0, data.byteLength - range.suffix);
          slice = data.subarray(start);
        } else if (typeof range.offset === "number") {
          const start = range.offset;
          const end =
            typeof range.length === "number"
              ? Math.min(data.byteLength, start + range.length)
              : data.byteLength;
          slice = data.subarray(start, end);
        }
      }

      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(slice);
          controller.close();
        },
      });

      return {
        key,
        size: data.byteLength,
        httpEtag: `"etag-${key}"`,
        body,
      } as unknown as R2ObjectBody;
    },
  } as unknown as R2Bucket;
}

function setup(overrides: Partial<Env> = {}) {
  const { d1, sqlite } = createNodeD1(MIGRATIONS);
  const env: Env = {
    DB: d1,
    MEDIA_BUCKET: createFakeR2Bucket({}),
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

describe("IB-016 — Ledger /api/ledger/import + /api/ledger/summary", () => {
  it("valida auth/tier, faz upsert idempotente (com e sem propertyId) e agrega summary anual", async () => {
    const { env, sqlite } = setup();
    const now = Date.now();
    sqlite
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)"
      )
      .run("u-lite", "Ana Lite", "ana@exemplo.com", now, now);
    sqlite
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)"
      )
      .run("u-free", "Pedro Free", "pedro@exemplo.com", now, now);
    sqlite
      .prepare(
        "INSERT INTO entitlements (user_id, tier, lite_lifetime, has_bump_kit, pro_expires_at, updated_at) VALUES ('u-lite', 'PRO', 1, 0, ?, ?)"
      )
      .run(now + 365 * 24 * 60 * 60 * 1000, now);
    sqlite
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)"
      )
      .run("u-only-lite", "Lia Lite", "lia@exemplo.com", now, now);
    sqlite
      .prepare(
        "INSERT INTO entitlements (user_id, tier, lite_lifetime, has_bump_kit, pro_expires_at, updated_at) VALUES ('u-only-lite', 'LITE', 1, 0, NULL, ?)"
      )
      .run(now);
    sqlite
      .prepare(
        "INSERT INTO entitlements (user_id, tier, lite_lifetime, has_bump_kit, pro_expires_at, updated_at) VALUES ('u-free', 'FREE', 0, 0, NULL, ?)"
      )
      .run(now);
    sqlite
      .prepare(
        "INSERT INTO properties (id, user_id, name, rental_type, monthly_gross_cents, created_at, updated_at) VALUES ('p-1', 'u-lite', 'Studio Copa', 'SHORT_STAY', 500000, ?, ?)"
      )
      .run(now, now);

    const app = createApp();
    const { setCookie: cookieLite } = await createSessionForUser(env, "u-lite");
    const { setCookie: cookieFree } = await createSessionForUser(env, "u-free");
    const headersLite = {
      cookie: cookieLite.split(";")[0]!,
      "content-type": "application/json",
    };

    // Sem sessão -> 401
    const unauth = await app.request("/api/ledger/summary?year=2027", {}, env);
    expect(unauth.status).toBe(401);

    // FREE -> 403
    const freeRes = await app.request(
      "/api/ledger/summary?year=2027",
      { headers: { cookie: cookieFree.split(";")[0]! } },
      env
    );
    expect(freeRes.status).toBe(403);

    // LITE vitalício sem Pro ativo -> 403 PRO_REQUIRED (Doc 00 §3: CSV/Carnê-Leão/Termômetro são Pro)
    const { setCookie: cookieOnlyLite } = await createSessionForUser(env, "u-only-lite");
    const liteImport = await app.request(
      "/api/ledger/import",
      {
        method: "POST",
        headers: { cookie: cookieOnlyLite.split(";")[0]!, "content-type": "application/json" },
        body: JSON.stringify({ source: "AIRBNB_CSV", months: [{ yearMonth: "2027-01", grossRentCents: 1 }] }),
      },
      env
    );
    expect(liteImport.status).toBe(403);
    expect(await liteImport.json()).toEqual({ code: "PRO_REQUIRED" });
    const liteSummary = await app.request(
      "/api/ledger/summary?year=2027",
      { headers: { cookie: cookieOnlyLite.split(";")[0]! } },
      env
    );
    expect(liteSummary.status).toBe(403);

    // Validação 400
    const badRes = await app.request(
      "/api/ledger/import",
      {
        method: "POST",
        headers: headersLite,
        body: JSON.stringify({
          source: "INVALID",
          months: [{ yearMonth: "2027-13", grossRentCents: -10 }],
        }),
      },
      env
    );
    expect(badRes.status).toBe(400);

    // Import 1 (sem propertyId + com propertyId)
    const imp1 = await app.request(
      "/api/ledger/import",
      {
        method: "POST",
        headers: headersLite,
        body: JSON.stringify({
          source: "AIRBNB_CSV",
          months: [
            {
              yearMonth: "2027-01",
              grossRentCents: 400_000,
              cleaningFeeCents: 50_000,
              platformFeeCents: 13_500,
              deductibleExpensesCents: 80_000,
              nonDeductibleExpensesCents: 20_000,
              nightsCount: 10,
              staysOver90d: 0,
            },
            {
              yearMonth: "2027-02",
              propertyId: "p-1",
              grossRentCents: 600_000,
              cleaningFeeCents: 60_000,
              platformFeeCents: 19_800,
              deductibleExpensesCents: 90_000,
              nonDeductibleExpensesCents: 0,
              nightsCount: 15,
              staysOver90d: 0,
            },
          ],
        }),
      },
      env
    );
    expect(imp1.status).toBe(200);
    expect(await imp1.json()).toMatchObject({
      ok: true,
      createdCount: 2,
      updatedCount: 0,
    });

    // Re-import idempotente dos mesmos meses (atualiza em vez de duplicar)
    const imp2 = await app.request(
      "/api/ledger/import",
      {
        method: "POST",
        headers: headersLite,
        body: JSON.stringify({
          source: "AIRBNB_CSV",
          months: [
            {
              yearMonth: "2027-01",
              grossRentCents: 450_000,
              cleaningFeeCents: 50_000,
              platformFeeCents: 15_000,
              deductibleExpensesCents: 80_000,
              nonDeductibleExpensesCents: 20_000,
              nightsCount: 12,
              staysOver90d: 0,
            },
          ],
        }),
      },
      env
    );
    expect(imp2.status).toBe(200);
    expect(await imp2.json()).toMatchObject({
      ok: true,
      createdCount: 0,
      updatedCount: 1,
    });

    // Summary 2027
    const summaryRes = await app.request(
      "/api/ledger/summary?year=2027",
      { headers: { cookie: cookieLite.split(";")[0]! } },
      env
    );
    expect(summaryRes.status).toBe(200);
    expect(await summaryRes.json()).toEqual({
      year: 2027,
      ytdGrossCents: 450_000 + 50_000 + 600_000 + 60_000,
      months: [
        {
          yearMonth: "2027-01",
          grossRentCents: 450_000,
          cleaningFeeCents: 50_000,
          platformFeeCents: 15_000,
          deductibleExpensesCents: 80_000,
          nonDeductibleExpensesCents: 20_000,
          nightsCount: 12,
          staysOver90d: 0,
        },
        {
          yearMonth: "2027-02",
          grossRentCents: 600_000,
          cleaningFeeCents: 60_000,
          platformFeeCents: 19_800,
          deductibleExpensesCents: 90_000,
          nonDeductibleExpensesCents: 0,
          nightsCount: 15,
          staysOver90d: 0,
        },
      ],
    });
  });
});

describe("IB-018 — Mídia HLS /api/media/hls/:path com R2 fake e suporte a Range", () => {
  it("exige auth+LITE, bloqueia traversal 400, retorna 404 ausente, 200 m3u8 e 206 Range ts", async () => {
    const playlistBytes = new TextEncoder().encode(
      "#EXTM3U\n#EXT-X-VERSION:3\nsegment000.ts\n"
    );
    const segmentBytes = new TextEncoder().encode("0123456789ABCDEFGHIJ"); // 20 bytes

    const { env, sqlite } = setup({
      MEDIA_BUCKET: createFakeR2Bucket({
        "guides/tour/index.m3u8": playlistBytes,
        "guides/tour/segment000.ts": segmentBytes,
      }),
    });

    const now = Date.now();
    sqlite
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)"
      )
      .run("u-lite", "Maria", "maria@exemplo.com", now, now);
    sqlite
      .prepare(
        "INSERT INTO entitlements (user_id, tier, lite_lifetime, has_bump_kit, pro_expires_at, updated_at) VALUES ('u-lite', 'LITE', 1, 0, NULL, ?)"
      )
      .run(now);

    const app = createApp();
    const { setCookie } = await createSessionForUser(env, "u-lite");
    const cookie = setCookie.split(";")[0]!;

    // 401 sem cookie
    const unauth = await app.request(
      "/api/media/hls/guides/tour/index.m3u8",
      {},
      env
    );
    expect(unauth.status).toBe(401);

    // 400 traversal e caminhos inválidos
    for (const badPath of [
      "/api/media/hls/guides/tour/../../secret.m3u8",
      "/api/media/hls/guides/%2e%2e/secret.m3u8",
      "/api/media/hls/guides//tour/index.m3u8",
      "/api/media/hls/private/video.mp4",
      "/api/media/hls/guides/tour/notes.txt",
      "/api/media/hls/guides/Tour/index.m3u8",
    ]) {
      const res = await app.request(badPath, { headers: { cookie } }, env);
      expect(res.status).toBe(400);
    }

    // 404 inexistente
    const notFound = await app.request(
      "/api/media/hls/guides/tour/missing.m3u8",
      { headers: { cookie } },
      env
    );
    expect(notFound.status).toBe(404);

    // 200 m3u8 completo
    const m3u8Res = await app.request(
      "/api/media/hls/guides/tour/index.m3u8",
      { headers: { cookie } },
      env
    );
    expect(m3u8Res.status).toBe(200);
    expect(m3u8Res.headers.get("content-type")).toBe(
      "application/vnd.apple.mpegurl"
    );
    expect(m3u8Res.headers.get("cache-control")).toBe(
      "private, max-age=3600"
    );
    expect(m3u8Res.headers.get("accept-ranges")).toBe("bytes");
    expect(await m3u8Res.text()).toContain("#EXTM3U");

    // 206 Range parcial em .ts
    const rangeRes = await app.request(
      "/api/media/hls/guides/tour/segment000.ts",
      {
        headers: {
          cookie,
          range: "bytes=0-9",
        },
      },
      env
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get("content-type")).toBe("video/mp2t");
    expect(rangeRes.headers.get("content-range")).toBe("bytes 0-9/20");
    expect(rangeRes.headers.get("content-length")).toBe("10");
    expect(rangeRes.headers.get("accept-ranges")).toBe("bytes");
    expect(await rangeRes.text()).toBe("0123456789");

    // 416 Range fora do tamanho
    const badRange = await app.request(
      "/api/media/hls/guides/tour/segment000.ts",
      {
        headers: {
          cookie,
          range: "bytes=100-120",
        },
      },
      env
    );
    expect(badRange.status).toBe(416);
    expect(badRange.headers.get("content-range")).toBe("bytes */20");

    // Range com fim além do objeto é truncado (206) e suffix-range devolve o final
    const clampRes = await app.request(
      "/api/media/hls/guides/tour/segment000.ts",
      { headers: { cookie, range: "bytes=15-999" } },
      env
    );
    expect(clampRes.status).toBe(206);
    expect(clampRes.headers.get("content-range")).toBe("bytes 15-19/20");
    const suffixRes = await app.request(
      "/api/media/hls/guides/tour/segment000.ts",
      { headers: { cookie, range: "bytes=-4" } },
      env
    );
    expect(suffixRes.status).toBe(206);
    expect(suffixRes.headers.get("content-range")).toBe("bytes 16-19/20");
    expect(suffixRes.headers.get("content-length")).toBe("4");

    // Encoded traversal também é bloqueado
    const encoded = await app.request(
      "/api/media/hls/guides/%2e%2e/secret.ts",
      { headers: { cookie } },
      env
    );
    expect(encoded.status).toBe(400);
  });
});

describe("IB-020 — Billing, Auto-Renew e Checkout Bump R$ 47", () => {
  it("retorna contrato exato de /api/billing, desliga auto-renew sem revogar PRO e vende Bump in-app com idempotência/409", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env, sqlite } = setup();
    const app = createApp();

    // 1. Front CARD (sem bump) -> cria usuário + cartão salvo + LITE
    const frontRes = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          includeBump: false,
          paymentMethod: "CARD",
          cardSingleUseToken: "ctok_billing_1",
          installments: 1,
          customer: {
            name: "Lucas Billing",
            email: "lucas@exemplo.com",
            taxId: "52998224725",
          },
        }),
      },
      env
    );
    expect(frontRes.status).toBe(200);
    const cookie = extractCookies(frontRes);

    // Vincula provedor Google na tabela `account` (e um `credential` que deve ser filtrado)
    const userRow = sqlite
      .prepare("SELECT id FROM user WHERE email = 'lucas@exemplo.com'")
      .get() as { id: string };
    const now = Date.now();
    sqlite
      .prepare(
        "INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run("acc-google", "goog-123", "google", userRow.id, now, now);
    sqlite
      .prepare(
        "INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run("acc-cred", "cred-123", "credential", userRow.id, now, now);

    // 2. Compra Bump in-app via SAVED_CARD (com Idempotency-Key)
    const bumpRes = await app.request(
      "/api/checkout/bump",
      {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/json",
          "idempotency-key": "idem-bump-1",
        },
        body: JSON.stringify({ paymentMethod: "SAVED_CARD" }),
      },
      env
    );
    expect(bumpRes.status).toBe(200);
    const bumpData = (await bumpRes.json()) as {
      orderId: string;
      status: string;
    };
    expect(bumpData.status).toBe("PAID");

    // Replay idempotente com a mesma chave -> 200 duplicate
    const bumpReplay = await app.request(
      "/api/checkout/bump",
      {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/json",
          "idempotency-key": "idem-bump-1",
        },
        body: JSON.stringify({ paymentMethod: "SAVED_CARD" }),
      },
      env
    );
    expect(bumpReplay.status).toBe(200);
    expect(await bumpReplay.json()).toMatchObject({
      orderId: bumpData.orderId,
      duplicate: true,
    });

    // Nova compra com chave diferente -> 409 já possui o kit
    const bumpConflict = await app.request(
      "/api/checkout/bump",
      {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/json",
          "idempotency-key": "idem-bump-2",
        },
        body: JSON.stringify({ paymentMethod: "PIX" }),
      },
      env
    );
    expect(bumpConflict.status).toBe(409);
    expect(await bumpConflict.json()).toMatchObject({
      code: "BUMP_ALREADY_OWNED",
    });

    // 3. Upgrade OTO Annual via SAVED_CARD -> cria subscription com autoRenew = true
    const otoRes = await app.request(
      "/api/checkout/oto",
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          plan: "PRO_ANNUAL_297",
          paymentMethod: "SAVED_CARD",
          installments: 10,
        }),
      },
      env
    );
    expect(otoRes.status).toBe(200);

    // 4. GET /api/billing
    const billingRes = await app.request(
      "/api/billing",
      { headers: { cookie } },
      env
    );
    expect(billingRes.status).toBe(200);
    const billing = (await billingRes.json()) as {
      entitlement: {
        tier: string;
        isProActive: boolean;
        proExpiresAt: number | null;
        hasBumpKit: boolean;
      };
      savedCard: { brand: string | null; last4: string | null } | null;
      subscription: {
        id: string;
        plan: string;
        provider: string;
        billingMethod: string;
        autoRenew: boolean;
        status: string;
        currentPeriodEnd: number | null;
      } | null;
      orders: Array<{
        id: string;
        product: string;
        amountCents: number;
        status: string;
        paidAt: number | null;
        refundStatus: string | null;
      }>;
      linkedProviders: string[];
    };

    expect(billing.entitlement).toMatchObject({
      tier: "PRO",
      isProActive: true,
      hasBumpKit: true,
    });
    expect(billing.savedCard).not.toBeNull();
    expect(billing.subscription).toMatchObject({
      plan: "PRO_ANNUAL_297",
      provider: "ABACATEPAY",
      billingMethod: "CARD_TOKEN_CRON",
      autoRenew: true,
      status: "ACTIVE",
    });
    expect(billing.linkedProviders).toEqual(["google"]);
    expect(billing.orders.map((o) => o.product).sort()).toEqual([
      "BUMP",
      "FRONT",
      "PRO_ANNUAL_297",
    ]);

    // 5. POST /api/billing/auto-renew { enabled: true } -> 400
    const badAutoRenew = await app.request(
      "/api/billing/auto-renew",
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      },
      env
    );
    expect(badAutoRenew.status).toBe(400);

    // 6. POST /api/billing/auto-renew { enabled: false } -> desliga sem revogar PRO
    const stopRes = await app.request(
      "/api/billing/auto-renew",
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
      env
    );
    expect(stopRes.status).toBe(200);
    const stopData = (await stopRes.json()) as {
      subscription: { autoRenew: boolean; currentPeriodEnd: number | null };
    };
    expect(stopData.subscription.autoRenew).toBe(false);
    expect(stopData.subscription.currentPeriodEnd).toBe(
      billing.subscription!.currentPeriodEnd
    );

    // /api/me continua PRO ativo
    const meRes = await app.request("/api/me", { headers: { cookie } }, env);
    expect((await meRes.json()) as { entitlement: { tier: string; isProActive: boolean } }).toMatchObject({
      entitlement: { tier: "PRO", isProActive: true },
    });
  });

  it("permite compra do Bump via PIX retornando brCode/brCodeBase64", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { env, sqlite } = setup();
    const now = Date.now();
    sqlite
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('u-pix', 'Bia Pix', 'bia@exemplo.com', 1, ?, ?)"
      )
      .run(now, now);
    sqlite
      .prepare(
        "INSERT INTO entitlements (user_id, tier, lite_lifetime, has_bump_kit, pro_expires_at, updated_at) VALUES ('u-pix', 'LITE', 1, 0, NULL, ?)"
      )
      .run(now);

    const app = createApp();
    const { setCookie } = await createSessionForUser(env, "u-pix");
    const cookie = setCookie.split(";")[0]!;

    const res = await app.request(
      "/api/checkout/bump",
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ paymentMethod: "PIX" }),
      },
      env
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      orderId: string;
      brCode: string;
      brCodeBase64: string;
      expiresAt: string;
      trackingEventId: string;
    };
    expect(data.orderId).toBeTruthy();
    expect(data.brCode).toBeTruthy();
    expect(data.brCodeBase64).toContain("data:image/");
    expect(data.expiresAt).toBeTruthy();
    expect(data.trackingEventId).toBeTruthy();
  });
});

describe("Ajustes do Orquestrador — Recompra PRO, Estorno recalculado e Rate Limiting", () => {
  it("estende pro_expires_at = max(atual, paidAt) + ciclo na recompra, mantém idempotência e recalcula no estorno", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const t0 = Date.UTC(2027, 0, 15, 12, 0, 0); // 2027-01-15
    const t1 = Date.UTC(2027, 0, 18, 12, 0, 0); // 2027-01-18 (dentro da janela de 7d)
    let clock = t0;

    const { env, db } = setup();
    const app = createApp({
      checkoutDeps: { now: () => clock },
      refundDeps: { now: () => clock },
    });

    // 1. Front + Bump em t0
    const frontRes = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          includeBump: true,
          paymentMethod: "CARD",
          cardSingleUseToken: "ctok_rep_1",
          installments: 1,
          customer: {
            name: "Renata Pro",
            email: "renata@exemplo.com",
            taxId: "52998224725",
          },
        }),
      },
      env
    );
    expect(frontRes.status).toBe(200);
    const frontData = (await frontRes.json()) as { orderId: string };
    const cookie = extractCookies(frontRes);

    // 2. Primeiro PRO Anual (12 meses) em t0 -> expira em 2028-01-15
    const pro1Res = await app.request(
      "/api/checkout/oto",
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          plan: "PRO_ANNUAL_297",
          paymentMethod: "SAVED_CARD",
          installments: 1,
        }),
      },
      env
    );
    expect(pro1Res.status).toBe(200);
    const pro1 = (await pro1Res.json()) as {
      orderId: string;
      proExpiresAt: number;
    };
    const expectedAfterPro1 = addCalendarMonths(t0, 12);
    expect(pro1.proExpiresAt).toBe(expectedAfterPro1);

    // Reprocessar o mesmo pedido não estende 2x (idempotência)
    const idempotentProv = await provisionAfterPaidOrder(db, env, pro1.orderId, {
      now: () => clock,
    });
    expect(idempotentProv.proExpiresAt).toBe(expectedAfterPro1);

    // 3. Recompra PRO Semestral (6 meses) em t1 (enquanto PRO 1 ainda ativo)
    //    Novo pro_expires_at = max(2028-01-15, t1) + 6 meses = 2028-07-15!
    clock = t1;
    const pro2Res = await app.request(
      "/api/checkout/oto",
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          plan: "PRO_SEMI_197",
          paymentMethod: "SAVED_CARD",
          installments: 1,
        }),
      },
      env
    );
    expect(pro2Res.status).toBe(200);
    const pro2 = (await pro2Res.json()) as {
      orderId: string;
      proExpiresAt: number;
    };
    const expectedAfterPro2 = addCalendarMonths(expectedAfterPro1, 6);
    expect(pro2.proExpiresAt).toBe(expectedAfterPro2);

    // 4. Estorno do PRO 2 (semestral) -> recalcula para 2028-01-15 (mantém PRO 1!)
    const refundPro2 = await app.request(
      "/api/admin/refunds",
      {
        method: "POST",
        headers: {
          authorization: "Bearer admin_secret_test_789",
          "content-type": "application/json",
        },
        body: JSON.stringify({ orderId: pro2.orderId }),
      },
      env
    );
    expect(refundPro2.status).toBe(200);
    expect(await refundPro2.json()).toMatchObject({
      ok: true,
      entitlement: {
        tier: "PRO",
        liteLifetime: true,
        hasBumpKit: true,
        proExpiresAt: expectedAfterPro1,
      },
    });

    // 5. Estorno do Front+Bump enquanto PRO 1 ainda está pago e não estornado:
    //    Remove liteLifetime e hasBumpKit, mas NÃO revoga PRO 1!
    const refundFront = await app.request(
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
    expect(refundFront.status).toBe(200);
    expect(await refundFront.json()).toMatchObject({
      ok: true,
      entitlement: {
        tier: "PRO",
        liteLifetime: false,
        hasBumpKit: false,
        proExpiresAt: expectedAfterPro1,
      },
    });
  });

  it("retorna 429 RATE_LIMITED em POST /api/checkout/* quando CHECKOUT_RATE_LIMITER excede limite por IP", async () => {
    const counts = new Map<string, number>();
    const fakeLimiter: RateLimitBinding = {
      limit: async ({ key }) => {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return { success: next <= 2 };
      },
    };

    const { env } = setup({ CHECKOUT_RATE_LIMITER: fakeLimiter });
    const app = createApp();

    const makeReq = (ip: string) =>
      app.request(
        "/api/checkout/front",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": ip,
          },
          body: JSON.stringify({}),
        },
        env
      );

    // 2 primeiras passam pelo rate limiter (caem em validação 400)
    expect((await makeReq("203.0.113.10")).status).toBe(400);
    expect((await makeReq("203.0.113.10")).status).toBe(400);
    // 3ª do mesmo IP é bloqueada com 429
    const limited = await makeReq("203.0.113.10");
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ code: "RATE_LIMITED" });

    // Outro IP continua liberado
    expect((await makeReq("203.0.113.11")).status).toBe(400);
  });
});
