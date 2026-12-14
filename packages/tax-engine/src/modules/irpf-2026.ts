import {
  IRPF_MONTHLY_BRACKETS_2026,
  LEGAL_CONSTANTS,
} from "../tables/tax-tables.js";
import type {
  IrpfMonthlyBreakdown,
  IrpfMonthlyOptions,
  IrpfmInput,
  IrpfmResult,
} from "../types.js";
import { clampNonNegative, roundCurrency, roundRate } from "../utils/rounding.js";

/**
 * Calcula o IRPF mensal estritamente pela tabela progressiva oficial 2026/2027,
 * sem aplicação do redutor da Lei 15.270/2025.
 *
 * @param calculationBase Base de cálculo mensal em reais (BRL).
 * @returns Imposto da tabela em reais (BRL), arredondado para 2 casas decimais.
 */
export function calcIrpfTabelaPadrao(calculationBase: number): number {
  const base = clampNonNegative(calculationBase);
  if (base === 0) {
    return 0;
  }

  for (const bracket of IRPF_MONTHLY_BRACKETS_2026) {
    if (base <= bracket.upTo) {
      return roundCurrency(Math.max(0, base * bracket.rate - bracket.deduction));
    }
  }

  // Fallback defensivo (a última faixa possui upTo = Infinity)
  const last = IRPF_MONTHLY_BRACKETS_2026[IRPF_MONTHLY_BRACKETS_2026.length - 1]!;
  return roundCurrency(Math.max(0, base * last.rate - last.deduction));
}

/**
 * Calcula o redutor mensal da Lei nº 15.270/2025 (Art. 3º-A da Lei 9.250/95):
 * - Até R$ 5.000,00: zera o imposto apurado na tabela (com desconto simplificado, equivale a `min(impostoTabela, 312,89)`).
 * - De R$ 5.000,01 até R$ 7.350,00: `max(0, 978,62 - 0,133145 * rendimentoTributavelMensal)`, limitado ao `impostoTabela`.
 * - Acima de R$ 7.350,00: `0`.
 *
 * @param rendimentoTributavelMensal Rendimento tributável mensal em reais (BRL).
 * @param tableTax Imposto apurado na tabela progressiva em reais (BRL).
 */
export function calcIrpfRedutor2026(
  rendimentoTributavelMensal: number,
  tableTax: number,
): number {
  const income = clampNonNegative(rendimentoTributavelMensal);
  const tax = clampNonNegative(tableTax);

  if (income === 0 || tax === 0) {
    return 0;
  }

  if (income <= LEGAL_CONSTANTS.IRPF_LAW15270_EXEMPT_LIMIT_MONTHLY) {
    return roundCurrency(tax);
  }

  if (income <= LEGAL_CONSTANTS.IRPF_LAW15270_TAPER_LIMIT_MONTHLY) {
    const rawReducer = Math.max(
      0,
      LEGAL_CONSTANTS.IRPF_LAW15270_TAPER_INTERCEPT -
        LEGAL_CONSTANTS.IRPF_LAW15270_TAPER_SLOPE * income,
    );
    return roundCurrency(Math.min(tax, rawReducer));
  }

  return 0;
}

/**
 * Calcula o detalhamento completo do IRPF mensal 2026/2027 (tabela progressiva +
 * desconto simplificado opcional + redutor da Lei 15.270/2025).
 *
 * @param rendimentoTributavelMensal Rendimento tributável mensal em reais (BRL).
 * @param options Opções de desconto simplificado (`R$ 607,20`) e deduções legais.
 */
export function calcIrpfMensalBreakdown(
  rendimentoTributavelMensal: number,
  options?: IrpfMonthlyOptions,
): IrpfMonthlyBreakdown {
  const grossTaxableIncome = clampNonNegative(rendimentoTributavelMensal);
  const legalDeductions = clampNonNegative(options?.legalDeductions ?? 0);
  const useSimplified = options?.useSimplifiedDiscount ?? false;

  const usedSimplifiedDiscount =
    useSimplified && LEGAL_CONSTANTS.IRPF_SIMPLIFIED_DISCOUNT_MONTHLY > legalDeductions;
  const deductionApplied = usedSimplifiedDiscount
    ? LEGAL_CONSTANTS.IRPF_SIMPLIFIED_DISCOUNT_MONTHLY
    : legalDeductions;

  const calculationBase = Math.max(0, grossTaxableIncome - deductionApplied);
  const tableTax = calcIrpfTabelaPadrao(calculationBase);
  const law15270Reducer = calcIrpfRedutor2026(grossTaxableIncome, tableTax);
  const finalTax = roundCurrency(Math.max(0, tableTax - law15270Reducer));
  const effectiveRate =
    grossTaxableIncome > 0 ? roundRate(finalTax / grossTaxableIncome, 6) : 0;

  return {
    grossTaxableIncome: roundCurrency(grossTaxableIncome),
    deductionApplied: roundCurrency(deductionApplied),
    usedSimplifiedDiscount,
    calculationBase: roundCurrency(calculationBase),
    tableTax,
    law15270Reducer,
    finalTax,
    effectiveRate,
  };
}

