import type { IndexedThresholds, IvaScenario, IvaYearRates } from "../types.js";
import { roundCurrency, roundRate } from "../utils/rounding.js";

/**
 * Tabelas legais versionadas do motor fiscal (LC 214/2025, LC 227/2026,
 * Lei 15.270/2025 e IN RFB 1.500/2014).
 *
 * Todas as constantes estão em reais (BRL) ou alíquotas decimais.
 */
export const LEGAL_CONSTANTS = {
  /** Referência IPCA acumulada jan/2025–nov/2026 (BCB SGS 433). */
  DEFAULT_IPCA_FACTOR_DEC_2026: 1.0892,

  // LC 214/2025 — Reforma Tributária do Consumo
  /** Art. 251 §1º I: contribuinte PF se `> 3` imóveis distintos (>= 4). */
  PF_THRESHOLD_PROPERTIES: 3,
  /** Art. 251 §1º I: teto base de receita anual em reais (atualizado pelo IPCA). */
  PF_THRESHOLD_REVENUE_BASE: 240_000,
  /** Art. 251 §2º: multiplicador de estouro no próprio ano-calendário (+20%). */
  PF_CURRENT_YEAR_SURGE_MULTIPLIER: 1.2,
  /** Limiar de alerta amarelo para receita com > 3 imóveis (75% do teto). */
  PF_YELLOW_REVENUE_RATIO_OVER_3: 0.75,
  /** Limiar de alerta amarelo para receita com exatamente 3 imóveis (85% do teto). */
  PF_YELLOW_REVENUE_RATIO_AT_3: 0.85,

  /** Art. 260: Redutor Social base mensal por imóvel residencial > 90d (reais). */
  SOCIAL_REDUCER_MONTHLY_BASE: 600,
  /** Art. 261: redução de 70% na alíquota padrão para locação > 90 dias (paga 30%). */
  REDUCTION_LONG_TERM_RENTAL: 0.7,
  LONG_TERM_RATE_MULTIPLIER: 0.3,
  /** Art. 253: redução de 40% na alíquota padrão para short-stay <= 90 dias (paga 60%). */
  REDUCTION_SHORT_STAY_90D: 0.4,
  SHORT_STAY_RATE_MULTIPLIER: 0.6,
  /** Art. 487: alíquota fixa irretratável de transição sobre receita bruta (3,65%). */
  ART487_TRANSITION_RATE: 0.0365,
  /** Data limite de assinatura para elegibilidade ao Art. 487 (antes de 16/01/2025). */
  ART487_CONTRACT_CUTOFF_DATE: "2025-01-16",
  /** Alíquota padrão conservadora de crédito para fornecedor no Simples Nacional (2%). */
  DEFAULT_SIMPLES_CREDIT_RATE: 0.02,

  // Lucro Presumido — Holding Patrimonial (Locação Própria)
  HOLDING_PRESUMED_BASE_RATE: 0.32,
  HOLDING_IRPJ_BASE_RATE: 0.15,
  HOLDING_IRPJ_ADDITIONAL_RATE: 0.1,
  /** Base presumida mensal acima da qual incide o adicional de 10% de IRPJ (R$ 20.000/mês = R$ 62.500 faturamento). */
  HOLDING_IRPJ_ADDITIONAL_BASE_THRESHOLD_MONTHLY: 20_000,
  HOLDING_CSLL_RATE: 0.09,
  HOLDING_DEFAULT_ACCOUNTING_MONTHLY: 600,
  HOLDING_DEFAULT_SETUP_COST: 3_500,
  HOLDING_DEFAULT_ITBI_RATE: 0.03,
  HOLDING_DEFAULT_NOTARY_RATE: 0.01,

  // Lei 15.270/2025 — IRPF 2026/2027, Dividendos e IRPFM
  IRPF_SIMPLIFIED_DISCOUNT_MONTHLY: 607.2,
  IRPF_LAW15270_EXEMPT_LIMIT_MONTHLY: 5_000,
  IRPF_LAW15270_TAPER_LIMIT_MONTHLY: 7_350,
  IRPF_LAW15270_MAX_REDUCER_MONTHLY: 312.89,
  IRPF_LAW15270_TAPER_INTERCEPT: 978.62,
  IRPF_LAW15270_TAPER_SLOPE: 0.133145,

  DIVIDEND_IRRF_MONTHLY_THRESHOLD: 50_000,
  DIVIDEND_IRRF_RATE: 0.1,

  IRPFM_EXEMPT_ANNUAL_LIMIT: 600_000,
  IRPFM_MAX_RATE_ANNUAL_LIMIT: 1_200_000,
  IRPFM_MAX_RATE: 0.1,
  IRPFM_SLOPE_DIVISOR: 60_000,
  IRPFM_COMBINED_CAP_RATE: 0.34,
} as const;

/** Faixa da tabela progressiva mensal do IRPF 2026/2027. */
export interface IrpfTaxBracket {
  readonly upTo: number;
  readonly rate: number;
  readonly deduction: number;
}

