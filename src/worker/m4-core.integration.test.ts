/// <reference types="node" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDb,
  emailLogs,
  entitlements,
  orders,
  quizSessions,
  user,
} from "./db";
import type { Env, RateLimitBinding } from "./env";
import { createApp } from "./index";
import type { AbacatePayClient } from "./lib/abacatepay";
import {
  createUnsubscribeToken,
  renderE1AccessEmail,
  renderE2Abandonment1hEmail,
  renderE5UpgradeDay2Email,
  renderE7IpcaAlertEmail,
  renderRefundConfirmationEmail,
  UNSUBSCRIBED_TEMPLATE_KEY,
} from "./lib/email-templates";
import type { FetchLike } from "./lib/millionsend";
import { runLifecycleCron } from "./routes/cron-lifecycle";
import { createNodeD1 } from "./test-utils/node-d1";

const MIGRATIONS = [
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0001_initial.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0002_entitlements_lite_lifetime.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0003_monthly_ledger_unique.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0004_woovi_and_renewals.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0005_funnel_b_google_ec.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "db/migrations/0006_lifecycle_indexes.sql",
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
    MILLIONSEND_API_KEY: "ms_test_key",
    MILLIONSEND_FROM: "ImovelBlindado <noreply@imovelblindado.com.br>",
    META_PIXEL_ID: "1234567890",
    META_CAPI_TOKEN: "EAAG_TEST_TOKEN",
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

describe("M4 Core — IB-021 (Quiz) e IB-023 (Lifecycle Emails + Unsubscribe)", () => {
  const openDbs: Array<{ close: () => void }> = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // IB-021: Quiz 6 etapas, UTMs first-touch, CAPI Lead 1x, validação 400
  // -------------------------------------------------------------------------
  it("IB-021: fluxo 6 etapas grava UTMs/fbp/fbc/gclid (first-touch), calcula preDiagnosis e dispara Lead só 1x", async () => {
    const { env, sqlite, db } = setup();
    openDbs.push(sqlite);

    const capiCalls: Array<{ url: string; body: unknown }> = [];
    const emailCalls: Array<{ url: string; body: { to: string; subject: string; html: string; text?: string } }> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : null;
      if (url.includes("millionsend.com")) {
        emailCalls.push({ url, body: parsedBody });
        return new Response(JSON.stringify({ id: "ms_quiz_result_1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      capiCalls.push({ url, body: parsedBody });
      return new Response(JSON.stringify({ events_received: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const app = createApp({ quizDeps: { fetchImpl: mockFetch } });

    // GET sem cookie -> 404
    const initialGet = await app.request("/api/quiz/session", {}, env);
    expect(initialGet.status).toBe(404);

    // Etapa 1 com UTMs + fbp + fbc + gclid
    const r1 = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step: 1,
          answers: { propertyRange: "4_6" },
          utm: {
            source: "facebook",
            medium: "paid_social",
            campaign: "IB27_R1_CONV_QUIZ_TOF",
            content: "AD01_LIMPEZA_63",
            term: "AS01_BROAD",
          },
          fbp: "fb.1.1700000000.111111",
          fbc: "fb.1.1700000000.IwAR_first",
          gclid: "gclid_first",
          eventSourceUrl: "https://imovelblindado.com.br/quiz",
        }),
      },
      env,
    );
    expect(r1.status).toBe(200);
    const d1 = (await r1.json()) as {
      quizSessionId: string;
      step: number;
      completed: boolean;
      preDiagnosis: unknown;
      leadEventId: string | null;
    };
    expect(d1.step).toBe(1);
    expect(d1.completed).toBe(false);
    expect(d1.preDiagnosis).toBeNull();
    expect(d1.leadEventId).toBeNull();

    const setCookieHeader = r1.headers.get("set-cookie") ?? "";
    expect(setCookieHeader).toContain("ib_quiz=");
    expect(setCookieHeader).toContain("HttpOnly");
    expect(setCookieHeader).toContain("SameSite=Lax");
    const cookieHeader = extractCookies(r1);

    // Etapas 2..5 (tentando sobrescrever UTMs/fbp na etapa 2 -> deve preservar first-touch)
    const stepPayloads = [
      {
        step: 2,
        answers: { annualRevenueRange: "260K_TO_400K" },
        utm: { source: "google", campaign: "SHOULD_NOT_OVERWRITE" },
        fbp: "fb.1.9999.second",
      },
      { step: 3, answers: { rentalProfile: "SHORT_STAY" } },
      { step: 4, answers: { otherIncomeRange: "ABOVE_7350" } },
      { step: 5, answers: { declarationStatus: "NOT_STRUCTURED" } },
    ];

    for (const payload of stepPayloads) {
      const res = await app.request(
        "/api/quiz/session",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: cookieHeader,
          },
          body: JSON.stringify(payload),
        },
        env,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { quizSessionId: string; step: number };
      expect(body.quizSessionId).toBe(d1.quizSessionId);
      expect(body.step).toBe(payload.step);
    }

    // Etapa 6: conclui com e-mail válido -> calcula preDiagnosis + dispara Lead CAPI 1x
    const r6 = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
        },
        body: JSON.stringify({
          step: 6,
          answers: {
            name: "Marina Host",
            email: "Marina@Exemplo.com.br",
            phone: "(11) 99999-8888",
          },
          eventSourceUrl: "https://imovelblindado.com.br/quiz",
        }),
      },
      env,
    );
    expect(r6.status).toBe(200);
    const d6 = (await r6.json()) as {
      quizSessionId: string;
      step: number;
      completed: boolean;
      leadEventId: string | null;
      preDiagnosis: {
        pfTrigger: { status: string; isPfTaxpayerIbsCbs: boolean };
        estimatedIbsCbs: { year2027Annual: number; year2033Annual: number };
        recommendation: { verdict: string; headline: string };
      } | null;
    };

    expect(d6.completed).toBe(true);
    expect(d6.leadEventId).toBe(`lead_${d1.quizSessionId}`); // Doc 06 §1
    expect(d6.preDiagnosis).not.toBeNull();
    expect(d6.preDiagnosis!.pfTrigger.status).toBe("RED");
    expect(d6.preDiagnosis!.pfTrigger.isPfTaxpayerIbsCbs).toBe(true);
    expect(d6.preDiagnosis!.estimatedIbsCbs.year2027Annual).toBeGreaterThan(0);
    expect(d6.preDiagnosis!.estimatedIbsCbs.year2033Annual).toBeGreaterThan(
      d6.preDiagnosis!.estimatedIbsCbs.year2027Annual,
    );

    // Aguarda microtask do waitUntil
    await new Promise((r) => setTimeout(r, 30));
    expect(capiCalls).toHaveLength(1);
    const capiEvent = (
      capiCalls[0]!.body as { data: Array<{ event_name: string; event_id: string }> }
    ).data[0]!;
    expect(capiEvent.event_name).toBe("Lead");
    expect(capiEvent.event_id).toBe(d6.leadEventId);

    // E-mail "Seu resultado completo" enviado 1x via MillionSend
    expect(emailCalls).toHaveLength(1);
    expect(emailCalls[0]!.body.to).toBe("marina@exemplo.com.br");
    expect(emailCalls[0]!.body.subject).toContain("Seu resultado completo");
    expect(emailCalls[0]!.body.html).toContain("Ver o cálculo exato");

    // Reenvio da etapa 6 -> idempotente: mesmo leadEventId e ZERO novo disparo CAPI ou e-mail
    const r6Replay = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
        },
        body: JSON.stringify({
          step: 6,
          answers: { email: "marina@exemplo.com.br" },
        }),
      },
      env,
    );
    expect(r6Replay.status).toBe(200);
    const d6Replay = (await r6Replay.json()) as { leadEventId: string | null };
    expect(d6Replay.leadEventId).toBe(d6.leadEventId);
    await new Promise((r) => setTimeout(r, 30));
    expect(capiCalls).toHaveLength(1);
    expect(emailCalls).toHaveLength(1);

    // Verifica no D1 que UTMs/fbp/fbc/gclid first-touch foram preservados e name/phone NÃO foram persistidos
    const row = (
      await db
        .select()
        .from(quizSessions)
        .where(eq(quizSessions.id, d1.quizSessionId))
        .limit(1)
    )[0]!;
    expect(row.utmSource).toBe("facebook");
    expect(row.utmCampaign).toBe("IB27_R1_CONV_QUIZ_TOF");
    expect(row.fbp).toBe("fb.1.1700000000.111111");
    expect(row.fbc).toBe("fb.1.1700000000.IwAR_first");
    expect(row.gclid).toBe("gclid_first");
    expect(row.email).toBe("marina@exemplo.com.br");
    expect(row.phone).toBeNull();
    const persistedAnswers = JSON.parse(row.answersJson) as {
      answers: Record<string, unknown>;
    };
    expect(persistedAnswers.answers.name).toBeUndefined();
    expect(persistedAnswers.answers.phone).toBeUndefined();
    expect(persistedAnswers.answers.whatsapp).toBeUndefined();

    // GET /api/quiz/session com cookie devolve estado completo
    const getRes = await app.request(
      "/api/quiz/session",
      { headers: { Cookie: cookieHeader } },
      env,
    );
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as {
      quizSessionId: string;
      completed: boolean;
      leadEventId: string;
      answers: { propertyRange: string };
    };
    expect(getBody.quizSessionId).toBe(d1.quizSessionId);
    expect(getBody.completed).toBe(true);
    expect(getBody.leadEventId).toBe(d6.leadEventId);
    expect(getBody.answers.propertyRange).toBe("4_6");
  });

  it("IB-021: etapa 5 com todas as respostas conclui o diagnóstico imediatamente sem e-mail e sem Turnstile", async () => {
    const { env, sqlite } = setup();
    openDbs.push(sqlite);
    const strictEnv = {
      ...env,
      TURNSTILE_SECRET_KEY: "test-turnstile-secret-should-not-block-step-5",
    };

    const capiCalls: unknown[] = [];
    const emailCalls: unknown[] = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes("millionsend.com")) {
        emailCalls.push(init?.body);
      } else {
        capiCalls.push(init?.body);
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };
    const app = createApp({ quizDeps: { fetchImpl: mockFetch } });

    const r5 = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step: 5,
          answers: {
            propertyRange: "4_6",
            annualRevenueRange: "260K_TO_400K",
            rentalProfile: "SHORT_STAY",
            otherIncomeRange: "ABOVE_7350",
            declarationStatus: "NOT_STRUCTURED",
          },
        }),
      },
      strictEnv,
    );
    expect(r5.status).toBe(200);
    const d5 = (await r5.json()) as {
      quizSessionId: string;
      step: number;
      completed: boolean;
      leadEventId: string | null;
      preDiagnosis: {
        pfTrigger: { status: string; isPfTaxpayerIbsCbs: boolean };
        estimatedIbsCbs: { year2027Annual: number; year2033Annual: number };
      } | null;
    };
    expect(d5.step).toBe(5);
    expect(d5.completed).toBe(true);
    expect(d5.leadEventId).toBeNull();
    expect(d5.preDiagnosis).not.toBeNull();
    expect(d5.preDiagnosis!.pfTrigger.status).toBe("RED");
    expect(d5.preDiagnosis!.estimatedIbsCbs.year2027Annual).toBeGreaterThan(0);

    // Nenhum e-mail ou CAPI Lead disparado quando o quiz termina sem coleta de e-mail
    await new Promise((r) => setTimeout(r, 30));
    expect(capiCalls).toHaveLength(0);
    expect(emailCalls).toHaveLength(0);

    // GET /api/quiz/session devolve o diagnóstico salvo mesmo com leadEventId null
    const cookieHeader = extractCookies(r5);
    const getRes = await app.request(
      "/api/quiz/session",
      { headers: { Cookie: cookieHeader } },
      strictEnv,
    );
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as {
      completed: boolean;
      leadEventId: string | null;
      preDiagnosis: { pfTrigger: { status: string } } | null;
    };
    expect(getBody.completed).toBe(true);
    expect(getBody.leadEventId).toBeNull();
    expect(getBody.preDiagnosis?.pfTrigger.status).toBe("RED");
  });

  it("IB-021: etapa 6 exige respostas 1-5 e dois POSTs simultâneos da etapa 6 geram só 1 Lead", async () => {
    const { env, sqlite } = setup();
    openDbs.push(sqlite);

    const capiCalls: unknown[] = [];
    const emailCalls: unknown[] = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes("millionsend.com")) {
        emailCalls.push(init?.body);
        return new Response(JSON.stringify({ id: "ms_dup_1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      capiCalls.push(init?.body);
      return new Response(JSON.stringify({ events_received: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };
    const app = createApp({ quizDeps: { fetchImpl: mockFetch } });

    const pendingWaitUntils: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil(promise: Promise<unknown>) {
        pendingWaitUntils.push(Promise.resolve(promise));
      },
      passThroughOnException() {},
      props: {},
    } as ExecutionContext;

    const post = (body: unknown, cookie?: string) =>
      app.request(
        "/api/quiz/session",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(cookie ? { Cookie: cookie } : {}),
          },
          body: JSON.stringify(body),
        },
        env,
        executionCtx,
      );

    // Etapa 6 direto, sem respostas 1-5 -> 400 e nenhum Lead
    const skip = await post({ step: 6, answers: { email: "pulou@teste.com" } });
    expect(skip.status).toBe(400);

    const r1 = await post({
      step: 1,
      answers: {
        propertyRange: "4_6",
        annualRevenueRange: "260K_TO_400K",
        rentalProfile: "SHORT_STAY",
        otherIncomeRange: "NONE",
        declarationStatus: "CARNE_LEAO_MONTHLY",
      },
    });
    expect(r1.status).toBe(200);
    const cookie = extractCookies(r1);

    const [a, b] = await Promise.all([
      post({ step: 6, answers: { email: "duplo@teste.com" } }, cookie),
      post({ step: 6, answers: { email: "duplo@teste.com" } }, cookie),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const da = (await a.json()) as { leadEventId: string };
    const dbb = (await b.json()) as { leadEventId: string };
    expect(da.leadEventId).toBe(dbb.leadEventId);
    // Drena determinísticamente todas as tarefas agendadas em executionCtx.waitUntil
    while (pendingWaitUntils.length > 0) {
      const batch = pendingWaitUntils.splice(0, pendingWaitUntils.length);
      await Promise.allSettled(batch);
    }
    expect(capiCalls).toHaveLength(1);
    expect(emailCalls).toHaveLength(1);
  });

  it("IB-021: captura só com e-mail (sem nome/whatsapp) retorna resultado completo e envia e-mail 1x via email_logs", async () => {
    const { env, sqlite, db } = setup();
    openDbs.push(sqlite);

    const emailCalls: Array<{ to: string; subject: string; html: string; text?: string }> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes("millionsend.com")) {
        emailCalls.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "ms_only_email_1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ events_received: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };
    const app = createApp({ quizDeps: { fetchImpl: mockFetch } });

    const r1 = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step: 5,
          answers: {
            propertyRange: "4_6",
            annualRevenueRange: "260K_TO_400K",
            rentalProfile: "SHORT_STAY",
            otherIncomeRange: "ABOVE_7350",
            declarationStatus: "NOT_STRUCTURED",
          },
        }),
      },
      env,
    );
    expect(r1.status).toBe(200);
    const cookie = extractCookies(r1);

    // Captura SOMENTE com e-mail na raiz (sem name/whatsapp)
    const r6 = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
        },
        body: JSON.stringify({
          step: 6,
          email: "soemail@exemplo.com.br",
        }),
      },
      env,
    );
    expect(r6.status).toBe(200);
    const d6 = (await r6.json()) as {
      quizSessionId: string;
      completed: boolean;
      preDiagnosis: {
        pfVsHolding: {
          year2027: { pfTotalAnnual: number; holdingTotalAnnual: number };
          year2033: { pfTotalAnnual: number; holdingTotalAnnual: number };
          yearlyProjection: Array<{ year: number }>;
          bestOptionSavings2027Annual: number;
          bestOptionSavings2027To2033: number;
        };
      };
    };
    expect(d6.completed).toBe(true);
    expect(d6.preDiagnosis.pfVsHolding.yearlyProjection).toHaveLength(7);
    expect(d6.preDiagnosis.pfVsHolding.year2027.pfTotalAnnual).toBeGreaterThan(0);
    expect(d6.preDiagnosis.pfVsHolding.year2033.holdingTotalAnnual).toBeGreaterThan(0);

    await new Promise((r) => setTimeout(r, 30));
    expect(emailCalls).toHaveLength(1);
    expect(emailCalls[0]!.to).toBe("soemail@exemplo.com.br");
    expect(emailCalls[0]!.subject).toContain("Seu resultado completo");
    expect(emailCalls[0]!.html).toContain("Gatilho Art. 251");
    expect(emailCalls[0]!.html).toContain("2033");
    expect(emailCalls[0]!.html).toContain("Ver o cálculo exato");
    expect(emailCalls[0]!.html).toMatch(/R\$ [\d.]+,\d{2}/);

    // Claim gravado em email_logs
    const logs = await db
      .select()
      .from(emailLogs)
      .where(eq(emailLogs.recipientKey, "email:soemail@exemplo.com.br"));
    expect(logs).toHaveLength(1);
    expect(logs[0]!.templateKey).toBe("QUIZ_RESULT_FULL");

    // Repetição na mesma sessão não reenvia
    const r6Again = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
        },
        body: JSON.stringify({
          step: 6,
          email: "soemail@exemplo.com.br",
        }),
      },
      env,
    );
    expect(r6Again.status).toBe(200);
    await new Promise((r) => setTimeout(r, 30));
    expect(emailCalls).toHaveLength(1);

    // Verifica ausência de phone/name no D1
    const row = (
      await db
        .select()
        .from(quizSessions)
        .where(eq(quizSessions.id, d6.quizSessionId))
        .limit(1)
    )[0]!;
    expect(row.email).toBe("soemail@exemplo.com.br");
    expect(row.phone).toBeNull();
  });

  it("IB-021: retorna 400 para payloads inválidos e 429 quando rate limiter bloqueia", async () => {
    const denyLimiter: RateLimitBinding = {
      limit: async () => ({ success: false }),
    };
    const { env, sqlite } = setup();
    openDbs.push(sqlite);

    const app = createApp();

    // step fora de 1..6
    const badStep = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: 7, answers: {} }),
      },
      env,
    );
    expect(badStep.status).toBe(400);

    // enum inválido e chave desconhecida
    const badEnum = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step: 1,
          answers: { propertyRange: "99_IMOVEIS", extraField: "x" },
        }),
      },
      env,
    );
    expect(badEnum.status).toBe(400);

    // step 6 sem e-mail válido
    const missingEmail = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step: 6,
          answers: { email: "invalido-sem-arroba" },
        }),
      },
      env,
    );
    expect(missingEmail.status).toBe(400);

    // Rate limit 429
    const limited = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step: 1, answers: { propertyRange: "1_2" } }),
      },
      { ...env, QUIZ_RATE_LIMITER: denyLimiter },
    );
    expect(limited.status).toBe(429);
  });

  it("IB-021 + checkout: POST /api/checkout/front lê cookie ib_quiz quando quizSessionId não vem no body", async () => {
    const { env, sqlite, db } = setup({ ENVIRONMENT: "dev" });
    openDbs.push(sqlite);

    let pixSeq = 0;
    const fakeAbacatePay = {
      createPixCharge: async () => ({
        id: `pix_chg_${++pixSeq}`,
        status: "PENDING",
        brCode: "000201...",
        brCodeBase64: "data:image/png;base64,abc",
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      }),
    } as unknown as AbacatePayClient;

    const app = createApp({
      checkoutDeps: { createAbacatePay: () => fakeAbacatePay },
    });

    const quizRes = await app.request(
      "/api/quiz/session",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          step: 1,
          answers: { propertyRange: "3" },
          utm: { source: "instagram", campaign: "CAMP_COOKIE" },
        }),
      },
      env,
    );
    expect(quizRes.status).toBe(200);
    const { quizSessionId } = (await quizRes.json()) as {
      quizSessionId: string;
    };
    const cookieHeader = extractCookies(quizRes);

    // Checkout Front SEM quizSessionId no body, apenas cookie ib_quiz
    const checkoutRes = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
        },
        body: JSON.stringify({
          includeBump: false,
          paymentMethod: "PIX",
          customer: {
            name: "Cliente Cookie",
            email: "cliente.cookie@teste.com",
            taxId: "52998224725",
          },
        }),
      },
      env,
    );
    expect(checkoutRes.status).toBe(200);
    const checkoutData = (await checkoutRes.json()) as { orderId: string };

    const orderRow = (
      await db
        .select()
        .from(orders)
        .where(eq(orders.id, checkoutData.orderId))
        .limit(1)
    )[0]!;
    expect(orderRow.quizSessionId).toBe(quizSessionId);
    expect(orderRow.utmSource).toBe("instagram");
    expect(orderRow.utmCampaign).toBe("CAMP_COOKIE");

    // Navegador compartilhado: quiz concluído por OUTRO e-mail não é vinculado
    // via cookie a um comprador diferente.
    await db
      .update(quizSessions)
      .set({ email: "outra.pessoa@teste.com" })
      .where(eq(quizSessions.id, quizSessionId));
    const otherBuyer = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookieHeader },
        body: JSON.stringify({
          includeBump: false,
          paymentMethod: "PIX",
          customer: {
            name: "Outro Comprador",
            email: "comprador.diferente@teste.com",
            taxId: "52998224725",
          },
        }),
      },
      env,
    );
    expect(otherBuyer.status).toBe(200);
    const otherData = (await otherBuyer.json()) as { orderId: string };
    const otherOrder = (
      await db.select().from(orders).where(eq(orders.id, otherData.orderId)).limit(1)
    )[0]!;
    expect(otherOrder.quizSessionId).toBeNull();
  });

  // -------------------------------------------------------------------------
  // IB-023: Templates (escape HTML), Cron Lifecycle (sem duplicação), Opt-out
  // -------------------------------------------------------------------------
  it("IB-023: templates escapam HTML malicioso e incluem tabela 600px, versão text e disclaimer CRC/OAB", () => {
    const xssName = '<script>alert("xss")</script> & "Host"';
    const e1 = renderE1AccessEmail({
      magicLinkUrl: "https://imovelblindado.com.br/api/auth/magic?token=abc&x=1",
      recipientName: xssName,
    });
    const e2 = renderE2Abandonment1hEmail({
      recipientName: xssName,
      checkoutUrl: "https://imovelblindado.com.br/checkout",
      pfThresholdBrl: 261408,
      riskStatus: "RED",
      unsubscribeUrl: "https://imovelblindado.com.br/api/email/unsubscribe?token=t1",
    });
    const e5 = renderE5UpgradeDay2Email({
      recipientName: xssName,
      upgradeUrl: "https://imovelblindado.com.br/app",
      unsubscribeUrl: "https://imovelblindado.com.br/api/email/unsubscribe?token=t2",
    });
    const e7 = renderE7IpcaAlertEmail({
      recipientName: xssName,
      referenceMonth: "2027-02",
      referenceYear: "2027",
      cumulativeFactor: 1.095,
      pfThresholdBrl: 262800,
      pfSurgeThresholdBrl: 315360,
      annualRevenueBrl: 220000,
      pctUsedFormatted: 83.7,
      crossedPct: 75,
      appUrl: "https://imovelblindado.com.br/app",
      unsubscribeUrl: "https://imovelblindado.com.br/api/email/unsubscribe?token=t3",
    });
    const refund = renderRefundConfirmationEmail({
      orderId: 'ord_<img src=x onerror=alert(1)>',
      amountCents: 9700,
    });

    for (const rendered of [e1, e2, e5, e7, refund]) {
      expect(rendered.html).toContain('max-width:600px');
      expect(rendered.html).toContain("CRC");
      expect(rendered.html).toContain("OAB");
      expect(rendered.html).not.toContain("<script>");
      expect(rendered.html).not.toContain("<img src=x");
      expect(rendered.text.length).toBeGreaterThan(30);
    }
    expect(e2.html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(e2.html).toContain("/api/email/unsubscribe?token=t1");
  });

  it("IB-023: runLifecycleCron dispara E2/E3/E5/E6 sem duplicar na 2ª execução e respeita opt-out", async () => {
    const { env, sqlite, db } = setup();
    openDbs.push(sqlite);

    const HOUR = 60 * 60 * 1000;
    const DAY = 24 * HOUR;
    const nowMs = Date.UTC(2027, 1, 15, 14, 0, 0);

    // 1. Lead de quiz completo há 2h (elegível só para E2)
    await db.insert(quizSessions).values({
      id: "quiz-2h",
      email: "lead2h@teste.com",
      answersJson: JSON.stringify({ answers: { name: "Lead 2h" }, currentStep: 6 }),
      computedPreviewJson: JSON.stringify({
        leadEventId: "ev-1",
        preDiagnosis: { pfTrigger: { status: "YELLOW", thresholdRevenueAnnual: 261408 } },
      }),
      createdAt: nowMs - 2 * HOUR,
    });

    // 2. Pedido PENDING há 30h (elegível para E2 e E3)
    await db.insert(orders).values({
      id: "ord-pending-30h",
      funnel: "FUNNEL_A",
      orderKind: "FRONT_LITE",
      provider: "ABACATEPAY",
      paymentMethod: "PIX",
      installments: 1,
      amountCents: 9700,
      status: "PENDING",
      refundStatus: "NONE",
      trackingEventId: "tr-1",
      idempotencyKey: "idem-1",
      customerName: "Pendente 30h",
      customerEmail: "pending30h@teste.com",
      createdAt: nowMs - 30 * HOUR,
    });

    // 3. Lead com quiz completo há 26h que JÁ pagou -> NÃO deve receber E2/E3
    await db.insert(quizSessions).values({
      id: "quiz-paid",
      email: "japagou@teste.com",
      answersJson: JSON.stringify({ answers: { name: "Já Pagou" }, currentStep: 6 }),
      computedPreviewJson: JSON.stringify({ leadEventId: "ev-paid", preDiagnosis: {} }),
      createdAt: nowMs - 26 * HOUR,
    });
    await db.insert(orders).values({
      id: "ord-paid",
      funnel: "FUNNEL_A",
      orderKind: "FRONT_LITE",
      provider: "ABACATEPAY",
      paymentMethod: "CARD",
      installments: 1,
      amountCents: 9700,
      status: "PAID",
      refundStatus: "NONE",
      trackingEventId: "tr-paid",
      idempotencyKey: "idem-paid",
      customerEmail: "japagou@teste.com",
      createdAt: nowMs - 25 * HOUR,
      paidAt: nowMs - 25 * HOUR,
    });

    // 4. Lead descadastrado (opt-out via rota /api/email/unsubscribe) -> NÃO deve receber nada
    await db.insert(quizSessions).values({
      id: "quiz-unsub",
      email: "optout@teste.com",
      answersJson: JSON.stringify({ answers: { name: "Opt Out" }, currentStep: 6 }),
      computedPreviewJson: JSON.stringify({ leadEventId: "ev-unsub", preDiagnosis: {} }),
      createdAt: nowMs - 30 * HOUR,
    });

    const app = createApp();
    const badUnsub = await app.request(
      "/api/email/unsubscribe?token=invalido.token",
      {},
      env,
    );
    expect(badUnsub.status).toBe(400);

    const validToken = await createUnsubscribeToken(env, "optout@teste.com");
    // GET só confirma (scanners de link não descadastram)
    const unsubGet = await app.request(
      `/api/email/unsubscribe?token=${encodeURIComponent(validToken)}`,
      {},
      env,
    );
    expect(unsubGet.status).toBe(200);
    expect(await unsubGet.text()).toContain('method="post"');
    expect(
      await db
        .select()
        .from(emailLogs)
        .where(eq(emailLogs.templateKey, UNSUBSCRIBED_TEMPLATE_KEY)),
    ).toHaveLength(0);

    const unsubRes = await app.request(
      `/api/email/unsubscribe?token=${encodeURIComponent(validToken)}`,
      { method: "POST" },
      env,
    );
    expect(unsubRes.status).toBe(200);
    expect(await unsubRes.text()).toContain("Descadastro confirmado");

    const unsubLog = (
      await db
        .select()
        .from(emailLogs)
        .where(eq(emailLogs.templateKey, UNSUBSCRIBED_TEMPLATE_KEY))
    );
    expect(unsubLog).toHaveLength(1);
    expect(unsubLog[0]!.recipientKey).toBe("email:optout@teste.com");

    // 5. Usuário LITE criado há 3 dias (elegível para E5)
    await db.insert(user).values({
      id: "usr-lite-d3",
      name: "Lite D3",
      email: "lited3@teste.com",
      emailVerified: true,
      createdAt: new Date(nowMs - 3 * DAY),
      updatedAt: new Date(nowMs - 3 * DAY),
    });
    await db.insert(entitlements).values({
      userId: "usr-lite-d3",
      tier: "LITE",
      liteLifetime: 1,
      hasBumpKit: 0,
      proExpiresAt: null,
      updatedAt: nowMs - 3 * DAY,
    });

    // 6. Usuário LITE criado há 7 dias (elegível para E5 e E6)
    await db.insert(user).values({
      id: "usr-lite-d7",
      name: "Lite D7",
      email: "lited7@teste.com",
      emailVerified: true,
      createdAt: new Date(nowMs - 7 * DAY),
      updatedAt: new Date(nowMs - 7 * DAY),
    });
    await db.insert(entitlements).values({
      userId: "usr-lite-d7",
      tier: "LITE",
      liteLifetime: 1,
      hasBumpKit: 0,
      proExpiresAt: null,
      updatedAt: nowMs - 7 * DAY,
    });

    // 7. Usuário PRO ativo criado há 7 dias -> NÃO deve receber E5/E6
    await db.insert(user).values({
      id: "usr-pro-d7",
      name: "Pro D7",
      email: "prod7@teste.com",
      emailVerified: true,
      createdAt: new Date(nowMs - 7 * DAY),
      updatedAt: new Date(nowMs - 7 * DAY),
    });
    await db.insert(entitlements).values({
      userId: "usr-pro-d7",
      tier: "PRO",
      liteLifetime: 1,
      hasBumpKit: 1,
      proExpiresAt: nowMs + 300 * DAY,
      updatedAt: nowMs - 7 * DAY,
    });

    const sentEmails: Array<{ to: string; subject: string }> = [];
    const mockFetch: FetchLike = async (_url, init) => {
      const payload = JSON.parse(String(init?.body)) as {
        to: string;
        subject: string;
      };
      sentEmails.push({ to: payload.to, subject: payload.subject });
      return new Response(
        JSON.stringify({ id: `ms_${sentEmails.length}` }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    // 1ª execução
    const run1 = await runLifecycleCron(env, nowMs, { fetchImpl: mockFetch });
    // Janelas disjuntas: ninguém recebe E2+E3 ou E5+E6 na mesma execução
    expect(run1.sent.E2).toBe(1); // lead2h
    expect(run1.sent.E3).toBe(1); // pending30h (já fora da janela do E2)
    expect(run1.sent.E5).toBe(1); // lited3
    expect(run1.sent.E6).toBe(1); // lited7 (já fora da janela do E5)
    // Opt-out é filtrado diretamente no SQL via NOT EXISTS (email_logs ...)
    expect(run1.skippedUnsubscribed).toBe(0);
    expect(run1.failed).toBe(0);
    expect(run1.budgetExhausted).toBe(false);
    expect(sentEmails.map((e) => e.to)).not.toContain("optout@teste.com");
    expect(sentEmails.map((e) => e.to)).not.toContain("japagou@teste.com");
    expect(sentEmails.map((e) => e.to)).not.toContain("prod7@teste.com");

    const totalAfterRun1 = sentEmails.length;

    // 2ª execução idêntica -> ZERO envios duplicados (filtrados no SQL via NOT EXISTS)
    const run2 = await runLifecycleCron(env, nowMs, { fetchImpl: mockFetch });
    expect(run2.sent).toEqual({ E2: 0, E3: 0, E4: 0, E5: 0, E6: 0 });
    expect(run2.skippedDuplicate).toBe(0);
    expect(run2.skippedUnsubscribed).toBe(0);
    expect(run2.budgetExhausted).toBe(false);
    expect(sentEmails.length).toBe(totalAfterRun1);
  });
});
