/// <reference types="node" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDb,
  emailLogs,
  entitlements,
  orders,
  quizSessions,
  user,
} from "./db";
import type { Env } from "./env";
import {
  emailRecipientKey,
  UNSUBSCRIBED_TEMPLATE_KEY,
} from "./lib/email-templates";
import type { FetchLike } from "./lib/millionsend";
import {
  LIFECYCLE_BATCH_SIZE,
  LIFECYCLE_MAX_OPERATIONS,
  runLifecycleCron,
  TEMPLATE_E2_ABANDON_1H,
} from "./routes/cron-lifecycle";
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
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function createCountingD1(base: D1Database) {
  let d1Calls = 0;

  const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(stmt, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...values: unknown[]) => wrapStmt(target.bind(...values));
        }
        if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            d1Calls += 1;
            return (target[prop] as (...a: unknown[]) => unknown)(...args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    return proxy;
  };

  const d1 = new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (query: string) => wrapStmt(target.prepare(query));
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  return {
    d1,
    getCalls: () => d1Calls,
    reset: () => {
      d1Calls = 0;
    },
  };
}

function setup(overrides: Partial<Env> = {}) {
  const { d1: rawD1, sqlite } = createNodeD1(MIGRATIONS);
  const counting = createCountingD1(rawD1);
  const env: Env = {
    DB: counting.d1,
    MEDIA_BUCKET: {} as R2Bucket,
    ASSETS: {
      fetch: async () => new Response("Not Found", { status: 404 }),
    } as unknown as Fetcher,
    ENVIRONMENT: "test",
    BETTER_AUTH_SECRET: "test-secret-0123456789-abcdefghijklmnopqrstuvwxyz",
    BETTER_AUTH_URL: "http://localhost:8787",
    ENCRYPTION_KEY: TEST_AES_KEY_B64,
    MILLIONSEND_API_KEY: "ms_test_lifecycle",
    MILLIONSEND_FROM: "ImovelBlindado <noreply@imovelblindado.com.br>",
    ...overrides,
  };
  return { env, sqlite, db: createDb(rawD1), counting };
}

