import { LEGAL_CONSTANTS } from "../tables/tax-tables.js";
import type {
  ComparePfVsHoldingInput,
  ComparePfVsHoldingResult,
  HoldingMonthlyTaxesResult,
  HoldingVerdictCode,
  HoldingYearlyProjection,
  PropertyInput,
} from "../types.js";
import {
  clampFraction,
  clampNonNegative,
  formatBrlText,
  roundCurrency,
  roundRate,
} from "../utils/rounding.js";
import { calculateCarneLeao } from "./carne-leao.js";
import { calculatePropertyIbsCbs } from "./ibs-cbs.js";
import { calculateDividendIrrf, calculateIrpfm } from "./irpf-2026.js";
import { evaluatePfTrigger } from "./pf-trigger.js";

const DEFAULT_PROJECTION_YEARS = [2027, 2028, 2029, 2030, 2031, 2032, 2033] as const;

/**
 * Calcula a receita bruta mensal elegível total de um imóvel (diárias + limpeza em Short-Stay).
 */
function getPropertyMonthlyGross(property: PropertyInput): number {
  const rent = clampNonNegative(property.monthlyRentGross);
  const cleaning =
    property.rentalType === "SHORT_STAY"
      ? clampNonNegative(property.monthlyCleaningFeeGross ?? 0)
      : 0;
  return rent + cleaning;
}

/**
 * Soma das despesas operacionais mensais de um imóvel (dedutíveis + não dedutíveis).
 */
function getPropertyMonthlyOperatingExpenses(property: PropertyInput): number {
  return (
    clampNonNegative(property.monthlyIptu ?? 0) +
    clampNonNegative(property.monthlyCondo ?? 0) +
    clampNonNegative(property.monthlyPlatformOrAdminFee ?? 0) +
    clampNonNegative(property.monthlyUtilities ?? 0) +
    clampNonNegative(property.monthlyCleanerPf ?? 0) +
    clampNonNegative(property.monthlyLinenAndSupplies ?? 0) +
    clampNonNegative(property.monthlyRenovationFurniture ?? 0)
  );
}

/**
 * Calcula os tributos mensais de uma Holding Patrimonial no Lucro Presumido (locação própria):
 * - IRPJ: `4,80%` (15% sobre base presumida de 32%) + adicional de `10%` sobre base presumida > R$ 20.000/mês
 *   (equivalente a `3,20%` sobre faturamento excedente a R$ 62.500/mês).
 * - CSLL: `2,88%` (9% sobre base presumida de 32%).
 * - CBS/IBS líquido informado (calculado pelo Módulo B desde o 1º imóvel).
 * - Contabilidade mensal + IRRF 10% sobre dividendos mensais > R$ 50.000 da mesma PJ.
 */
export function calculateHoldingMonthlyTaxes(params: {
  grossRevenueMonthly: number;
  ibsCbsNetMonthly: number;
  accountingFeeMonthly?: number;
  operatingExpensesMonthly?: number;
  dividendDistributionRatio?: number;
}): HoldingMonthlyTaxesResult {
  const grossRevenueMonthly = clampNonNegative(params.grossRevenueMonthly);
  const ibsCbsNetExact = clampNonNegative(params.ibsCbsNetMonthly);
  const accountingFeeExact = clampNonNegative(
    params.accountingFeeMonthly ?? LEGAL_CONSTANTS.HOLDING_DEFAULT_ACCOUNTING_MONTHLY,
  );
  const operatingExpensesExact = clampNonNegative(params.operatingExpensesMonthly ?? 0);
  const distributionRatio = clampFraction(params.dividendDistributionRatio ?? 1);

  const presumedBaseIrpjExact =
    grossRevenueMonthly * LEGAL_CONSTANTS.HOLDING_PRESUMED_BASE_RATE;
  const irpjBaseExact = presumedBaseIrpjExact * LEGAL_CONSTANTS.HOLDING_IRPJ_BASE_RATE;
  const irpjAdditionalExact =
    Math.max(
      0,
      presumedBaseIrpjExact -
        LEGAL_CONSTANTS.HOLDING_IRPJ_ADDITIONAL_BASE_THRESHOLD_MONTHLY,
    ) * LEGAL_CONSTANTS.HOLDING_IRPJ_ADDITIONAL_RATE;
  const irpjTotalExact = irpjBaseExact + irpjAdditionalExact;
  const csllExact =
    grossRevenueMonthly *
    LEGAL_CONSTANTS.HOLDING_PRESUMED_BASE_RATE *
    LEGAL_CONSTANTS.HOLDING_CSLL_RATE;
  const irpjCsllTotalExact = irpjTotalExact + csllExact;

  const totalRecurringCostExact =
    irpjCsllTotalExact + ibsCbsNetExact + accountingFeeExact;

  const distributableProfitExact = Math.max(
    0,
    grossRevenueMonthly - totalRecurringCostExact - operatingExpensesExact,
  );
  const dividendWithdrawnExact = distributableProfitExact * distributionRatio;
  const dividendIrrfMonthly = calculateDividendIrrf(dividendWithdrawnExact);

  return {
    grossRevenueMonthly: roundCurrency(grossRevenueMonthly),
    presumedBaseIrpj: roundCurrency(presumedBaseIrpjExact),
    irpjBase: roundCurrency(irpjBaseExact),
    irpjAdditional: roundCurrency(irpjAdditionalExact),
    irpjTotal: roundCurrency(irpjTotalExact),
    csll: roundCurrency(csllExact),
    irpjCsllTotal: roundCurrency(irpjCsllTotalExact),
    ibsCbsNet: roundCurrency(ibsCbsNetExact),
    accountingFee: roundCurrency(accountingFeeExact),
    totalRecurringCostMonthly: roundCurrency(totalRecurringCostExact),
    distributableProfitMonthly: roundCurrency(distributableProfitExact),
    dividendWithdrawnMonthly: roundCurrency(dividendWithdrawnExact),
    dividendIrrfMonthly,
  };
}

