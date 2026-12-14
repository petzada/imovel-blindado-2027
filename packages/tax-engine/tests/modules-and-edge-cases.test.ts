import { describe, expect, it } from "vitest";
import {
  LEGAL_CONSTANTS,
  calcIrpfMensal,
  calcIrpfTabelaPadrao,
  calcIrpfmRate,
  calculateCarneLeao,
  calculateDailyMarkup,
  calculateDividendIrrf,
  calculateHoldingMonthlyTaxes,
  calculateIrpfm,
  calculatePropertyIbsCbs,
  evaluatePfTrigger,
  getIndexedThresholds,
  getIvaRatesForYear,
  runFullSimulation,
  simulate90vs91Days,
  simulateSpouseSplit,
  type PropertyInput,
} from "../src/index.js";

const IPCA_DEC_2026 = LEGAL_CONSTANTS.DEFAULT_IPCA_FACTOR_DEC_2026; // 1.0892

describe("Tabelas IVA Dual (2027–2033) — 3 cenários", () => {
  it("2027 e 2028 são fixos em 10,40% CBS + 0,10% IBS = 10,50%", () => {
    for (const year of [2027, 2028]) {
      for (const scenario of ["CONSERVATIVE", "BASE", "STRESSED"] as const) {
        const r = getIvaRatesForYear(year, scenario);
        expect(r.cbsRate).toBe(0.104);
        expect(r.ibsRate).toBe(0.001);
        expect(r.standardRate).toBe(0.105);
        expect(r.longTermEffectiveRate).toBe(0.0315);
        expect(r.shortStayEffectiveRate).toBe(0.063);
        expect(r.isProjected).toBe(false);
      }
    }
  });

  it("2029–2033 Cenário BASE segue exatamente a tabela do Doc 01 §1.2", () => {
    const expected = [
      { year: 2029, ibs: 0.017, std: 0.122, long: 0.0366, short: 0.0732 },
      { year: 2030, ibs: 0.034, std: 0.139, long: 0.0417, short: 0.0834 },
      { year: 2031, ibs: 0.051, std: 0.156, long: 0.0468, short: 0.0936 },
      { year: 2032, ibs: 0.068, std: 0.173, long: 0.0519, short: 0.1038 },
      { year: 2033, ibs: 0.17, std: 0.275, long: 0.0825, short: 0.165 },
    ];
    for (const row of expected) {
      const r = getIvaRatesForYear(row.year, "BASE");
      expect(r.cbsRate).toBe(0.105);
      expect(r.ibsRate).toBe(row.ibs);
      expect(r.standardRate).toBe(row.std);
      expect(r.longTermEffectiveRate).toBe(row.long);
      expect(r.shortStayEffectiveRate).toBe(row.short);
      expect(r.isProjected).toBe(true);
    }
  });

  it("Cenários Conservador (26,5%) e Estressado (28,5%) em 2033", () => {
    const cons = getIvaRatesForYear(2033, "CONSERVATIVE");
    expect(cons.standardRate).toBe(0.265);
    expect(cons.ibsRate).toBe(0.16);

    const str = getIvaRatesForYear(2033, "STRESSED");
    expect(str.standardRate).toBe(0.285);
    expect(str.ibsRate).toBe(0.18);
  });
});

