import {
  LEGAL_CONSTANTS,
  getIndexedThresholds,
  getIvaRatesForYear,
} from "../tables/tax-tables.js";
import type {
  CreditableExpense,
  PropertyIbsCbsInput,
  PropertyIbsCbsResult,
} from "../types.js";
import {
  clampFraction,
  clampNonNegative,
  roundCurrency,
  roundRate,
} from "../utils/rounding.js";

/**
 * Calcula o crédito mensal de CBS/IBS a partir da lista de despesas por regime de fornecedor.
 */
function calculateExpensesCredit(
  expenses: readonly CreditableExpense[] | undefined,
  regularSupplierCreditRate: number,
  simplesCreditRate: number,
): number {
  if (!expenses || expenses.length === 0) {
    return 0;
  }

  let total = 0;
  for (const expense of expenses) {
    const amount = clampNonNegative(expense.amountMonthly);
    if (amount === 0) {
      continue;
    }

    let rate: number;
    if (expense.customCreditRate !== undefined) {
      rate = clampNonNegative(expense.customCreditRate);
    } else if (expense.supplierRegime === "REGULAR") {
      rate = regularSupplierCreditRate;
    } else if (expense.supplierRegime === "SIMPLES_NACIONAL") {
      rate = simplesCreditRate;
    } else {
      // PF_MEI: 0% de crédito
      rate = 0;
    }

    total += amount * rate;
  }

  return total;
}

/**
 * Calcula CBS + IBS mensal e anual de um imóvel (PF contribuinte ou PJ/Holding),
 * seguindo os Arts. 253, 255, 260, 261 e 263 §3º da LC 214/2025.
 *
 * Regras:
 * - Short-Stay (<= 90d): base = diárias + taxa de limpeza; sem Redutor Social; fator 0,60 (redução 40%).
 * - Residencial (> 90d): base = aluguel pactuado (sem IPTU/condomínio repassados); Redutor Social =
 *   `600 * ipcaFactor * fracaoTributada`; fator 0,30 (redução 70%).
 * - Comercial (> 90d): base = aluguel pactuado; sem Redutor Social; fator 0,30 (redução 70%).
 * - Base líquida nunca é negativa (`max(0, baseProporcional - redutorSocial)`).
 * - Se `isTaxpayer === false`, todo o imposto líquido é `0`.
 */
export function calculatePropertyIbsCbs(input: PropertyIbsCbsInput): PropertyIbsCbsResult {
  const scenario = input.scenario ?? "BASE";
  const isTaxpayer = input.isTaxpayer ?? true;
  const taxableFraction = clampFraction(input.taxableFraction ?? 1);
  const rates = getIvaRatesForYear(input.year, scenario);
  const thresholds = getIndexedThresholds(input.ipcaFactor);

  const rentGross = clampNonNegative(input.monthlyRentGross);
  const cleaningGross =
    input.rentalType === "SHORT_STAY"
      ? clampNonNegative(input.monthlyCleaningFeeGross ?? 0)
      : 0;

  const grossEligibleBaseExact = rentGross + cleaningGross;
  const proportionalGrossBaseExact = grossEligibleBaseExact * taxableFraction;

  const effectiveRate =
    input.rentalType === "SHORT_STAY"
      ? rates.shortStayEffectiveRate
      : rates.longTermEffectiveRate;

  // Redutor Social exato (sem arredondamento intermediário) apenas para residencial > 90d
  const exactSocialReducerBase =
    LEGAL_CONSTANTS.SOCIAL_REDUCER_MONTHLY_BASE * thresholds.ipcaFactor;
  const socialReducerEligible =
    input.rentalType === "RESIDENTIAL_LONG"
      ? exactSocialReducerBase * taxableFraction
      : 0;

  if (!isTaxpayer || rates.standardRate === 0) {
    return {
      year: input.year,
      scenario,
      rentalType: input.rentalType,
      isTaxpayer,
      taxableFraction: roundRate(taxableFraction, 6),
      grossEligibleBase: roundCurrency(grossEligibleBaseExact),
      proportionalGrossBase: roundCurrency(proportionalGrossBaseExact),
      socialReducerApplied: 0,
      netTaxableBase: 0,
      standardRate: rates.standardRate,
      effectiveRate,
      grossDebit: 0,
      credits: 0,
      netTaxMonthly: 0,
      netTaxAnnual: 0,
    };
  }

  const netTaxableBaseExact = Math.max(0, proportionalGrossBaseExact - socialReducerEligible);
  const grossDebitExact = netTaxableBaseExact * effectiveRate;

  const simplesRate =
    input.simplesCreditRate !== undefined
      ? clampNonNegative(input.simplesCreditRate)
      : LEGAL_CONSTANTS.DEFAULT_SIMPLES_CREDIT_RATE;

  const rawCreditsExact =
    input.monthlyCreditOverride !== undefined
      ? clampNonNegative(input.monthlyCreditOverride) * taxableFraction
      : calculateExpensesCredit(
          input.creditableExpenses,
          rates.regularSupplierCreditRate,
          simplesRate,
        ) * taxableFraction;

  const netTaxMonthlyExact = Math.max(0, grossDebitExact - rawCreditsExact);
  const netTaxAnnualExact = netTaxMonthlyExact * 12;

  return {
    year: input.year,
    scenario,
    rentalType: input.rentalType,
    isTaxpayer,
    taxableFraction: roundRate(taxableFraction, 6),
    grossEligibleBase: roundCurrency(grossEligibleBaseExact),
    proportionalGrossBase: roundCurrency(proportionalGrossBaseExact),
    socialReducerApplied: roundCurrency(socialReducerEligible),
    netTaxableBase: roundCurrency(netTaxableBaseExact),
    standardRate: rates.standardRate,
    effectiveRate,
    grossDebit: roundCurrency(grossDebitExact),
    credits: roundCurrency(rawCreditsExact),
    netTaxMonthly: roundCurrency(netTaxMonthlyExact),
    netTaxAnnual: roundCurrency(netTaxAnnualExact),
  };
}

/**
 * Calcula CBS + IBS para uma carteira de imóveis no mesmo ano/cenário.
 */
export function calculatePortfolioIbsCbs(inputs: readonly PropertyIbsCbsInput[]): {
  properties: PropertyIbsCbsResult[];
  totalGrossDebitMonthly: number;
  totalCreditsMonthly: number;
  totalNetTaxMonthly: number;
  totalNetTaxAnnual: number;
} {
  const properties = inputs.map((item) => calculatePropertyIbsCbs(item));
  const totalGrossDebitMonthly = roundCurrency(
    properties.reduce((acc, p) => acc + p.grossDebit, 0),
  );
  const totalCreditsMonthly = roundCurrency(
    properties.reduce((acc, p) => acc + p.credits, 0),
  );
  const totalNetTaxMonthly = roundCurrency(
    properties.reduce((acc, p) => acc + p.netTaxMonthly, 0),
  );
  const totalNetTaxAnnual = roundCurrency(totalNetTaxMonthly * 12);

  return {
    properties,
    totalGrossDebitMonthly,
    totalCreditsMonthly,
    totalNetTaxMonthly,
    totalNetTaxAnnual,
  };
}