/** Tabela progressiva mensal oficial do IRPF 2026/2027 (Doc 01 §1.3). */
export const IRPF_MONTHLY_BRACKETS_2026: readonly IrpfTaxBracket[] = [
  { upTo: 2_428.8, rate: 0.0, deduction: 0.0 },
  { upTo: 2_826.65, rate: 0.075, deduction: 182.16 },
  { upTo: 3_751.05, rate: 0.15, deduction: 394.16 },
  { upTo: 4_664.68, rate: 0.225, deduction: 675.49 },
  { upTo: Number.POSITIVE_INFINITY, rate: 0.275, deduction: 908.73 },
] as const;

/** Alíquotas-alvo do IVA dual pleno em 2033 por cenário. */
export const IVA_2033_TARGET_RATES: Readonly<Record<IvaScenario, number>> = {
  CONSERVATIVE: 0.265,
  BASE: 0.275,
  STRESSED: 0.285,
} as const;

/** Alíquota padrão da CBS a partir de 2029 (10,50%). */
const CBS_RATE_FROM_2029 = 0.105;

/** Degraus constitucionais de entrada do IBS entre 2029 e 2033+. */
const IBS_TRANSITION_STEPS: Readonly<Record<number, number>> = {
  2029: 0.1,
  2030: 0.2,
  2031: 0.3,
  2032: 0.4,
};

/**
 * Retorna os limiares da LC 214/2025 corrigidos pelo fator IPCA acumulado.
 */
export function getIndexedThresholds(ipcaFactor: number): IndexedThresholds {
  const safeFactor = ipcaFactor > 0 && Number.isFinite(ipcaFactor) ? ipcaFactor : 1;
  const pfThresholdRevenueAnnual = roundCurrency(
    LEGAL_CONSTANTS.PF_THRESHOLD_REVENUE_BASE * safeFactor,
  );
  const pfSurgeThresholdRevenueAnnual = roundCurrency(
    LEGAL_CONSTANTS.PF_THRESHOLD_REVENUE_BASE *
      safeFactor *
      LEGAL_CONSTANTS.PF_CURRENT_YEAR_SURGE_MULTIPLIER,
  );
  const socialReducerMonthly = roundCurrency(
    LEGAL_CONSTANTS.SOCIAL_REDUCER_MONTHLY_BASE * safeFactor,
  );

  return {
    ipcaFactor: safeFactor,
    pfThresholdProperties: LEGAL_CONSTANTS.PF_THRESHOLD_PROPERTIES,
    pfThresholdRevenueAnnual,
    pfSurgeThresholdRevenueAnnual,
    socialReducerMonthly,
  };
}

/**
 * Retorna as alíquotas nominais e efetivas de CBS + IBS para um dado ano e cenário.
 *
 * - Anos anteriores a 2027: alíquotas zeradas (pré-vigência).
 * - 2027 e 2028: fixo legalmente em CBS 10,40% + IBS 0,10% = 10,50%.
 * - 2029 a 2032: CBS 10,50% + IBS com rampa 10%/20%/30%/40% sobre `(targetStandardRate - 0.105)`.
 * - 2033+: CBS 10,50% + IBS 100% de `(targetStandardRate - 0.105)`.
 */
export function getIvaRatesForYear(
  year: number,
  scenario: IvaScenario = "BASE",
): IvaYearRates {
  if (year < 2027) {
    return {
      year,
      scenario,
      cbsRate: 0,
      ibsRate: 0,
      standardRate: 0,
      longTermEffectiveRate: 0,
      shortStayEffectiveRate: 0,
      regularSupplierCreditRate: 0,
      isProjected: false,
    };
  }

  if (year === 2027 || year === 2028) {
    const cbsRate = 0.104;
    const ibsRate = 0.001;
    const standardRate = 0.105;
    return {
      year,
      scenario,
      cbsRate,
      ibsRate,
      standardRate,
      longTermEffectiveRate: roundRate(standardRate * LEGAL_CONSTANTS.LONG_TERM_RATE_MULTIPLIER),
      shortStayEffectiveRate: roundRate(standardRate * LEGAL_CONSTANTS.SHORT_STAY_RATE_MULTIPLIER),
      // Em 2027-2028, crédito regular segue a parcela operacional de CBS (~10,4%).
      regularSupplierCreditRate: cbsRate,
      isProjected: false,
    };
  }

  const targetStandardRate = IVA_2033_TARGET_RATES[scenario];
  const ibsFinalRate = roundRate(targetStandardRate - CBS_RATE_FROM_2029);
  const step = year >= 2033 ? 1.0 : (IBS_TRANSITION_STEPS[year] ?? 1.0);
  const cbsRate = CBS_RATE_FROM_2029;
  const ibsRate = roundRate(ibsFinalRate * step);
  const standardRate = roundRate(cbsRate + ibsRate);

  return {
    year,
    scenario,
    cbsRate,
    ibsRate,
    standardRate,
    longTermEffectiveRate: roundRate(standardRate * LEGAL_CONSTANTS.LONG_TERM_RATE_MULTIPLIER),
    shortStayEffectiveRate: roundRate(standardRate * LEGAL_CONSTANTS.SHORT_STAY_RATE_MULTIPLIER),
    regularSupplierCreditRate: standardRate,
    isProjected: true,
  };
}