describe("IB-005 — Aceite IRPF 2026/2027 (Lei 15.270/2025) e IRPFM", () => {
  it("calcIrpfMensal(5000) === 0 e calcIrpfMensal(7350) === tabela padrão sem redutor", () => {
    expect(calcIrpfMensal(5_000)).toBe(0);
    expect(calcIrpfMensal(5_000, { useSimplifiedDiscount: true })).toBe(0);
    expect(calcIrpfMensal(7_350)).toBe(calcIrpfTabelaPadrao(7_350));
    expect(calcIrpfMensal(7_350)).toBe(1_112.52);
  });

  it("Divergência 2 (decisão do revisor): zerar integralmente até R$ 5.000 equivale ao redutor legal de R$ 312,89 com desconto simplificado", () => {
    // Doc 01 §1.3: Redutor = min(ImpostoTabela, 312,89) "→ zera o imposto". O teto de 312,89 é
    // exatamente o imposto de tabela de R$ 5.000 com o desconto simplificado de R$ 607,20:
    expect(calcIrpfTabelaPadrao(5_000 - LEGAL_CONSTANTS.IRPF_SIMPLIFIED_DISCOUNT_MONTHLY)).toBe(
      LEGAL_CONSTANTS.IRPF_LAW15270_MAX_REDUCER_MONTHLY,
    );
    // Logo, para qualquer renda <= 5.000 o contribuinte sempre consegue imposto zero (Lei 15.270:
    // "de modo que o imposto devido seja zero"); o motor aplica esse resultado diretamente.
    for (const renda of [2_500, 4_000, 4_999.99, 5_000]) {
      expect(calcIrpfMensal(renda)).toBe(0);
      expect(calcIrpfMensal(renda, { useSimplifiedDiscount: true })).toBe(0);
    }
    // Faixa de transição: 5.000,01 → redutor 978,62 − 0,133145 × 5.000,01 = 312,89 (sem desconto: 466,27 − 312,89).
    expect(calcIrpfMensal(5_000.01)).toBe(153.38);
    expect(calcIrpfMensal(5_000.01, { useSimplifiedDiscount: true })).toBe(0);
    // Redutor em 6.000: 978,62 − 798,87 = 179,75 → 741,27 − 179,75 = 561,52
    expect(calcIrpfMensal(6_000)).toBe(561.52);
    // A partir de 7.350 não há redutor (978,62 − 0,133145 × 7.350 = 0,004 → 0,00)
    expect(calcIrpfMensal(7_350.01)).toBe(calcIrpfTabelaPadrao(7_350.01));
  });

  it("calcIrpfmRate(750000) === 0.025 e calcIrpfmRate(900000) === 0.05", () => {
    expect(calcIrpfmRate(600_000)).toBe(0);
    expect(calcIrpfmRate(750_000)).toBe(0.025);
    expect(calcIrpfmRate(900_000)).toBe(0.05);
    expect(calcIrpfmRate(1_200_000)).toBe(0.1);
    expect(calcIrpfmRate(2_000_000)).toBe(0.1);
  });

  it("Dividendos R$ 49.999 vs R$ 50.000 vs R$ 50.001/mês (IRRF 10% sobre o total acima de 50k)", () => {
    expect(calculateDividendIrrf(49_999)).toBe(0);
    expect(calculateDividendIrrf(50_000)).toBe(0);
    expect(calculateDividendIrrf(50_001)).toBe(5_000.1);
  });

  it("calculateIrpfm calcula complemento padrão e com crédito redutor de bitributação PJ", () => {
    const res = calculateIrpfm({
      annualGlobalIncome: 900_000, // 5% => piso R$ 45.000
      annualIrpfPaid: 20_000,
      annualDividendIrrfWithheld: 10_000,
      pjDoubleTaxationCredit: 5_000,
    });
    expect(res.minimumRate).toBe(0.05);
    expect(res.minimumFloorTax).toBe(45_000);
    expect(res.complementStandard).toBe(15_000);
    expect(res.complementWithCapCredit).toBe(10_000);
  });
});