describe("cron-lifecycle — lotes SQL, orçamento de operações e regras de elegibilidade", () => {
  const openDbs: Array<{ close: () => void }> = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
    vi.restoreAllMocks();
  });

  it("respeita o orçamento de ~800 operações com 500 pedidos PENDING e completa todos em execuções sucessivas sem duplicar", async () => {
    const { env, sqlite, counting } = setup();
    openDbs.push(sqlite);

    const nowMs = Date.UTC(2027, 2, 10, 14, 0, 0);
    const TOTAL_PENDING = 500;
    const TOTAL_PAID_NOISE = 50;

    // Insere 500 pedidos PENDING elegíveis para E2 (+2h..+6h) + 50 pedidos PAID (ruído que não pode ser enviado)
    const insertOrder = sqlite.prepare(`
      INSERT INTO orders (
        id, funnel, order_kind, provider, payment_method, installments,
        amount_cents, status, refund_status, tracking_event_id, idempotency_key,
        customer_name, customer_email, created_at, paid_at
      ) VALUES (?, 'FUNNEL_A', 'FRONT_LITE', 'ABACATEPAY', 'PIX', 1, 9700, ?, 'NONE', ?, ?, ?, ?, ?, ?)
    `);

    sqlite.exec("BEGIN");
    for (let i = 0; i < TOTAL_PENDING; i++) {
      const createdAt = nowMs - 2 * HOUR_MS - i * 1000;
      insertOrder.run(
        `ord-pending-${i}`,
        "PENDING",
        `tr-p-${i}`,
        `idem-p-${i}`,
        `Lead ${i}`,
        `pending${i}@exemplo.com`,
        createdAt,
        null,
      );
    }
    for (let i = 0; i < TOTAL_PAID_NOISE; i++) {
      const createdAt = nowMs - 3 * HOUR_MS - i * 1000;
      insertOrder.run(
        `ord-paid-${i}`,
        "PAID",
        `tr-paid-${i}`,
        `idem-paid-${i}`,
        `Comprador ${i}`,
        `paid${i}@exemplo.com`,
        createdAt,
        createdAt,
      );
    }
    sqlite.exec("COMMIT");

    const sentRecipients: string[] = [];
    let fetchCallsThisRun = 0;
    const mockFetch: FetchLike = async (_url, init) => {
      fetchCallsThisRun += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as { to: string };
      sentRecipients.push(body.to);
      return new Response(
        JSON.stringify({ id: `ms_${sentRecipients.length}` }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const runs: Array<Awaited<ReturnType<typeof runLifecycleCron>>> = [];
    for (let attempt = 0; attempt < 10; attempt++) {
      counting.reset();
      fetchCallsThisRun = 0;

      const res = await runLifecycleCron(env, nowMs, {
        fetchImpl: mockFetch,
        batchSize: LIFECYCLE_BATCH_SIZE,
        maxOperations: LIFECYCLE_MAX_OPERATIONS,
      });
      runs.push(res);

      // Garante que o orçamento foi estritamente respeitado tanto no contador interno quanto nas chamadas reais
      const realTotalOps = counting.getCalls() + fetchCallsThisRun;
      expect(res.operationsUsed).toBeLessThanOrEqual(LIFECYCLE_MAX_OPERATIONS);
      expect(realTotalOps).toBeLessThanOrEqual(LIFECYCLE_MAX_OPERATIONS);
      expect(res.failed).toBe(0);

      if (!res.budgetExhausted) break;
    }

    // 500 envios * 3 ops = 1500 ops > 800, logo precisa de mais de 1 execução (tipicamente 2)
    expect(runs.length).toBeGreaterThanOrEqual(2);
    expect(runs[0]!.budgetExhausted).toBe(true);
    expect(runs[0]!.sent.E2).toBeGreaterThan(0);
    expect(runs[0]!.sent.E2).toBeLessThan(TOTAL_PENDING);
    expect(runs[runs.length - 1]!.budgetExhausted).toBe(false);

    // Todos os 500 PENDING foram enviados exatamente 1x, e nenhum PAID recebeu e-mail
    expect(sentRecipients).toHaveLength(TOTAL_PENDING);
    expect(new Set(sentRecipients).size).toBe(TOTAL_PENDING);
    expect(sentRecipients.some((e) => e.startsWith("paid"))).toBe(false);

    // Execução subsequente após drenar a fila não envia nada e usa pouquíssimas operações
    counting.reset();
    fetchCallsThisRun = 0;
    const drainRun = await runLifecycleCron(env, nowMs, { fetchImpl: mockFetch });
    expect(drainRun.sent).toEqual({ E2: 0, E3: 0, E4: 0, E5: 0, E6: 0 });
    expect(drainRun.budgetExhausted).toBe(false);
    expect(fetchCallsThisRun).toBe(0);
    expect(counting.getCalls()).toBeLessThanOrEqual(10);
  });

  it("desfaz o claim apenas quando o envio falha (retry na próxima execução sem loop infinito)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { env, sqlite, db } = setup();
    openDbs.push(sqlite);

    const nowMs = Date.UTC(2027, 2, 10, 14, 0, 0);
    await db.insert(orders).values([
      {
        id: "ord-fail-1",
        funnel: "FUNNEL_A",
        orderKind: "FRONT_LITE",
        provider: "ABACATEPAY",
        paymentMethod: "PIX",
        installments: 1,
        amountCents: 9700,
        status: "PENDING",
        refundStatus: "NONE",
        trackingEventId: "tr-f1",
        idempotencyKey: "idem-f1",
        customerName: "Falha 1",
        customerEmail: "falha1@exemplo.com",
        createdAt: nowMs - 3 * HOUR_MS,
      },
      {
        id: "ord-ok-2",
        funnel: "FUNNEL_A",
        orderKind: "FRONT_LITE",
        provider: "ABACATEPAY",
        paymentMethod: "PIX",
        installments: 1,
        amountCents: 9700,
        status: "PENDING",
        refundStatus: "NONE",
        trackingEventId: "tr-ok2",
        idempotencyKey: "idem-ok2",
        customerName: "Ok 2",
        customerEmail: "ok2@exemplo.com",
        createdAt: nowMs - 2 * HOUR_MS,
      },
    ]);

    let failFirstEmail = true;
    const sentTo: string[] = [];
    const mockFetch: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { to: string };
      if (body.to === "falha1@exemplo.com" && failFirstEmail) {
        return new Response("Internal Server Error", { status: 500 });
      }
      sentTo.push(body.to);
      return new Response(JSON.stringify({ id: `ms_${sentTo.length}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    // batchSize=1 testa também que o keyset cursor avança mesmo quando o item do lote falha (sem loop infinito)
    const run1 = await runLifecycleCron(env, nowMs, {
      fetchImpl: mockFetch,
      onlyAbandonment: true,
      batchSize: 1,
    });
    expect(run1.sent.E2).toBe(1);
    expect(run1.failed).toBe(1);
    expect(sentTo).toEqual(["ok2@exemplo.com"]);

    // Claim do item que falhou foi desfeito; o do item enviado permaneceu
    const logsAfterRun1 = await db.select().from(emailLogs);
    expect(logsAfterRun1).toHaveLength(1);
    expect(logsAfterRun1[0]!.recipientKey).toBe(emailRecipientKey("ok2@exemplo.com"));
    expect(logsAfterRun1[0]!.templateKey).toBe(TEMPLATE_E2_ABANDON_1H);

    // 2ª execução reenvia apenas o que falhou
    failFirstEmail = false;
    const run2 = await runLifecycleCron(env, nowMs, {
      fetchImpl: mockFetch,
      onlyAbandonment: true,
      batchSize: 1,
    });
    expect(run2.sent.E2).toBe(1);
    expect(run2.failed).toBe(0);
    expect(sentTo).toEqual(["ok2@exemplo.com", "falha1@exemplo.com"]);
  });

  it("preserva janelas disjuntas, completedAt do quiz, Funil A vs SAAS_EXPRESS, PRO ativo e unsubscribe", async () => {
    const { env, sqlite, db } = setup();
    openDbs.push(sqlite);

    const nowMs = Date.UTC(2027, 2, 10, 14, 0, 0);

    // 1) Quiz Funil A criado há 30h mas concluído (completedAt) há 2h -> deve cair em E2 (e NÃO E3)
    await db.insert(quizSessions).values({
      id: "quiz-completed-2h",
      funnel: "FUNNEL_A",
      email: "  Completed2h@Exemplo.COM ",
      answersJson: JSON.stringify({
        answers: { name: "Ana Quiz" },
        completedAt: nowMs - 2 * HOUR_MS,
      }),
      computedPreviewJson: JSON.stringify({
        preDiagnosis: { pfTrigger: { status: "RED", thresholdRevenueAnnual: 261408 } },
      }),
      createdAt: nowMs - 30 * HOUR_MS,
    });

    // 2) Lead SAAS_EXPRESS há 4 dias que JÁ tem PRO ativo -> NÃO deve receber E4 nem E2/E3
    await db.insert(user).values({
      id: "usr-express-pro",
      name: "Express Pro",
      email: "express.pro@exemplo.com",
      emailVerified: true,
      createdAt: new Date(nowMs - 4 * DAY_MS),
      updatedAt: new Date(nowMs - 4 * DAY_MS),
    });
    await db.insert(entitlements).values({
      userId: "usr-express-pro",
      tier: "PRO",
      liteLifetime: 1,
      hasBumpKit: 0,
      proExpiresAt: nowMs + 100 * DAY_MS,
      updatedAt: nowMs - 4 * DAY_MS,
    });
    await db.insert(quizSessions).values({
      id: "quiz-express-pro",
      funnel: "SAAS_EXPRESS",
      email: "express.pro@exemplo.com",
      answersJson: JSON.stringify({ name: "Express Pro" }),
      computedPreviewJson: null,
      createdAt: nowMs - 4 * DAY_MS,
    });

    // 3) Usuário LITE com conta criada há 10 dias mas pedido PAID há 3 dias -> usa paidAt -> E5 (não E6)
    await db.insert(user).values({
      id: "usr-lite-paid-d3",
      name: "Lite Pago D3",
      email: "lite.paid3@exemplo.com",
      emailVerified: true,
      createdAt: new Date(nowMs - 10 * DAY_MS),
      updatedAt: new Date(nowMs - 10 * DAY_MS),
    });
    await db.insert(entitlements).values({
      userId: "usr-lite-paid-d3",
      tier: "LITE",
      liteLifetime: 1,
      hasBumpKit: 0,
      proExpiresAt: null,
      updatedAt: nowMs - 3 * DAY_MS,
    });
    await db.insert(orders).values({
      id: "ord-lite-paid-d3",
      userId: "usr-lite-paid-d3",
      funnel: "FUNNEL_A",
      orderKind: "FRONT_LITE",
      provider: "ABACATEPAY",
      paymentMethod: "PIX",
      installments: 1,
      amountCents: 9700,
      status: "PAID",
      refundStatus: "NONE",
      trackingEventId: "tr-ld3",
      idempotencyKey: "idem-ld3",
      customerEmail: "lite.paid3@exemplo.com",
      createdAt: nowMs - 3 * DAY_MS,
      paidAt: nowMs - 3 * DAY_MS,
    });

    // 4) Usuário LITE descadastrado há 3 dias -> não recebe E5
    await db.insert(user).values({
      id: "usr-lite-unsub",
      name: "Lite Unsub",
      email: "lite.unsub@exemplo.com",
      emailVerified: true,
      createdAt: new Date(nowMs - 3 * DAY_MS),
      updatedAt: new Date(nowMs - 3 * DAY_MS),
    });
    await db.insert(entitlements).values({
      userId: "usr-lite-unsub",
      tier: "LITE",
      liteLifetime: 1,
      hasBumpKit: 0,
      proExpiresAt: null,
      updatedAt: nowMs - 3 * DAY_MS,
    });
    await db.insert(emailLogs).values({
      recipientKey: emailRecipientKey("lite.unsub@exemplo.com"),
      templateKey: UNSUBSCRIBED_TEMPLATE_KEY,
      millionsendId: null,
      sentAt: nowMs - 1 * DAY_MS,
    });

    const sent: Array<{ to: string; subject: string }> = [];
    const mockFetch: FetchLike = async (_url, init) => {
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

    const res = await runLifecycleCron(env, nowMs, { fetchImpl: mockFetch });
    expect(res.sent).toEqual({ E2: 1, E3: 0, E4: 0, E5: 1, E6: 0 });
    expect(sent.map((s) => s.to).sort()).toEqual([
      "completed2h@exemplo.com",
      "lite.paid3@exemplo.com",
    ]);
  });
it("exclui pagante pela conta ou pelo pedido, mantém estornado, ignora Funil B e respeita unsubscribe normalizado", async () => {
    const { env, sqlite, db } = setup();
    openDbs.push(sqlite);
    const nowMs = Date.UTC(2027, 2, 10, 14, 0, 0);
    const order = (id: string, email: string, extra: Partial<typeof orders.$inferInsert> = {}) => ({
      id, funnel: "FUNNEL_A", orderKind: "FRONT_LITE", provider: "ABACATEPAY", paymentMethod: "PIX",
      installments: 1, amountCents: 9700, status: "PENDING", refundStatus: "NONE",
      trackingEventId: "tr-" + id, idempotencyKey: "idem-" + id, customerEmail: email,
      createdAt: nowMs - 2 * HOUR_MS, ...extra,
    });

    // Pagou com outro e-mail no pedido, mas a conta tem o e-mail do abandono (2º NOT EXISTS).
    await db.insert(user).values({
      id: "usr-conta-paga", name: "Conta Paga", email: "Conta.Paga@Exemplo.com", emailVerified: true,
      createdAt: new Date(nowMs - DAY_MS), updatedAt: new Date(nowMs - DAY_MS),
    });
    await db.insert(orders).values([
      order("pend-conta", " conta.paga@exemplo.com "),
      order("paid-conta", "outro@exemplo.com", { status: "PAID", userId: "usr-conta-paga", paidAt: nowMs - HOUR_MS }),
      // Pagou pelo e-mail do pedido (1º NOT EXISTS), com caixa e espaços diferentes.
      order("pend-pedido", "pedido.pago@exemplo.com"),
      order("paid-pedido", "  PEDIDO.PAGO@exemplo.com", { status: "PAID", paidAt: nowMs - HOUR_MS }),
      // Pedido pago e estornado não exclui o abandono.
      order("pend-estorno", "estornado@exemplo.com"),
      order("paid-estorno", "estornado@exemplo.com", { status: "PAID", refundStatus: "REFUNDED", paidAt: nowMs - DAY_MS }),
      // Descadastro gravado com a chave normalizada da rota de unsubscribe.
      order("pend-unsub", "  Unsub@Exemplo.COM"),
    ]);
    await db.insert(emailLogs).values({
      recipientKey: emailRecipientKey("unsub@exemplo.com"),
      templateKey: UNSUBSCRIBED_TEMPLATE_KEY,
      millionsendId: null,
      sentAt: nowMs - DAY_MS,
    });
    // Lead do Funil B não entra no abandono E2/E3.
    await db.insert(quizSessions).values({
      id: "quiz-express-2h", funnel: "SAAS_EXPRESS", email: "express.only@exemplo.com",
      answersJson: JSON.stringify({ name: "Express" }),
      computedPreviewJson: JSON.stringify({ preDiagnosis: {} }), createdAt: nowMs - 2 * HOUR_MS,
    });

    const sent: string[] = [];
    const mockFetch: FetchLike = async (_url, init) => {
      sent.push((JSON.parse(String(init?.body ?? "{}")) as { to: string }).to);
      return new Response(JSON.stringify({ id: `ms_${sent.length}` }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    };

    const res = await runLifecycleCron(env, nowMs, { fetchImpl: mockFetch, onlyAbandonment: true });
    expect(res.sent).toEqual({ E2: 1, E3: 0, E4: 0, E5: 0, E6: 0 });
    expect(sent).toEqual(["estornado@exemplo.com"]);
  });
});

