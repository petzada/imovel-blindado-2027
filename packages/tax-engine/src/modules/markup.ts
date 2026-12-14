import { getIvaRatesForYear } from "../tables/tax-tables.js";
import type { DailyMarkupInput, DailyMarkupResult } from "../types.js";
import {
  clampFraction,
  clampNonNegative,
  roundCurrency,
  roundRate,
} from "../utils/rounding.js";

/**
 * Calculadora de Markup de Diária (Doc 01 §2.5.3).
 *
 * Calcula a nova diária mínima necessária para manter o mesmo lucro líquido por diária
 * após a incidência de CBS/IBS (e opcionalmente o efeito do IR marginal quando CBS/IBS
 * não é dedutível da base do IR):
 *
 * - Sem IR marginal (`ir = 0`): `NovaDiaria = DiariaAtual * (1 - p) / (1 - p - t)`
 * - Com IR marginal (`ir > 0`): `NovaDiaria = DiariaAtual * (1 - p) * (1 - ir) / ((1 - p) * (1 - ir) - t)`
 *
 * @throws {RangeError} Se as alíquotas informadas tornarem o denominador `<= 0`.
 */
export function calculateDailyMarkup(input: DailyMarkupInput): DailyMarkupResult {
  const currentDailyRate = clampNonNegative(input.currentDailyRate);
  const platformFeeRate = clampFraction(input.platformFeeRate);
  const marginalIncomeTaxRate = clampFraction(input.marginalIncomeTaxRate ?? 0);

  const year = input.year ?? 2027;
  const scenario = input.scenario ?? "BASE";
  const rentalType = input.rentalType ?? "SHORT_STAY";

  let effectiveIbsCbsRate: number;
  if (input.effectiveIbsCbsRate !== undefined) {
    effectiveIbsCbsRate = clampNonNegative(input.effectiveIbsCbsRate);
  } else {
    const rates = getIvaRatesForYear(year, scenario);
    effectiveIbsCbsRate =
      rentalType === "SHORT_STAY"
        ? rates.shortStayEffectiveRate
        : rates.longTermEffectiveRate;
  }

  const netRetentionFactor = (1 - platformFeeRate) * (1 - marginalIncomeTaxRate);
  const denominator = netRetentionFactor - effectiveIbsCbsRate;

  if (denominator <= 0) {
    throw new RangeError(
      `Combinação inviável de taxa de plataforma (${platformFeeRate}), IR marginal (${marginalIncomeTaxRate}) e CBS/IBS (${effectiveIbsCbsRate}): denominador <= 0.`,
    );
  }

  const baselineNetPerDailyExact = currentDailyRate * netRetentionFactor;
  const newDailyRateExact =
    currentDailyRate > 0 ? baselineNetPerDailyExact / denominator : 0;
  const absoluteIncreaseExact = Math.max(0, newDailyRateExact - currentDailyRate);
  const percentageIncreaseExact =
    currentDailyRate > 0 ? absoluteIncreaseExact / currentDailyRate : 0;

  return {
    currentDailyRate: roundCurrency(currentDailyRate),
    platformFeeRate: roundRate(platformFeeRate, 6),
    effectiveIbsCbsRate: roundRate(effectiveIbsCbsRate, 6),
    marginalIncomeTaxRate: roundRate(marginalIncomeTaxRate, 6),
    baselineNetPerDaily: roundCurrency(baselineNetPerDailyExact),
    newDailyRate: roundCurrency(newDailyRateExact),
    absoluteIncrease: roundCurrency(absoluteIncreaseExact),
    percentageIncreaseRate: roundRate(percentageIncreaseExact, 6),
  };
}