describe("Edge cases obrigatórios (IB-007)", () => {
  it("Receita zero não gera NaN, negativo ou imposto indevido", () => {
    const trigger = evaluatePfTrigger({
      previousYearProperties: 0,
      previousYearRevenue: 0,
      currentYearProperties: 0,
      currentYearRevenue: 0,
      ipcaFactor: IPCA_DEC_2026,
    });
    expect(trigger.isPfTaxpayerIbsCbs).toBe(false);
    expect(trigger.status).toBe("GREEN");

    const ibs = calculatePropertyIbsCbs({
      year: 2027,
      ipcaFactor: IPCA_DEC_2026,
      rentalType: "RESIDENTIAL_LONG",
      monthlyRentGross: 0,
    });
    expect(ibs.netTaxableBase).toBe(0);
    expect(ibs.netTaxMonthly).toBe(0);

    const cl = calculateCarneLeao({ monthlyRentGross: 0 });
    expect(cl.marginalIrpfMonthly).toBe(0);
    expect(cl.isolatedDarf0190Monthly).toBe(0);

    const holding = calculateHoldingMonthlyTaxes({
      grossRevenueMonthly: 0,
      ibsCbsNetMonthly: 0,
    });
    expect(holding.irpjCsllTotal).toBe(0);
    expect(holding.distributableProfitMonthly).toBe(0);
  });

  it("Redutor social maior que o aluguel nunca gera base negativa nem crédito artificial", () => {
    const ibs = calculatePropertyIbsCbs({
      year: 2027,
      ipcaFactor: IPCA_DEC_2026, // redutor = 653,52
      rentalType: "RESIDENTIAL_LONG",
      monthlyRentGross: 500,
      isTaxpayer: true,
    });
    expect(ibs.socialReducerApplied).toBe(653.52);
    expect(ibs.netTaxableBase).toBe(0);
    expect(ibs.grossDebit).toBe(0);
    expect(ibs.netTaxMonthly).toBe(0);
  });

  it("Estouro +20% no ano corrente: 3 imóveis continua isento, 4 imóveis dispara RED imediato", () => {
    const threeProps = evaluatePfTrigger({
      previousYearProperties: 3,
      previousYearRevenue: 200_000,
      currentYearProperties: 3,
      currentYearRevenue: 400_000, // > 313.689,60, mas apenas 3 imóveis!
      ipcaFactor: IPCA_DEC_2026,
    });
    expect(threeProps.isPfTaxpayerIbsCbs).toBe(false);
    expect(threeProps.triggeredByCurrentYearSurge).toBe(false);
    expect(threeProps.status).toBe("YELLOW");

    const fourProps = evaluatePfTrigger({
      previousYearProperties: 3,
      previousYearRevenue: 200_000,
      currentYearProperties: 4,
      currentYearRevenue: 315_000, // > 313.689,60 com 4 imóveis!
      ipcaFactor: IPCA_DEC_2026,
    });
    expect(fourProps.isPfTaxpayerIbsCbs).toBe(true);
    expect(fourProps.triggeredByCurrentYearSurge).toBe(true);
    expect(fourProps.triggerReason).toBe("CURRENT_YEAR_SURGE_20PCT");
    expect(fourProps.status).toBe("RED");
  });

  it("Receita EXATAMENTE igual ao teto publicado nunca dispara o gatilho (\"> teto\", comparação em centavos)", () => {
    // Regressão: com floats crus, 240.000 × 1.00003 = 240.007,1999… < 240.007,20 (teto publicado)
    // fazia a receita de R$ 240.007,20 disparar o gatilho indevidamente.
    for (const ipcaFactor of [1.0892, 1.00003, 1.00006, 1.00009, 1.12345]) {
      const thr = getIndexedThresholds(ipcaFactor);
      const atThreshold = evaluatePfTrigger({
        previousYearProperties: 4,
        previousYearRevenue: thr.pfThresholdRevenueAnnual,
        currentYearProperties: 4,
        currentYearRevenue: thr.pfSurgeThresholdRevenueAnnual,
        ipcaFactor,
      });
      expect(atThreshold.triggeredByPreviousYear).toBe(false);
      expect(atThreshold.triggeredByCurrentYearSurge).toBe(false);

      const oneCentAbove = evaluatePfTrigger({
        previousYearProperties: 4,
        previousYearRevenue: thr.pfThresholdRevenueAnnual + 0.01,
        currentYearProperties: 4,
        currentYearRevenue: thr.pfSurgeThresholdRevenueAnnual + 0.01,
        ipcaFactor,
      });
      expect(oneCentAbove.triggeredByPreviousYear).toBe(true);
      expect(oneCentAbove.triggeredByCurrentYearSurge).toBe(true);
    }
  });

  it("Adicional de IRPJ (10% sobre base presumida > R$ 20k/mês, i.e., faturamento > R$ 62,5k/mês)", () => {
    const atThreshold = calculateHoldingMonthlyTaxes({
      grossRevenueMonthly: 62_500,
      ibsCbsNetMonthly: 0,
    });
    expect(atThreshold.presumedBaseIrpj).toBe(20_000);
    expect(atThreshold.irpjBase).toBe(3_000);
    expect(atThreshold.irpjAdditional).toBe(0);
    expect(atThreshold.csll).toBe(1_800);

    const aboveThreshold = calculateHoldingMonthlyTaxes({
      grossRevenueMonthly: 72_500, // +10k acima de 62,5k => base presumida 23.200 => adicional = 10% * 3.200 = 320
      ibsCbsNetMonthly: 0,
    });
    expect(aboveThreshold.presumedBaseIrpj).toBe(23_200);
    expect(aboveThreshold.irpjAdditional).toBe(320);
    expect(aboveThreshold.irpjBase).toBe(3_480);
    expect(aboveThreshold.irpjTotal).toBe(3_800);
  });

  it("Créditos CBS/IBS diferenciados: Regular (~10,4% em 2027) vs Simples (2%) vs PF/MEI (0%)", () => {
    const res = calculatePropertyIbsCbs({
      year: 2027,
      ipcaFactor: IPCA_DEC_2026,
      rentalType: "SHORT_STAY",
      monthlyRentGross: 10_000,
      creditableExpenses: [
        { description: "Comissão Airbnb", amountMonthly: 1_500, supplierRegime: "REGULAR" }, // 156,00
        { description: "Limpeza Simples", amountMonthly: 1_000, supplierRegime: "SIMPLES_NACIONAL" }, // 20,00
        { description: "Diarista PF", amountMonthly: 800, supplierRegime: "PF_MEI" }, // 0,00
      ],
    });
    expect(res.grossDebit).toBe(630);
    expect(res.credits).toBe(176);
    expect(res.netTaxMonthly).toBe(454);
  });

  it("Carnê-Leão: emite auditWarnings para diarista/enxoval/reforma e calcula Ajuste Anual", () => {
    const cl = calculateCarneLeao({
      monthlyRentGross: 8_000,
      monthlyCleaningFeeGross: 1_000,
      monthlyCondo: 1_000,
      monthlyCleanerPf: 600,
      monthlyLinenAndSupplies: 300,
      monthlyRenovationFurniture: 500,
      otherMonthlyTaxableIncome: 10_000,
    });
    expect(cl.grossRentalRevenueMonthly).toBe(9_000);
    expect(cl.allowedDeductionsMonthly).toBe(1_000);
    expect(cl.nonDeductibleReportedMonthly).toBe(1_400);
    expect(cl.rentalTaxableBaseMonthly).toBe(8_000);
    expect(cl.auditWarnings).toHaveLength(3);
    // Isolado sobre 8.000: 8000*0.275 - 908.73 = 1291.27; marginal (já na faixa 27,5%): 8000*0.275 = 2200.00
    expect(cl.isolatedDarf0190Monthly).toBe(1_291.27);
    expect(cl.marginalIrpfMonthly).toBe(2_200);
    expect(cl.annualAdjustmentDifference).toBe(10_904.76);
  });

  it("Modo B de Cônjuges (Titularidade Individual): 6 imóveis otimizados em 3+3 zeram CBS/IBS", () => {
    const props: PropertyInput[] = Array.from({ length: 6 }, (_, i) => ({
      id: `p-${i + 1}`,
      name: `Studio ${i + 1}`,
      rentalType: "SHORT_STAY",
      monthlyRentGross: 8_000, // 48k/mês = 576k/ano
    }));

    const split = simulateSpouseSplit({
      properties: props,
      spouseA: { otherMonthlyTaxableIncome: 0 },
      spouseB: { otherMonthlyTaxableIncome: 0 },
      year: 2027,
      ipcaFactor: IPCA_DEC_2026,
    });

    expect(split.modeBIndividualOwnership.cpfAPropertyIds).toHaveLength(3);
    expect(split.modeBIndividualOwnership.cpfBPropertyIds).toHaveLength(3);
    expect(split.modeBIndividualOwnership.combinedIbsCbsAnnual).toBe(0);
    expect(split.baselineSingleCpf.ibsCbsAnnual).toBeGreaterThan(30_000);
    expect(split.legalWarning).toContain("ITCMD");
  });

  it("Simulador 90d × 91d: Ponto de Indiferença preserva o mesmo caixa líquido", () => {
    const prop: PropertyInput = {
      id: "ss-1",
      name: "Studio Copacabana",
      rentalType: "SHORT_STAY",
      monthlyRentGross: 9_000,
      monthlyCleaningFeeGross: 1_000,
      monthlyCondo: 1_000,
      monthlyPlatformOrAdminFee: 1_500,
    };

    const sim = simulate90vs91Days({
      properties: [prop],
      isIbsCbsTaxpayer: true,
      year: 2033,
      scenario: "BASE",
      ipcaFactor: IPCA_DEC_2026,
    });
    const indiff = sim.perProperty[0]!.indifferenceDiscountRate;
    expect(indiff).toBeGreaterThan(0.1);

    // Re-simulando exatamente com o desconto de indiferença, a diferença líquida deve ser ~0
    const check = simulate90vs91Days({
      properties: [prop],
      expectedGrossDiscountRate: indiff,
      isIbsCbsTaxpayer: true,
      year: 2033,
      scenario: "BASE",
      ipcaFactor: IPCA_DEC_2026,
    });
    expect(Math.abs(check.perProperty[0]!.netCashDifferenceMonthly)).toBeLessThanOrEqual(0.05);
  });

  it("Calculadora de Markup de Diária preserva exatamente o lucro líquido", () => {
    const res = calculateDailyMarkup({
      currentDailyRate: 400,
      platformFeeRate: 0.15,
      year: 2027,
      scenario: "BASE",
      rentalType: "SHORT_STAY", // 6,30%
    });
    // 400 * 0.85 / (0.85 - 0.063) = 340 / 0.787 = 432.02033 => 432.02
    expect(res.baselineNetPerDaily).toBe(340);
    expect(res.newDailyRate).toBe(432.02);
    expect(res.absoluteIncrease).toBe(32.02);
  });

  it("runFullSimulation retorna objeto 100% serializável em JSON", () => {
    const result = runFullSimulation({
      properties: [
        {
          id: "p1",
          name: "Studio 1",
          rentalType: "SHORT_STAY",
          monthlyRentGross: 7_000,
          monthlyCleaningFeeGross: 500,
          marketValue: 350_000,
          monthlyCondo: 700,
        },
      ],
      otherMonthlyTaxableIncome: 10_000,
      ipcaFactor: IPCA_DEC_2026,
      spouseSimulation: {
        spouseB: { otherMonthlyTaxableIncome: 4_000 },
      },
      markupInput: {
        currentDailyRate: 350,
        platformFeeRate: 0.15,
      },
      art487Input: {
        monthlyRent: 5_000,
        rentalType: "RESIDENTIAL_LONG",
        contractStartDate: "2024-10-10",
        contractEndDate: "2028-10-10",
        ipcaFactor: IPCA_DEC_2026,
      },
    });

    const roundTrip = JSON.parse(JSON.stringify(result));
    expect(roundTrip).toStrictEqual(result);
  });
});