/**
 * Compara o custo tributário total da Pessoa Física versus Holding Patrimonial
 * (Lucro Presumido) no horizonte 2027–2033, incorporando:
 * - Gatilho PF Art. 251 (LC 214/2025)
 * - CBS + IBS progressivo (2027..2033)
 * - Carnê-Leão / IRPF marginal real (Lei 15.270/2025)
 * - IRPJ + adicional > R$ 62,5k/mês + CSLL + Contabilidade
 * - IRRF 10% sobre dividendos > R$ 50k/mês + IRPFM > R$ 600k/ano
 * - Custo de integralização (ITBI + Cartório + Abertura) e Payback em meses/anos.
 */
export function comparePfVsHolding(
  input: ComparePfVsHoldingInput,
): ComparePfVsHoldingResult {
  const scenario = input.scenario ?? "BASE";
  const years =
    input.years && input.years.length > 0
      ? [...input.years]
      : [...DEFAULT_PROJECTION_YEARS];
  const cfg = input.holdingConfig ?? {};

  const accountingMonthly = clampNonNegative(
    cfg.monthlyAccountingFee ?? LEGAL_CONSTANTS.HOLDING_DEFAULT_ACCOUNTING_MONTHLY,
  );
  const setupCost = clampNonNegative(
    cfg.setupAndCertificateCost ?? LEGAL_CONSTANTS.HOLDING_DEFAULT_SETUP_COST,
  );
  const itbiRate = clampNonNegative(
    cfg.itbiRate ?? LEGAL_CONSTANTS.HOLDING_DEFAULT_ITBI_RATE,
  );
  const notaryRate = clampNonNegative(
    cfg.notaryRegistryRate ?? LEGAL_CONSTANTS.HOLDING_DEFAULT_NOTARY_RATE,
  );
  const distributionRatio = clampFraction(cfg.dividendDistributionRatio ?? 1);

  const totalPortfolioMarketValueExact = input.properties.reduce(
    (acc, p) => acc + clampNonNegative(p.marketValue ?? 0),
    0,
  );
  const itbiExact = totalPortfolioMarketValueExact * itbiRate;
  const notaryExact = totalPortfolioMarketValueExact * notaryRate;
  const totalTransitionCostExact =
    cfg.transitionCostOverride !== undefined
      ? clampNonNegative(cfg.transitionCostOverride)
      : setupCost + itbiExact + notaryExact;

  // Totais mensais consolidados do portfólio
  const totalMonthlyGross = input.properties.reduce(
    (acc, p) => acc + getPropertyMonthlyGross(p),
    0,
  );
  const totalAnnualGross = totalMonthlyGross * 12;

  const pfTrigger =
    input.pfTriggerOverride ??
    evaluatePfTrigger({
      previousYearProperties: input.properties.length,
      previousYearRevenue: totalAnnualGross,
      currentYearProperties: input.properties.length,
      currentYearRevenue: totalAnnualGross,
      ipcaFactor: input.ipcaFactor,
    });

  // Carnê-Leão consolidado da PF (independe do ano de transição do IVA)
  const carneLeao = calculateCarneLeao({
    monthlyRentGross: input.properties.reduce(
      (acc, p) => acc + clampNonNegative(p.monthlyRentGross),
      0,
    ),
    monthlyCleaningFeeGross: input.properties.reduce(
      (acc, p) =>
        acc +
        (p.rentalType === "SHORT_STAY"
          ? clampNonNegative(p.monthlyCleaningFeeGross ?? 0)
          : 0),
      0,
    ),
    monthlyIptu: input.properties.reduce(
      (acc, p) => acc + clampNonNegative(p.monthlyIptu ?? 0),
      0,
    ),
    monthlyCondo: input.properties.reduce(
      (acc, p) => acc + clampNonNegative(p.monthlyCondo ?? 0),
      0,
    ),
    monthlyPlatformOrAdminFee: input.properties.reduce(
      (acc, p) => acc + clampNonNegative(p.monthlyPlatformOrAdminFee ?? 0),
      0,
    ),
    monthlyUtilities: input.properties.reduce(
      (acc, p) => acc + clampNonNegative(p.monthlyUtilities ?? 0),
      0,
    ),
    monthlyCleanerPf: input.properties.reduce(
      (acc, p) => acc + clampNonNegative(p.monthlyCleanerPf ?? 0),
      0,
    ),
    monthlyLinenAndSupplies: input.properties.reduce(
      (acc, p) => acc + clampNonNegative(p.monthlyLinenAndSupplies ?? 0),
      0,
    ),
    monthlyRenovationFurniture: input.properties.reduce(
      (acc, p) => acc + clampNonNegative(p.monthlyRenovationFurniture ?? 0),
      0,
    ),
    otherMonthlyTaxableIncome: input.otherMonthlyTaxableIncome,
    irpfOptions: input.irpfOptions,
  });

  const totalMonthlyOperatingExpenses = input.properties.reduce(
    (acc, p) => acc + getPropertyMonthlyOperatingExpenses(p),
    0,
  );
  const otherAnnualIncome = clampNonNegative(input.otherMonthlyTaxableIncome) * 12;

  // IRPFM na PF (camada Lei 15.270/2025)
  const pfGlobalAnnualIncome =
    otherAnnualIncome + carneLeao.rentalTaxableBaseMonthly * 12;
  const pfIrpfm = calculateIrpfm({
    annualGlobalIncome: pfGlobalAnnualIncome,
    annualIrpfPaid: carneLeao.irpfWithRentalMonthly * 12,
  });

  const projections: HoldingYearlyProjection[] = [];
  let cumulativeOperationalSavingsExact = 0;

  for (const year of years) {
    // CBS/IBS PF no ano Y
    const pfIbsCbsMonthlyExact = pfTrigger.isPfTaxpayerIbsCbs
      ? input.properties.reduce((acc, p) => {
          const res = calculatePropertyIbsCbs({
            year,
            scenario,
            ipcaFactor: input.ipcaFactor,
            rentalType: p.rentalType,
            monthlyRentGross: p.monthlyRentGross,
            monthlyCleaningFeeGross: p.monthlyCleaningFeeGross,
            taxableFraction: p.taxableFraction,
            isTaxpayer: true,
            creditableExpenses: p.creditableExpenses,
            monthlyCreditOverride: p.monthlyIbsCbsCreditOverride,
            simplesCreditRate: cfg.simplesCreditRate,
          });
          return acc + res.netTaxMonthly;
        }, 0)
      : 0;

    const pfIbsCbsAnnualExact = pfIbsCbsMonthlyExact * 12;
    const pfTotalAnnualExact =
      carneLeao.marginalIrpfAnnual +
      pfIbsCbsAnnualExact +
      pfIrpfm.complementStandard;

    // CBS/IBS Holding no ano Y (sempre contribuinte desde o 1º imóvel!)
    let pjIbsCbsMonthlyExact = 0;
    if (cfg.pjMonthlyIbsCbsCreditOverride !== undefined) {
      const pjGrossDebitMonthly = input.properties.reduce((acc, p) => {
        const res = calculatePropertyIbsCbs({
          year,
          scenario,
          ipcaFactor: input.ipcaFactor,
          rentalType: p.rentalType,
          monthlyRentGross: p.monthlyRentGross,
          monthlyCleaningFeeGross: p.monthlyCleaningFeeGross,
          taxableFraction: p.taxableFraction,
          isTaxpayer: true,
          monthlyCreditOverride: 0,
        });
        return acc + res.grossDebit;
      }, 0);
      pjIbsCbsMonthlyExact = Math.max(
        0,
        pjGrossDebitMonthly - clampNonNegative(cfg.pjMonthlyIbsCbsCreditOverride),
      );
    } else {
      pjIbsCbsMonthlyExact = input.properties.reduce((acc, p) => {
        const res = calculatePropertyIbsCbs({
          year,
          scenario,
          ipcaFactor: input.ipcaFactor,
          rentalType: p.rentalType,
          monthlyRentGross: p.monthlyRentGross,
          monthlyCleaningFeeGross: p.monthlyCleaningFeeGross,
          taxableFraction: p.taxableFraction,
          isTaxpayer: true,
          creditableExpenses: p.creditableExpenses,
          monthlyCreditOverride: p.monthlyIbsCbsCreditOverride,
          simplesCreditRate: cfg.simplesCreditRate,
        });
        return acc + res.netTaxMonthly;
      }, 0);
    }

    const holdingMonthly = calculateHoldingMonthlyTaxes({
      grossRevenueMonthly: totalMonthlyGross,
      ibsCbsNetMonthly: pjIbsCbsMonthlyExact,
      accountingFeeMonthly: accountingMonthly,
      operatingExpensesMonthly: totalMonthlyOperatingExpenses,
      dividendDistributionRatio: distributionRatio,
    });

    const pjIrpjCsllAnnualExact = holdingMonthly.irpjCsllTotal * 12;
    const pjIbsCbsAnnualExact = holdingMonthly.ibsCbsNet * 12;
    const pjAccountingAnnualExact = holdingMonthly.accountingFee * 12;
    const pjDividendIrrfAnnualExact = holdingMonthly.dividendIrrfMonthly * 12;

    // Camada Lei 15.270/2025 na distribuição de lucros da Holding
    const pjGlobalAnnualIncome =
      otherAnnualIncome + holdingMonthly.dividendWithdrawnMonthly * 12;
    const pjIrpfm = calculateIrpfm({
      annualGlobalIncome: pjGlobalAnnualIncome,
      annualIrpfPaid: carneLeao.irpfWithoutRentalMonthly * 12,
      annualDividendIrrfWithheld: pjDividendIrrfAnnualExact,
    });

    const pjTotalAnnualExact =
      pjIrpjCsllAnnualExact +
      pjIbsCbsAnnualExact +
      pjAccountingAnnualExact +
      pjDividendIrrfAnnualExact +
      pjIrpfm.complementStandard;

    const annualSavingsExact = pfTotalAnnualExact - pjTotalAnnualExact;
    cumulativeOperationalSavingsExact += annualSavingsExact;
    const cumulativeNetAfterTransitionExact =
      cumulativeOperationalSavingsExact - totalTransitionCostExact;

    projections.push({
      year,
      scenario,
      grossRevenueAnnual: roundCurrency(totalAnnualGross),
      pf: {
        isTaxpayerIbsCbs: pfTrigger.isPfTaxpayerIbsCbs,
        irpfMarginalAnnual: roundCurrency(carneLeao.marginalIrpfAnnual),
        ibsCbsAnnual: roundCurrency(pfIbsCbsAnnualExact),
        irpfmComplementAnnual: pfIrpfm.complementStandard,
        totalCostAnnual: roundCurrency(pfTotalAnnualExact),
        totalCostMonthly: roundCurrency(pfTotalAnnualExact / 12),
        effectiveBurdenRate:
          totalAnnualGross > 0
            ? roundRate(pfTotalAnnualExact / totalAnnualGross, 6)
            : 0,
      },
      holding: {
        irpjCsllAnnual: roundCurrency(pjIrpjCsllAnnualExact),
        ibsCbsAnnual: roundCurrency(pjIbsCbsAnnualExact),
        accountingAnnual: roundCurrency(pjAccountingAnnualExact),
        dividendIrrfAnnual: roundCurrency(pjDividendIrrfAnnualExact),
        irpfmComplementAnnual: pjIrpfm.complementStandard,
        totalCostAnnual: roundCurrency(pjTotalAnnualExact),
        totalCostMonthly: roundCurrency(pjTotalAnnualExact / 12),
        effectiveBurdenRate:
          totalAnnualGross > 0
            ? roundRate(pjTotalAnnualExact / totalAnnualGross, 6)
            : 0,
      },
      annualSavingsWithHolding: roundCurrency(annualSavingsExact),
      cumulativeOperationalSavings: roundCurrency(cumulativeOperationalSavingsExact),
      cumulativeNetSavingsAfterTransition: roundCurrency(
        cumulativeNetAfterTransitionExact,
      ),
    });
  }

  const year2027 =
    projections.find((p) => p.year === 2027) ?? projections[0]!;
  const year2033 =
    projections.find((p) => p.year === 2033) ?? projections[projections.length - 1]!;

  const totalOperationalSavings2027To2033 = roundCurrency(
    cumulativeOperationalSavingsExact,
  );
  const totalNetSavings2027To2033 = roundCurrency(
    cumulativeOperationalSavingsExact - totalTransitionCostExact,
  );

  let paybackYears2027: number | null = null;
  let paybackMonths2027: number | null = null;
  if (year2027.annualSavingsWithHolding > 0) {
    const yearsVal =
      totalTransitionCostExact / Math.max(0.01, year2027.annualSavingsWithHolding);
    paybackYears2027 = roundRate(yearsVal, 2);
    paybackMonths2027 = roundRate(yearsVal * 12, 1);
  }

  const firstAdvantageousYear =
    projections.find((p) => p.annualSavingsWithHolding > 0)?.year ?? null;

  let verdict: HoldingVerdictCode;
  let verdictHeadline: string;
  let verdictExplanation: string;

  if (
    totalNetSavings2027To2033 > 0 &&
    year2027.annualSavingsWithHolding > 0 &&
    year2033.annualSavingsWithHolding > 0
  ) {
    verdict = "OPEN_HOLDING";
    verdictHeadline = "Holding Patrimonial tende a ser vantajosa neste cenário";
    verdictExplanation = `Economia estimada de ${formatBrlText(year2027.annualSavingsWithHolding)}/ano em 2027 e saldo líquido acumulado de ${formatBrlText(totalNetSavings2027To2033)} em 2027–2033 já descontando custos de transição.`;
  } else if (
    totalNetSavings2027To2033 > 0 &&
    year2027.annualSavingsWithHolding <= 0 &&
    firstAdvantageousYear !== null
  ) {
    verdict = "WAIT_FOR_FUTURE_YEAR";
    verdictHeadline = `Aguardar: Holding só passa a compensar a partir de ${firstAdvantageousYear}`;
    verdictExplanation = `Em 2027 a PF ainda é mais barata, mas a partir de ${firstAdvantageousYear} a Holding passa a gerar economia operacional positiva.`;
  } else {
    verdict = "STAY_PF";
    verdictHeadline = "NÃO abra Holding neste cenário — manter na PF é mais econômico";
    verdictExplanation = !pfTrigger.isPfTaxpayerIbsCbs
      ? "Na PF você está isento de CBS/IBS (<= 3 imóveis ou abaixo do teto), enquanto a Holding paga CBS/IBS desde o 1º imóvel (chegando a 16,50% no Short-Stay em 2033) além de ITBI e contabilidade."
      : "No horizonte 2027–2033, os custos de transição (ITBI + cartório + abertura), contabilidade e/ou Lei 15.270/2025 superam a economia tributária da Holding.";
  }

  return {
    scenario,
    ipcaFactor: input.ipcaFactor,
    pfTrigger,
    totalPortfolioMarketValue: roundCurrency(totalPortfolioMarketValueExact),
    transitionCosts: {
      setupAndCertificate: roundCurrency(setupCost),
      itbi: roundCurrency(itbiExact),
      notaryRegistry: roundCurrency(notaryExact),
      totalTransitionCost: roundCurrency(totalTransitionCostExact),
    },
    year2027,
    year2033,
    projections,
    totalOperationalSavings2027To2033,
    totalNetSavings2027To2033,
    paybackYears2027,
    paybackMonths2027,
    firstAdvantageousYear,
    verdict,
    verdictHeadline,
    verdictExplanation,
  };
}
