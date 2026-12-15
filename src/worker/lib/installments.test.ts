/// <reference types="node" />
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createDb, orders } from "../db";
import type { Env } from "../env";
import { createApp } from "../index";
import type { AbacatePayClient, CreateCardChargeInput } from "./abacatepay";
import {
  buildInstallmentTable,
  computeAnnualEffectiveRatePct,
  computeInstallmentOption,
  resolveCardChargeTotalCents,
  DEFAULT_CARD_INSTALLMENT_MONTHLY_RATE_PCT,
  resolveCardInstallmentMonthlyRatePct,
} from "./installments";
import { createNodeD1 } from "../test-utils/node-d1";

const MIGRATIONS = [
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../db/migrations/0001_initial.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../db/migrations/0002_entitlements_lite_lifetime.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../db/migrations/0003_monthly_ledger_unique.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../db/migrations/0004_woovi_and_renewals.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../db/migrations/0005_funnel_b_google_ec.sql",
  ),
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../db/migrations/0006_lifecycle_indexes.sql",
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
    ...overrides,
  };
  return { env, sqlite, db: createDb(d1) };
}

describe("Parcelamento no cartão com juros embutidos (Price)", () => {
  const openDbs: Array<{ close: () => void }> = [];

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it("tabela Price: 1x = valor base sem juros, 2x..10x arredonda parcela para cima, respeita mínimo R$ 10/parcela e calcula taxa anual efetiva", () => {
    // R$ 97 sem bump: 10x dá R$ 11,37 (>= R$ 10,00) -> tabela completa de 1x..10x
    const table = buildInstallmentTable(9700, 10, DEFAULT_CARD_INSTALLMENT_MONTHLY_RATE_PCT);
    expect(table).toHaveLength(10);
    expect(resolveCardChargeTotalCents(9700, 10)).toBe(table[9]!.totalCents);
    for (const opt of table) {
      expect(opt.installments === 1 || opt.installmentCents >= 1000).toBe(true);
    }
    // R$ 39 (PRO_MONTHLY_39): 5x ficaria abaixo de R$ 10,00 -> limita a 4x
    const monthly39 = buildInstallmentTable(3900, 10, DEFAULT_CARD_INSTALLMENT_MONTHLY_RATE_PCT);
    expect(monthly39).toHaveLength(4);
    expect(resolveCardChargeTotalCents(3900, 5)).toBeNull();
    expect(resolveCardChargeTotalCents(3900, 4)).toBe(monthly39[3]!.totalCents);

    // R$ 144 (Front + bump) chega a 10x
    expect(buildInstallmentTable(14400, 10)).toHaveLength(10);

    // Taxa anual efetiva composta: (1 + 0.0299)^12 - 1 = 42,41%
    expect(computeAnnualEffectiveRatePct(2.99)).toBe(42.41);
    expect(computeAnnualEffectiveRatePct(0)).toBe(0);

    const opt1 = table[0]!;
    expect(opt1).toEqual({
      installments: 1,
      installmentCents: 9700,
      totalCents: 9700,
    });

    for (let i = 1; i < table.length; i += 1) {
      const opt = table[i]!;
      expect(opt.installments).toBe(i + 1);
      expect(Number.isInteger(opt.installmentCents)).toBe(true);
      expect(opt.totalCents).toBe(opt.installmentCents * opt.installments);
      expect(opt.totalCents).toBeGreaterThanOrEqual(9700);
      expect(opt.totalCents).toBeGreaterThanOrEqual(table[i - 1]!.totalCents);
    }

    const opt10 = table[9]!;
    expect(opt10.totalCents).toBeGreaterThan(9700);
  });

  it("rejeita parcelas inválidas em computeInstallmentOption e lê taxa configurável via env", () => {
    expect(() => computeInstallmentOption(9700, 0)).toThrow();
    expect(() => computeInstallmentOption(9700, 11)).toThrow();
    expect(() => computeInstallmentOption(9700, 12)).toThrow();
    expect(() => computeInstallmentOption(9700, 2.5)).toThrow();
    expect(() => computeInstallmentOption(0, 1)).toThrow();

    expect(resolveCardInstallmentMonthlyRatePct({})).toBe(2.99);
    expect(
      resolveCardInstallmentMonthlyRatePct({
        CARD_INSTALLMENT_MONTHLY_RATE_PCT: "1.99",
      }),
    ).toBe(1.99);
    expect(
      resolveCardInstallmentMonthlyRatePct({
        CARD_INSTALLMENT_MONTHLY_RATE_PCT: "0",
      }),
    ).toBe(0);
    expect(
      resolveCardInstallmentMonthlyRatePct({
        CARD_INSTALLMENT_MONTHLY_RATE_PCT: "invalido",
      }),
    ).toBe(2.99);
  });

  it("GET /api/checkout/installments usa catálogo server-side (nunca amountCents do cliente) e rejeita parâmetros inválidos", async () => {
    const { env, sqlite } = setup();
    openDbs.push(sqlite);
    const app = createApp();

    // Sem product (mesmo tentando passar amountCents) -> 400
    const missingProduct = await app.request(
      "/api/checkout/installments?amountCents=100",
      {},
      env,
    );
    expect(missingProduct.status).toBe(400);

    // Product desconhecido -> 400
    const badProduct = await app.request(
      "/api/checkout/installments?product=INEXISTENTE",
      {},
      env,
    );
    expect(badProduct.status).toBe(400);

    // bump=1 em produto sem bump -> 400
    const badBump = await app.request(
      "/api/checkout/installments?product=PRO_ANNUAL_297&bump=1",
      {},
      env,
    );
    expect(badBump.status).toBe(400);

    // FRONT sem bump -> base 9700, 10 opções + taxas expostas
    const frontRes = await app.request(
      "/api/checkout/installments?product=FRONT&bump=0",
      {},
      env,
    );
    expect(frontRes.status).toBe(200);
    const frontBody = (await frontRes.json()) as {
      product: string;
      bump: boolean;
      baseAmountCents: number;
      maxInstallments: number;
      monthlyRatePct: number;
      annualRatePct: number;
      options: Array<{ installments: number; installmentCents: number; totalCents: number }>;
    };
    expect(frontBody.product).toBe("FRONT");
    expect(frontBody.bump).toBe(false);
    expect(frontBody.baseAmountCents).toBe(9700);
    expect(frontBody.maxInstallments).toBe(10);
    expect(frontBody.monthlyRatePct).toBe(2.99);
    expect(frontBody.annualRatePct).toBe(42.41);
    expect(frontBody.options).toHaveLength(10);
    expect(frontBody.options[0]!.totalCents).toBe(9700);
    expect(frontBody.options[9]!.totalCents).toBeGreaterThan(9700);

    // PRO_MONTHLY_39 -> base 3900, limitado a 4x pela parcela mínima R$ 10,00
    const monthlyRes = await app.request(
      "/api/checkout/installments?product=PRO_MONTHLY_39",
      {},
      env,
    );
    expect(monthlyRes.status).toBe(200);
    const monthlyBody = (await monthlyRes.json()) as {
      maxInstallments: number;
      options: Array<{ installments: number; installmentCents: number; totalCents: number }>;
    };
    expect(monthlyBody.maxInstallments).toBe(4);
    expect(monthlyBody.options).toHaveLength(4);

    // SAAS_ANNUAL_397 com bump=1 -> base 44400 (39700 + 4700), 10 opções
    const saasRes = await app.request(
      "/api/checkout/installments?product=SAAS_ANNUAL_397&bump=1",
      {},
      env,
    );
    expect(saasRes.status).toBe(200);
    const saasBody = (await saasRes.json()) as {
      baseAmountCents: number;
      maxInstallments: number;
      monthlyRatePct: number;
      annualRatePct: number;
      options: Array<{ installments: number; installmentCents: number; totalCents: number }>;
    };
    expect(saasBody.baseAmountCents).toBe(44400);
    expect(saasBody.maxInstallments).toBe(10);
    expect(saasBody.monthlyRatePct).toBe(2.99);
    expect(saasBody.annualRatePct).toBe(42.41);
    expect(saasBody.options).toHaveLength(10);
    expect(saasBody.options[0]!.totalCents).toBe(44400);
    expect(saasBody.options[9]!.totalCents).toBeGreaterThan(44400);
  });

  it("checkout Front e SaaS anual cobram exatamente totalCents da opção escolhida (com passFeesToCustomer=false) e rejeitam parcelas inválidas", async () => {
    const { env, sqlite, db } = setup();
    openDbs.push(sqlite);

    const cardCharges: CreateCardChargeInput[] = [];
    const fakeAbacate: AbacatePayClient = {
      createCardCharge: async (input) => {
        cardCharges.push(input);
        return {
          id: `chg_${cardCharges.length}`,
          status: "APPROVED",
          cardToken: `ctok_saved_${cardCharges.length}`,
          brand: "VISA",
          last4: "4242",
          mocked: true,
        };
      },
      createPixCharge: async () => {
        throw new Error("not used");
      },
      getCharge: async () => {
        throw new Error("not used");
      },
      refundCharge: async () => {
        throw new Error("not used");
      },
    };

    const app = createApp({
      checkoutDeps: { createAbacatePay: () => fakeAbacate },
    });

    // Parcelas > 10 no Front -> 400, sem cobrança
    const invalidFront = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentMethod: "CARD",
          includeBump: false,
          installments: 11,
          cardSingleUseToken: "ctok_1",
          customer: {
            name: "Ana Silva",
            email: "ana@teste.com",
            taxId: "52998224725",
          },
        }),
      },
      env,
    );
    expect(invalidFront.status).toBe(400);

    // SaaS Mensal R$ 49 sem bump em 6x (< mínimo R$ 10,00/parcela) -> 400, sem cobrança
    const belowMinimum = await app.request(
      "/api/checkout/saas",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan: "SAAS_MONTHLY_49",
          method: "CARD",
          bump: false,
          card: { cardToken: "ctok_6x", installments: 6 },
          customer: {
            name: "Ana Silva",
            email: "ana@teste.com",
            taxId: "52998224725",
          },
        }),
      },
      env,
    );
    expect(belowMinimum.status).toBe(400);
    expect(cardCharges).toHaveLength(0);

    // Front 6x com bump (base 14400)
    const expectedFront6 = computeInstallmentOption(14400, 6);
    const frontOk = await app.request(
      "/api/checkout/front",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentMethod: "CARD",
          includeBump: true,
          installments: 6,
          cardSingleUseToken: "ctok_front_6x",
          customer: {
            name: "Ana Silva",
            email: "ana@teste.com",
            taxId: "52998224725",
          },
        }),
      },
      env,
    );
    expect(frontOk.status).toBe(200);
    const frontOrder = (await frontOk.json()) as { orderId: string };
    expect(cardCharges[0]!.amountCents).toBe(expectedFront6.totalCents);
    expect(cardCharges[0]!.installmentCount).toBe(6);
    expect(cardCharges[0]!.passFeesToCustomer).toBe(false);

    const frontDbRow = (
      await db
        .select()
        .from(orders)
        .where(eq(orders.id, frontOrder.orderId))
        .limit(1)
    )[0]!;
    expect(frontDbRow.amountCents).toBe(expectedFront6.totalCents);
    expect(frontDbRow.installments).toBe(6);

    // SaaS Anual 10x sem bump (base 39700)
    const expectedSaas10 = computeInstallmentOption(39700, 10);
    const saasOk = await app.request(
      "/api/checkout/saas",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan: "SAAS_ANNUAL_397",
          method: "CARD",
          bump: false,
          card: { cardToken: "ctok_saas_10x", installments: 10 },
          customer: {
            name: "Bruno Costa",
            email: "bruno@teste.com",
            taxId: "52998224725",
          },
        }),
      },
      env,
    );
    expect(saasOk.status).toBe(200);
    const saasOrder = (await saasOk.json()) as { orderId: string };
    expect(cardCharges[1]!.amountCents).toBe(expectedSaas10.totalCents);
    expect(cardCharges[1]!.installmentCount).toBe(10);
    expect(cardCharges[1]!.passFeesToCustomer).toBe(false);

    const saasDbRow = (
      await db
        .select()
        .from(orders)
        .where(eq(orders.id, saasOrder.orderId))
        .limit(1)
    )[0]!;
    expect(saasDbRow.amountCents).toBe(expectedSaas10.totalCents);
    expect(saasDbRow.installments).toBe(10);
  });
});
