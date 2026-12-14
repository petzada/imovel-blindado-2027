import {
  LEGAL_CONSTANTS,
  getIndexedThresholds,
  getIvaRatesForYear,
} from "../tables/tax-tables.js";
import type {
  Art487Input,
  Art487Result,
  Art487Verdict,
  Art487YearlyDetail,
} from "../types.js";
import { clampNonNegative, roundCurrency, roundRate } from "../utils/rounding.js";

interface ParsedIsoDate {
  year: number;
  month: number;
  day: number;
}

/**
 * Faz o parse determinístico de data `YYYY-MM-DD` sem depender de `Date` / fuso horário.
 */
function parseIsoDate(dateStr: string): ParsedIsoDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day };
}

/**
 * Compara o regime opcional irretratável do Art. 487 da LC 214/2025 (3,65% sobre
 * a receita bruta, sem créditos e sem redutor social) contra o Regime Regular
 * (3,15% em 2027–2028 subindo até 8,25% em 2033+, com redutor social para residencial
 * e créditos) até o vencimento do contrato.
 */
export function compareArt487(input: Art487Input): Art487Result {
  const scenario = input.scenario ?? "BASE";
  const monthlyRent = clampNonNegative(input.monthlyRent);
  const monthlyRegularCredits = clampNonNegative(input.monthlyRegularCredits ?? 0);
  const start = parseIsoDate(input.contractStartDate);
  const end = parseIsoDate(input.contractEndDate);

  const isStartBeforeCutoff =
    start !== null && input.contractStartDate < LEGAL_CONSTANTS.ART487_CONTRACT_CUTOFF_DATE;
  const isRegistered = input.isRegisteredBeforeDeadline ?? true;
  const isEligible = isStartBeforeCutoff && isRegistered && end !== null && end.year >= 2027;

  if (!end || end.year < 2027 || monthlyRent === 0) {
    return {
      isEligible: false,
      totalMonthsEvaluated: 0,
      art487MonthlyTax: 0,
      art487TotalTax: 0,
      regularAverageMonthlyTax: 0,
      regularTotalTax: 0,
      netSavingsWithArt487: 0,
      art487CostDiffRate: 0,
      verdict: "INELIGIBLE",
      warningMessage:
        "Contrato inelegível ou encerrado antes da vigência da CBS/IBS em 01/01/2027.",
      yearlyBreakdown: [],
    };
  }

  const thresholds = getIndexedThresholds(input.ipcaFactor);
  const exactSocialReducer =
    input.rentalType === "RESIDENTIAL_LONG"
      ? LEGAL_CONSTANTS.SOCIAL_REDUCER_MONTHLY_BASE * thresholds.ipcaFactor
      : 0;
  const regularNetBaseExact = Math.max(0, monthlyRent - exactSocialReducer);
  const art487MonthlyExact = monthlyRent * LEGAL_CONSTANTS.ART487_TRANSITION_RATE;

  const yearlyBreakdown: Art487YearlyDetail[] = [];
  let totalMonths = 0;
  let art487TotalExact = 0;
  let regularTotalExact = 0;

  for (let year = 2027; year <= end.year; year++) {
    const monthsInYear = year < end.year ? 12 : end.month;
    if (monthsInYear <= 0) {
      continue;
    }

    const rates = getIvaRatesForYear(year, scenario);
    const regularMonthlyExact = Math.max(
      0,
      regularNetBaseExact * rates.longTermEffectiveRate - monthlyRegularCredits,
    );

    const art487AnnualExact = art487MonthlyExact * monthsInYear;
    const regularAnnualExact = regularMonthlyExact * monthsInYear;

    totalMonths += monthsInYear;
    art487TotalExact += art487AnnualExact;
    regularTotalExact += regularAnnualExact;

    yearlyBreakdown.push({
      year,
      monthsInYear,
      art487Monthly: roundCurrency(art487MonthlyExact),
      art487Annual: roundCurrency(art487AnnualExact),
      regularEffectiveRate: rates.longTermEffectiveRate,
      regularMonthly: roundCurrency(regularMonthlyExact),
      regularAnnual: roundCurrency(regularAnnualExact),
      art487SavingsInYear: roundCurrency(regularAnnualExact - art487AnnualExact),
    });
  }

  const netSavingsExact = regularTotalExact - art487TotalExact;
  const art487CostDiffRate =
    regularTotalExact > 0
      ? roundRate((art487TotalExact - regularTotalExact) / regularTotalExact, 6)
      : 0;

  let verdict: Art487Verdict;
  let warningMessage: string;

  if (!isEligible) {
    verdict = "INELIGIBLE";
    warningMessage =
      "Contrato não elegível ao Art. 487 (exige contrato de prazo determinado assinado antes de 16/01/2025 e requisitos formais de registro).";
  } else if (netSavingsExact <= 0 || end.year <= 2029) {
    verdict = "AVOID_ART487";
    warningMessage =
      "NÃO clique em 3,65% na sua 1ª NFS-e — você pagará mais caro de forma irretratável!";
  } else {
    verdict = "CONSIDER_ART487";
    warningMessage =
      "AVALIAR ADESÃO ao Art. 487: a economia acumulada até o fim do contrato supera o Regime Regular (valide se os créditos de reforma/manutenção são baixos e a regularidade do registro).";
  }

  return {
    isEligible,
    totalMonthsEvaluated: totalMonths,
    art487MonthlyTax: roundCurrency(art487MonthlyExact),
    art487TotalTax: roundCurrency(art487TotalExact),
    regularAverageMonthlyTax:
      totalMonths > 0 ? roundCurrency(regularTotalExact / totalMonths) : 0,
    regularTotalTax: roundCurrency(regularTotalExact),
    netSavingsWithArt487: roundCurrency(netSavingsExact),
    art487CostDiffRate,
    verdict,
    warningMessage,
    yearlyBreakdown,
  };
}
