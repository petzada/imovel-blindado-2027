import { LEGAL_CONSTANTS, getIndexedThresholds } from "../tables/tax-tables.js";
import type { PfTriggerInput, PfTriggerReason, PfTriggerResult, PfTriggerStatus } from "../types.js";
import { clampNonNegative, roundRate } from "../utils/rounding.js";

/**
 * Avalia o gatilho de enquadramento da Pessoa Física como contribuinte regular
 * de CBS e IBS conforme o Art. 251 §§ 1º e 2º da LC 214/2025.
 *
 * Regras legais (por CPF isolado):
 * - Ano anterior: `N_prev > 3` E `R_prev > 240.000 * ipcaFactor`
 * - Estouro no ano corrente (+20%): `N_curr > 3` E `R_curr > 240.000 * ipcaFactor * 1.20`
 *
 * Semáforo:
 * - `RED`: `isPfTaxpayerIbsCbs === true`
 * - `YELLOW`: (`N_curr > 3` e `0.75 <= R_curr / threshold <= 1.00`, ou `R_curr > threshold` ainda abaixo de `+20%`)
 *   OU (`N_curr === 3` e `R_curr > threshold * 0.85`)
 * - `GREEN`: demais casos.
 */
export function evaluatePfTrigger(input: PfTriggerInput): PfTriggerResult {
  const thresholds = getIndexedThresholds(input.ipcaFactor);
  const thresholdProperties = thresholds.pfThresholdProperties;

  const exactThresholdRevenue =
    LEGAL_CONSTANTS.PF_THRESHOLD_REVENUE_BASE * thresholds.ipcaFactor;

  const nPrev = Math.max(0, Math.floor(input.previousYearProperties));
  const rPrev = clampNonNegative(input.previousYearRevenue);
  const nCurr = Math.max(0, Math.floor(input.currentYearProperties));
  const rCurr = clampNonNegative(input.currentYearRevenue);

  // Comparação legal "> teto" feita em CENTAVOS INTEIROS: o teto publicado (e exibido ao
  // usuário) é um valor em centavos; comparar floats crus fazia uma receita exatamente igual
  // ao teto publicado disparar o gatilho por erro de ponto flutuante (ex.: IPCA 1.00003).
  const toCents = (value: number): number => Math.round(value * 100);
  const triggeredByPreviousYear =
    nPrev > thresholdProperties &&
    toCents(rPrev) > toCents(thresholds.pfThresholdRevenueAnnual);
  const triggeredByCurrentYearSurge =
    nCurr > thresholdProperties &&
    toCents(rCurr) > toCents(thresholds.pfSurgeThresholdRevenueAnnual);
  const isPfTaxpayerIbsCbs = triggeredByPreviousYear || triggeredByCurrentYearSurge;

  let triggerReason: PfTriggerReason = "NONE";
  if (triggeredByPreviousYear && triggeredByCurrentYearSurge) {
    triggerReason = "BOTH";
  } else if (triggeredByPreviousYear) {
    triggerReason = "PREVIOUS_YEAR_EXCEEDED";
  } else if (triggeredByCurrentYearSurge) {
    triggerReason = "CURRENT_YEAR_SURGE_20PCT";
  }

  const currentYearRevenueRatio =
    exactThresholdRevenue > 0 ? rCurr / exactThresholdRevenue : 0;
  const previousYearRevenueRatio =
    exactThresholdRevenue > 0 ? rPrev / exactThresholdRevenue : 0;

  let status: PfTriggerStatus = "GREEN";
  let message = "Seguro: abaixo dos gatilhos legais de enquadramento da PF (Art. 251 LC 214/2025).";

  if (isPfTaxpayerIbsCbs) {
    status = "RED";
    if (triggerReason === "BOTH") {
      message =
        "Enquadrado como contribuinte PF (Art. 251 §§ 1º e 2º): superou o teto no ano anterior e o limite de +20% no ano corrente. Exige CNPJ Técnico e NFS-e Nacional.";
    } else if (triggerReason === "PREVIOUS_YEAR_EXCEEDED") {
      message =
        "Enquadrado como contribuinte PF desde 01/01 (Art. 251 §1º): mais de 3 imóveis e receita anual anterior acima do teto corrigido pelo IPCA. Exige CNPJ Técnico e NFS-e Nacional.";
    } else {
      message =
        "Enquadramento imediato no ano corrente (Art. 251 §2º): mais de 3 imóveis e receita acima do teto +20%. Exige CNPJ Técnico e NFS-e Nacional.";
    }
  } else if (
    nCurr > thresholdProperties &&
    currentYearRevenueRatio >= LEGAL_CONSTANTS.PF_YELLOW_REVENUE_RATIO_OVER_3
  ) {
    status = "YELLOW";
    message =
      currentYearRevenueRatio > 1
        ? "Zona de risco crítico: mais de 3 imóveis e receita acima do teto base — próximo do estouro imediato de +20% no ano corrente e já enquadrará no próximo ano."
        : "Zona de risco: mais de 3 imóveis e receita entre 75% e 100% do teto anual corrigido pelo IPCA.";
  } else if (
    nCurr === thresholdProperties &&
    currentYearRevenueRatio > LEGAL_CONSTANTS.PF_YELLOW_REVENUE_RATIO_AT_3
  ) {
    status = "YELLOW";
    message =
      "Atenção: você está com 3 imóveis e receita acima de 85% do teto. Se alugar mais 1 imóvel, entra no imposto!";
  }

  return {
    isPfTaxpayerIbsCbs,
    triggeredByPreviousYear,
    triggeredByCurrentYearSurge,
    triggerReason,
    status,
    thresholdProperties,
    thresholdRevenueAnnual: thresholds.pfThresholdRevenueAnnual,
    surgeThresholdRevenueAnnual: thresholds.pfSurgeThresholdRevenueAnnual,
    currentYearRevenueRatio: roundRate(currentYearRevenueRatio, 4),
    previousYearRevenueRatio: roundRate(previousYearRevenueRatio, 4),
    message,
  };
}