/**
 * Calcula o valor final do IRPF mensal (reais/mês) já considerando o redutor da Lei 15.270/2025.
 *
 * Exemplos de aceite:
 * - `calcIrpfMensal(5000) === 0`
 * - `calcIrpfMensal(7350) === calcIrpfTabelaPadrao(7350)` (`1112.52`)
 */
export function calcIrpfMensal(
  rendimentoTributavelMensal: number,
  options?: IrpfMonthlyOptions,
): number {
  return calcIrpfMensalBreakdown(rendimentoTributavelMensal, options).finalTax;
}

/**
 * Calcula a alíquota mínima efetiva do IRPFM (Imposto Mínimo Anual — Lei nº 15.270/2025):
 * - Até R$ 600.000,00/ano: `0` (0%)
 * - Entre R$ 600.000,01 e R$ 1.199.999,99/ano: `((RendaGlobalAnual / 60.000) - 10) / 100`
 * - A partir de R$ 1.200.000,00/ano: `0.10` (10%)
 *
 * Exemplos:
 * - `calcIrpfmRate(750_000) === 0.025` (2,5%)
 * - `calcIrpfmRate(900_000) === 0.05` (5,0%)
 */
export function calcIrpfmRate(annualGlobalIncome: number): number {
  const income = clampNonNegative(annualGlobalIncome);
  if (income <= LEGAL_CONSTANTS.IRPFM_EXEMPT_ANNUAL_LIMIT) {
    return 0;
  }
  if (income >= LEGAL_CONSTANTS.IRPFM_MAX_RATE_ANNUAL_LIMIT) {
    return LEGAL_CONSTANTS.IRPFM_MAX_RATE;
  }
  const rawRate = (income / LEGAL_CONSTANTS.IRPFM_SLOPE_DIVISOR - 10) / 100;
  return roundRate(Math.max(0, Math.min(LEGAL_CONSTANTS.IRPFM_MAX_RATE, rawRate)), 6);
}

/**
 * Calcula o IRRF mensal sobre dividendos pagos por uma MESMA PJ para uma mesma PF
 * (Lei nº 15.270/2025):
 * - Até R$ 50.000,00/mês: `R$ 0,00`
 * - Acima de R$ 50.000,00/mês: `10%` sobre o **valor total** do mês (funciona como antecipação do IRPFM).
 */
export function calculateDividendIrrf(monthlyDividendFromSamePj: number): number {
  const dividend = clampNonNegative(monthlyDividendFromSamePj);
  if (dividend <= LEGAL_CONSTANTS.DIVIDEND_IRRF_MONTHLY_THRESHOLD) {
    return 0;
  }
  return roundCurrency(dividend * LEGAL_CONSTANTS.DIVIDEND_IRRF_RATE);
}

/**
 * Calcula o complemento anual do IRPFM (Imposto Mínimo — Lei nº 15.270/2025),
 * retornando o cenário padrão e o cenário com crédito redutor de bitributação PJ (trava de 34%).
 */
export function calculateIrpfm(input: IrpfmInput): IrpfmResult {
  const annualGlobalIncome = clampNonNegative(input.annualGlobalIncome);
  const annualIrpfPaid = clampNonNegative(input.annualIrpfPaid);
  const annualDividendIrrfWithheld = clampNonNegative(
    input.annualDividendIrrfWithheld ?? 0,
  );
  const pjDoubleTaxationCredit = clampNonNegative(input.pjDoubleTaxationCredit ?? 0);

  const minimumRate = calcIrpfmRate(annualGlobalIncome);
  const minimumFloorTaxExact = annualGlobalIncome * minimumRate;

  const taxesWithoutCapCredit = annualIrpfPaid + annualDividendIrrfWithheld;
  const totalCreditsAndTaxesPaid = taxesWithoutCapCredit + pjDoubleTaxationCredit;

  const complementStandard = roundCurrency(
    Math.max(0, minimumFloorTaxExact - taxesWithoutCapCredit),
  );
  const complementWithCapCredit = roundCurrency(
    Math.max(0, minimumFloorTaxExact - totalCreditsAndTaxesPaid),
  );

  return {
    annualGlobalIncome: roundCurrency(annualGlobalIncome),
    minimumRate,
    minimumFloorTax: roundCurrency(minimumFloorTaxExact),
    totalCreditsAndTaxesPaid: roundCurrency(totalCreditsAndTaxesPaid),
    complementStandard,
    complementWithCapCredit,
  };
}
