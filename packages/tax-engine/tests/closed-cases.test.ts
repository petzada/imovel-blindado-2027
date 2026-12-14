import { describe, expect, it } from "vitest";
import {
  LEGAL_CONSTANTS,
  calculateCarneLeao,
  calculatePropertyIbsCbs,
  compareArt487,
  comparePfVsHolding,
  evaluatePfTrigger,
  getIndexedThresholds,
  simulate90vs91Days,
  simulateSpouseSplit,
  type PropertyInput,
} from "../src/index.js";

const IPCA_DEC_2026 = LEGAL_CONSTANTS.DEFAULT_IPCA_FACTOR_DEC_2026; // 1.0892
const TOLERANCE = 0.05;

function expectCloseBrl(actual: number, expected: number, tolerance = TOLERANCE): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

describe("Casos de Teste Numéricos Fechados — Doc 01 (§3)", () => {
  it("Limiares indexados de referência Dez/2026 (IPCA 1.0892)", () => {
    const thresholds = getIndexedThresholds(IPCA_DEC_2026);
    expectCloseBrl(thresholds.pfThresholdRevenueAnnual, 261_408.0);
    expectCloseBrl(thresholds.pfSurgeThresholdRevenueAnnual, 313_689.6);
    expectCloseBrl(thresholds.socialReducerMonthly, 653.52);
  });

  describe("Caso de Teste 1 — Anfitrião Abaixo do Gatilho Que Quase Cai na Armadilha da Holding", () => {
    const properties: PropertyInput[] = [
      {
        id: "studio-1",
        name: "Studio 1",
        rentalType: "SHORT_STAY",
        monthlyRentGross: 8_000,
        monthlyCleaningFeeGross: 1_000,
        marketValue: 400_000,
        monthlyCondo: 1_000,
        monthlyIptu: 300,
        monthlyPlatformOrAdminFee: 900,
        monthlyUtilities: 300,
      },
      {
        id: "studio-2",
        name: "Studio 2",
        rentalType: "SHORT_STAY",
        monthlyRentGross: 8_000,
        monthlyCleaningFeeGross: 1_000,
        marketValue: 400_000,
        monthlyCondo: 1_000,
        monthlyIptu: 300,
        monthlyPlatformOrAdminFee: 900,
        monthlyUtilities: 300,
      },
      {
        id: "studio-3",
        name: "Studio 3",
        rentalType: "SHORT_STAY",
        monthlyRentGross: 8_000,
        monthlyCleaningFeeGross: 1_000,
        marketValue: 400_000,
        monthlyCondo: 1_000,
        monthlyIptu: 300,
        monthlyPlatformOrAdminFee: 900,
        monthlyUtilities: 300,
      },
    ];

    it("PF é ISENTA de CBS/IBS com 3 imóveis e paga R$ 4.453,77/mês (R$ 53.445,24/ano) de IRPF em 2027", () => {
      const trigger = evaluatePfTrigger({
        previousYearProperties: 3,
        previousYearRevenue: 324_000,
        currentYearProperties: 3,
        currentYearRevenue: 324_000,
        ipcaFactor: IPCA_DEC_2026,
      });
      expect(trigger.isPfTaxpayerIbsCbs).toBe(false);
      // 3 imóveis + receita > 85% do teto => semáforo YELLOW (aviso de que o 4º imóvel dispara o gatilho)
      expect(trigger.status).toBe("YELLOW");

      const carneLeao = calculateCarneLeao({
        monthlyRentGross: 24_000,
        monthlyCleaningFeeGross: 3_000,
        monthlyCondo: 3_000,
        monthlyIptu: 900,
        monthlyPlatformOrAdminFee: 2_700,
        monthlyUtilities: 900,
        otherMonthlyTaxableIncome: 0,
      });
      expectCloseBrl(carneLeao.rentalTaxableBaseMonthly, 19_500.0);
      expectCloseBrl(carneLeao.marginalIrpfMonthly, 4_453.77);
      expectCloseBrl(carneLeao.marginalIrpfAnnual, 53_445.24);
    });

    it("Holding LP 2027 custa R$ 4.124,60/mês (R$ 49.495,20/ano), ITBI+cartório+abertura = R$ 51.500 e 2033 fica muito mais cara → veredito STAY_PF", () => {
      const cmp = comparePfVsHolding({
        properties,
        otherMonthlyTaxableIncome: 0,
        ipcaFactor: IPCA_DEC_2026,
        scenario: "BASE",
        holdingConfig: {
          monthlyAccountingFee: 600,
          setupAndCertificateCost: 3_500,
          itbiRate: 0.03,
          notaryRegistryRate: 0.01,
          pjMonthlyIbsCbsCreditOverride: 250,
        },
      });

      // PF 2027
      expectCloseBrl(cmp.year2027.pf.ibsCbsAnnual, 0);
      expectCloseBrl(cmp.year2027.pf.irpfMarginalAnnual, 53_445.24);
      expectCloseBrl(cmp.year2027.pf.totalCostMonthly, 4_453.77);

      // Holding 2027
      expectCloseBrl(cmp.year2027.holding.irpjCsllAnnual / 12, 2_073.6);
      expectCloseBrl(cmp.year2027.holding.ibsCbsAnnual / 12, 1_451.0);
      expectCloseBrl(cmp.year2027.holding.accountingAnnual / 12, 600.0);
      expectCloseBrl(cmp.year2027.holding.totalCostMonthly, 4_124.6);
      expectCloseBrl(cmp.year2027.holding.totalCostAnnual, 49_495.2);
      expectCloseBrl(cmp.year2027.annualSavingsWithHolding, 3_950.04);

      // Custos de integralização: 3% ITBI (36k) + 1% cartório (12k) + 3,5k abertura = 51.500
      expectCloseBrl(cmp.transitionCosts.totalTransitionCost, 51_500.0);

      // Em 2033 (Airbnb 16,50% na PJ vs 0% na PF):
      // Nota de divergência menor do Doc 01 (§3 Caso 1, linha 218):
      // O Doc 01 cita CBS/IBS 2033 = R$ 4.455/mês (27.000 * 16,50% bruto, sem descontar os R$ 250 de crédito
      // usados em 2027), chegando a R$ 7.128,60/mês (~R$ 7.128). Com o crédito de R$ 250 mantido em 2033,
      // CBS/IBS líquido = R$ 4.205,00/mês e total PJ = R$ 6.878,60/mês (ainda R$ 2.424,83/mês mais cara que a PF).
      // Validamos abaixo tanto o cenário com crédito R$ 250 quanto o bruto sem crédito do Doc 01:
      expectCloseBrl(cmp.year2033.holding.ibsCbsAnnual / 12, 4_205.0);
      expectCloseBrl(cmp.year2033.holding.totalCostMonthly, 6_878.6);
      expect(cmp.year2033.annualSavingsWithHolding).toBeLessThan(0);

      // Veredito obrigatório: NÃO ABRA HOLDING
      expect(cmp.verdict).toBe("STAY_PF");
      expect(cmp.totalNetSavings2027To2033).toBeLessThan(0);

      // Conferindo também o cálculo bruto sem crédito em 2033 citado literalmente no Doc 01:
      const cmpNoCredit2033 = comparePfVsHolding({
        properties,
        otherMonthlyTaxableIncome: 0,
        ipcaFactor: IPCA_DEC_2026,
        scenario: "BASE",
        years: [2033],
        holdingConfig: {
          monthlyAccountingFee: 600,
          pjMonthlyIbsCbsCreditOverride: 0,
        },
      });
      expectCloseBrl(cmpNoCredit2033.year2033.holding.ibsCbsAnnual / 12, 4_455.0);
      expectCloseBrl(cmpNoCredit2033.year2033.holding.totalCostMonthly, 7_128.6);
      // "R$ 2.675/mês MAIS CARA que a PF" do Doc 01 só fecha SEM o crédito (7.128,60 − 4.453,77 = 2.674,83).
      expectCloseBrl(cmpNoCredit2033.year2033.annualSavingsWithHolding / 12, -2_674.83);

      // DECISÃO DO REVISOR (divergência 1): o valor canônico do motor é o COM crédito (R$ 6.878,60/mês),
      // pois o Módulo B (Doc 01 §2.2 passo 7) define IbsCbsLiquido = max(0, Débito − Crédito) em TODO ano,
      // e o próprio Caso 1 assume o crédito de R$ 250/mês. Os R$ 7.128/mês do Doc 01 omitem o crédito
      // (inconsistência aritmética do documento); o veredito STAY_PF é o mesmo nos dois cálculos.
      // PJ − PF com crédito em 2033 = 6.878,60 − 4.453,77 = R$ 2.424,83/mês.
      expectCloseBrl(cmp.year2033.annualSavingsWithHolding / 12, -2_424.83);

      // Horizonte 2027–2033 (calculado à mão, ano a ano, com crédito fixo de R$ 250/mês):
      // 2027 +3.950,04 | 2028 +3.950,04 | 2029 +645,24 | 2030 −2.659,56 | 2031 −5.964,36
      // 2032 −9.269,16 | 2033 −29.098,00 → operacional −38.445,76; − transição 51.500 = −89.945,76.
      // (O "mais de R$ 100k" do Doc 01 é retórico: nem sem crédito em 2033 a soma passa de ~R$ 93k.)
      expectCloseBrl(cmp.totalOperationalSavings2027To2033, -38_445.76);
      expectCloseBrl(cmp.totalNetSavings2027To2033, -89_945.76);
    });
  });

  describe("Caso de Teste 2 — Anfitrião Profissional que Estoura o Gatilho (5 imóveis Airbnb)", () => {
    const properties: PropertyInput[] = Array.from({ length: 5 }, (_, idx) => ({
      id: `airbnb-${idx + 1}`,
      name: `Airbnb ${idx + 1}`,
      rentalType: "SHORT_STAY",
      monthlyRentGross: 6_200,
      monthlyCleaningFeeGross: 800, // 7.000/mês por imóvel => 35.000/mês total (420k/ano)
      monthlyCondo: 800,
      monthlyIptu: 200,
      monthlyPlatformOrAdminFee: 600,
      monthlyUtilities: 200, // 1.800/mês * 5 = 9.000/mês deduções Carnê-Leão
      monthlyIbsCbsCreditOverride: 80, // 80 * 5 = 400/mês créditos CBS
    }));

    it("PF enquadrada paga R$ 8.955,00/mês (R$ 107.460/ano) em 2027 vs Holding R$ 5.093,00/mês (R$ 61.116/ano) — economia de R$ 46.344/ano e payback ~15,5 meses", () => {
      const cmp = comparePfVsHolding({
        properties,
        otherMonthlyTaxableIncome: 15_000,
        ipcaFactor: IPCA_DEC_2026,
        scenario: "BASE",
        holdingConfig: {
          monthlyAccountingFee: 600,
          transitionCostOverride: 60_000,
        },
      });

      expect(cmp.pfTrigger.isPfTaxpayerIbsCbs).toBe(true);
      expect(cmp.pfTrigger.status).toBe("RED");

      // PF 2027
      expectCloseBrl(cmp.year2027.pf.irpfMarginalAnnual / 12, 7_150.0);
      expectCloseBrl(cmp.year2027.pf.ibsCbsAnnual / 12, 1_805.0);
      expectCloseBrl(cmp.year2027.pf.totalCostMonthly, 8_955.0);
      expectCloseBrl(cmp.year2027.pf.totalCostAnnual, 107_460.0);

      // Holding 2027
      expectCloseBrl(cmp.year2027.holding.irpjCsllAnnual / 12, 2_688.0);
      expectCloseBrl(cmp.year2027.holding.ibsCbsAnnual / 12, 1_805.0);
      expectCloseBrl(cmp.year2027.holding.accountingAnnual / 12, 600.0);
      expectCloseBrl(cmp.year2027.holding.dividendIrrfAnnual, 0);
      expectCloseBrl(cmp.year2027.holding.irpfmComplementAnnual, 0);
      expectCloseBrl(cmp.year2027.holding.totalCostMonthly, 5_093.0);
      expectCloseBrl(cmp.year2027.holding.totalCostAnnual, 61_116.0);

      // Economia anual e Payback
      expectCloseBrl(cmp.year2027.annualSavingsWithHolding, 46_344.0);
      expect(cmp.paybackMonths2027).not.toBeNull();
      // 60.000 / 46.344 * 12 = 15.536 meses (~15 meses no Doc 01)
      expect(cmp.paybackMonths2027!).toBeGreaterThanOrEqual(15.0);
      expect(cmp.paybackMonths2027!).toBeLessThanOrEqual(16.0);
      expect(cmp.verdict).toBe("OPEN_HOLDING");
    });

    it("Hack dos 91 dias convertendo 2 imóveis (R$ 14.000/mês) reduz CBS/IBS pela metade + ganha 2 × R$ 653,52 de Redutor Social", () => {
      const sim = simulate90vs91Days({
        properties,
        propertyIdsToConvert: ["airbnb-1", "airbnb-2"],
        expectedGrossDiscountRate: 0,
        isIbsCbsTaxpayer: true,
        year: 2027,
        scenario: "BASE",
        ipcaFactor: IPCA_DEC_2026,
      });

      expect(sim.convertedCount).toBe(2);
      // Short-Stay (2 imóveis = 14.000): 14.000 * 6,30% = 882,00 - 160 créditos = 722,00
      expectCloseBrl(sim.totalShortStayIbsCbsMonthly, 722.0);
      // Long-Term (2 imóveis = 14.000 - 1.307,04 redutor = 12.692,96): * 3,15% = 399,83 - 160 créditos = 239,83
      expectCloseBrl(sim.totalLongTermIbsCbsMonthly, 239.83);
      expectCloseBrl(sim.totalIbsCbsMonthlySavings, 482.17);
      expect(sim.portfolioIndifferenceDiscountRate).toBeGreaterThan(0);
    });
  });

  describe("Caso de Teste 3 — Armadilha do Art. 487 (3,65% Irretratável)", () => {
    it("Contrato Residencial R$ 5.000/mês (2024-10-10 a 2028-10-10, 22 meses): Art. 487 perde R$ 1.002,89 → AVOID_ART487", () => {
      const res = compareArt487({
        monthlyRent: 5_000,
        rentalType: "RESIDENTIAL_LONG",
        contractStartDate: "2024-10-10",
        contractEndDate: "2028-10-10",
        ipcaFactor: IPCA_DEC_2026,
        scenario: "BASE",
      });

      expect(res.isEligible).toBe(true);
      expect(res.totalMonthsEvaluated).toBe(22);
      expectCloseBrl(res.art487MonthlyTax, 182.5);
      expectCloseBrl(res.art487TotalTax, 4_015.0);
      expectCloseBrl(res.regularAverageMonthlyTax, 136.91);
      expectCloseBrl(res.regularTotalTax, 3_012.11);
      expectCloseBrl(res.netSavingsWithArt487, -1_002.89);
      expect(res.verdict).toBe("AVOID_ART487");
    });

    it("Contrato Comercial R$ 20.000/mês (2024-06-01 a 2035-12-31, 9 anos): economia líquida > R$ 35.000 → CONSIDER_ART487", () => {
      const res = compareArt487({
        monthlyRent: 20_000,
        rentalType: "COMMERCIAL",
        contractStartDate: "2024-06-01",
        contractEndDate: "2035-12-31",
        ipcaFactor: IPCA_DEC_2026,
        scenario: "BASE",
      });

      expect(res.isEligible).toBe(true);
      expect(res.totalMonthsEvaluated).toBe(108);
      // 2027-2028: paga R$ 100/mês a mais (730 vs 630)
      const y2027 = res.yearlyBreakdown.find((y) => y.year === 2027)!;
      expectCloseBrl(y2027.art487Monthly - y2027.regularMonthly, 100.0);
      // 2033-2035: economiza R$ 920/mês (1.650 vs 730)
      const y2033 = res.yearlyBreakdown.find((y) => y.year === 2033)!;
      expectCloseBrl(y2033.regularMonthly - y2033.art487Monthly, 920.0);
      // Economia acumulada líquida exata = R$ 38.160,00 (> R$ 35.000)
      expectCloseBrl(res.netSavingsWithArt487, 38_160.0);
      expect(res.netSavingsWithArt487).toBeGreaterThan(35_000);
      expect(res.verdict).toBe("CONSIDER_ART487");
    });
  });

  describe("Caso de Teste 4 — Casal em Copropriedade 50%/50% (Art. 263 §3º) vs. Titularidade Individual", () => {
    it("Cenário 4A — 4 imóveis Airbnb em Comunhão Parcial (50/50) faturando R$ 360k/ano: ambos ISENTOS vs R$ 22.680 (2027) e R$ 59.400 (2033) se 100% CPF A", () => {
      const properties: PropertyInput[] = Array.from({ length: 4 }, (_, idx) => ({
        id: `couple-${idx + 1}`,
        name: `Airbnb Casal ${idx + 1}`,
        rentalType: "SHORT_STAY",
        monthlyRentGross: 7_500, // 4 * 7.500 = 30.000/mês = 360.000/ano
      }));

      const res2027 = simulateSpouseSplit({
        properties,
        spouseA: { otherMonthlyTaxableIncome: 0 },
        spouseB: { otherMonthlyTaxableIncome: 0 },
        year: 2027,
        scenario: "BASE",
        ipcaFactor: IPCA_DEC_2026,
      });

      // Contagem em comunhão: 4 imóveis em CADA CPF, mas receita 180k <= 261.408 em cada CPF
      expect(res2027.modeACoOwnership.cpfA.propertiesCount).toBe(4);
      expect(res2027.modeACoOwnership.cpfB.propertiesCount).toBe(4);
      expectCloseBrl(res2027.modeACoOwnership.cpfA.annualGrossRevenue, 180_000);
      expectCloseBrl(res2027.modeACoOwnership.cpfB.annualGrossRevenue, 180_000);
      expect(res2027.modeACoOwnership.cpfA.trigger.isPfTaxpayerIbsCbs).toBe(false);
      expect(res2027.modeACoOwnership.cpfB.trigger.isPfTaxpayerIbsCbs).toBe(false);
      expectCloseBrl(res2027.modeACoOwnership.combinedIbsCbsAnnual, 0);

      // Baseline 100% CPF A em 2027: R$ 22.680,00/ano
      expectCloseBrl(res2027.baselineSingleCpf.ibsCbsAnnual, 22_680.0);

      // Baseline 100% CPF A em 2033: R$ 59.400,00/ano
      const res2033 = simulateSpouseSplit({
        properties,
        spouseA: { otherMonthlyTaxableIncome: 0 },
        spouseB: { otherMonthlyTaxableIncome: 0 },
        year: 2033,
        scenario: "BASE",
        ipcaFactor: IPCA_DEC_2026,
      });
      expectCloseBrl(res2033.baselineSingleCpf.ibsCbsAnnual, 59_400.0);
      expectCloseBrl(res2033.modeACoOwnership.combinedIbsCbsAnnual, 0);
    });

    it("Cenário 4B — Tributação Parcial (Art. 263 §3º): residencial R$ 4.000/mês 50/50, só CPF A contribuinte → CPF A paga R$ 52,71/mês e CPF B paga R$ 0,00", () => {
      // Teste direto no módulo IBS/CBS (por fração tributável)
      const cpfAProp = calculatePropertyIbsCbs({
        year: 2027,
        scenario: "BASE",
        ipcaFactor: IPCA_DEC_2026,
        rentalType: "RESIDENTIAL_LONG",
        monthlyRentGross: 4_000,
        taxableFraction: 0.5,
        isTaxpayer: true,
      });
      expectCloseBrl(cpfAProp.proportionalGrossBase, 2_000.0);
      expectCloseBrl(cpfAProp.socialReducerApplied, 326.76);
      expectCloseBrl(cpfAProp.netTaxableBase, 1_673.24);
      expectCloseBrl(cpfAProp.netTaxMonthly, 52.71);

      const cpfBProp = calculatePropertyIbsCbs({
        year: 2027,
        scenario: "BASE",
        ipcaFactor: IPCA_DEC_2026,
        rentalType: "RESIDENTIAL_LONG",
        monthlyRentGross: 4_000,
        taxableFraction: 0.5,
        isTaxpayer: false,
      });
      expectCloseBrl(cpfBProp.netTaxMonthly, 0);

      // Teste integrado via simulateSpouseSplit (Modo A)
      const split = simulateSpouseSplit({
        properties: [
          {
            id: "res-1",
            name: "Apartamento Residencial",
            rentalType: "RESIDENTIAL_LONG",
            monthlyRentGross: 4_000,
          },
        ],
        spouseA: {
          otherMonthlyTaxableIncome: 0,
          extraPrivatePropertiesCount: 4,
          extraPrivateAnnualRevenue: 300_000,
        },
        spouseB: {
          otherMonthlyTaxableIncome: 0,
        },
        year: 2027,
        scenario: "BASE",
        ipcaFactor: IPCA_DEC_2026,
      });

      expect(split.modeACoOwnership.cpfA.trigger.isPfTaxpayerIbsCbs).toBe(true);
      expect(split.modeACoOwnership.cpfB.trigger.isPfTaxpayerIbsCbs).toBe(false);
      expectCloseBrl(split.modeACoOwnership.cpfA.ibsCbsMonthly, 52.71);
      expectCloseBrl(split.modeACoOwnership.cpfB.ibsCbsMonthly, 0);
      expectCloseBrl(split.modeACoOwnership.combinedIbsCbsMonthly, 52.71);
    });
  });
});
