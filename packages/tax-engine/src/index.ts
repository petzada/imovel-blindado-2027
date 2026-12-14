import { compareArt487 } from "./modules/art487.js";
import { calculateCarneLeao } from "./modules/carne-leao.js";
import { comparePfVsHolding } from "./modules/holding.js";
import { calculatePropertyIbsCbs } from "./modules/ibs-cbs.js";
import { calculateDailyMarkup } from "./modules/markup.js";
import { evaluatePfTrigger } from "./modules/pf-trigger.js";
import { simulateSpouseSplit } from "./modules/spouse-split.js";
import { simulate90vs91Days } from "./modules/stay-91d.js";
import {
  getIndexedThresholds,
  getIvaRatesForYear,
} from "./tables/tax-tables.js";
import type {
  FullSimulationInput,
  FullSimulationResult,
} from "./types.js";
import { clampNonNegative, roundCurrency } from "./utils/rounding.js";

export const TAX_ENGINE_VERSION = "1.0.0";

// Re-exportações completas de tipos, tabelas, utilitários e módulos
export * from "./types.js";
export * from "./tables/tax-tables.js";
export * from "./utils/rounding.js";
export * from "./modules/pf-trigger.js";
export * from "./modules/ibs-cbs.js";
export * from "./modules/irpf-2026.js";
export * from "./modules/carne-leao.js";
export * from "./modules/holding.js";
export * from "./modules/stay-91d.js";
export * from "./modules/spouse-split.js";
export * from "./modules/markup.js";
export * from "./modules/art487.js";

/**
 * Executa a simulação fiscal completa do portfólio e retorna um objeto 100%
 * serializável em JSON pronto para consumo pela UI React, API Hono e Dossiê PDF.
 */
export function runFullSimulation(
  input: FullSimulationInput,
): FullSimulationResult {
  const referenceYear = input.referenceYear ?? 2027;
  const scenario = input.scenario ?? "BASE";
  const thresholds = getIndexedThresholds(input.ipcaFactor);
  const ratesForReferenceYear = getIvaRatesForYear(referenceYear, scenario);

  const totalMonthlyGross = input.properties.reduce((acc, p) => {
    const rent = clampNonNegative(p.monthlyRentGross);
    const cleaning =
      p.rentalType === "SHORT_STAY"
        ? clampNonNegative(p.monthlyCleaningFeeGross ?? 0)
        : 0;
    return acc + rent + cleaning;
  }, 0);
  const totalAnnualGross = totalMonthlyGross * 12;

  const pfTrigger = evaluatePfTrigger({
    previousYearProperties:
      input.pfTriggerInput?.previousYearProperties ?? input.properties.length,
    previousYearRevenue:
      input.pfTriggerInput?.previousYearRevenue ?? totalAnnualGross,
    currentYearProperties:
      input.pfTriggerInput?.currentYearProperties ?? input.properties.length,
    currentYearRevenue:
      input.pfTriggerInput?.currentYearRevenue ?? totalAnnualGross,
    ipcaFactor: input.ipcaFactor,
  });

  const ibsCbsByProperty = input.properties.map((p) =>
    calculatePropertyIbsCbs({
      year: referenceYear,
      scenario,
      ipcaFactor: input.ipcaFactor,
      rentalType: p.rentalType,
      monthlyRentGross: p.monthlyRentGross,
      monthlyCleaningFeeGross: p.monthlyCleaningFeeGross,
      taxableFraction: p.taxableFraction,
      isTaxpayer: pfTrigger.isPfTaxpayerIbsCbs,
      creditableExpenses: p.creditableExpenses,
      monthlyCreditOverride: p.monthlyIbsCbsCreditOverride,
      simplesCreditRate: input.holdingConfig?.simplesCreditRate,
    }),
  );

  const ibsCbsTotalMonthly = roundCurrency(
    ibsCbsByProperty.reduce((acc, item) => acc + item.netTaxMonthly, 0),
  );
  const ibsCbsTotalAnnual = roundCurrency(ibsCbsTotalMonthly * 12);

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

  const holdingComparison = comparePfVsHolding({
    properties: input.properties,
    otherMonthlyTaxableIncome: input.otherMonthlyTaxableIncome,
    ipcaFactor: input.ipcaFactor,
    scenario,
    pfTriggerOverride: pfTrigger,
    holdingConfig: input.holdingConfig,
    irpfOptions: input.irpfOptions,
  });

  const stay91Simulation = simulate90vs91Days({
    properties: input.properties,
    propertyIdsToConvert: input.stay91Config?.propertyIdsToConvert,
    expectedGrossDiscountRate: input.stay91Config?.expectedGrossDiscountRate,
    expectedOperatingExpenseReductionRate:
      input.stay91Config?.expectedOperatingExpenseReductionRate,
    isIbsCbsTaxpayer: pfTrigger.isPfTaxpayerIbsCbs,
    year: referenceYear,
    scenario,
    ipcaFactor: input.ipcaFactor,
  });

  const spouseSplit = input.spouseSimulation
    ? simulateSpouseSplit({
        properties: input.properties,
        spouseA: {
          otherMonthlyTaxableIncome: input.otherMonthlyTaxableIncome,
          ...input.spouseSimulation.spouseA,
        },
        spouseB: input.spouseSimulation.spouseB,
        year: referenceYear,
        scenario,
        ipcaFactor: input.ipcaFactor,
        irpfOptions: input.irpfOptions,
      })
    : null;

  const dailyMarkup = input.markupInput
    ? calculateDailyMarkup({
        year: referenceYear,
        scenario,
        ...input.markupInput,
      })
    : null;

  const art487 = input.art487Input ? compareArt487(input.art487Input) : null;

  return {
    engineVersion: TAX_ENGINE_VERSION,
    referenceYear,
    scenario,
    thresholds,
    ratesForReferenceYear,
    pfTrigger,
    ibsCbsByProperty,
    ibsCbsTotalMonthly,
    ibsCbsTotalAnnual,
    carneLeao,
    holdingComparison,
    stay91Simulation,
    spouseSplit,
    dailyMarkup,
    art487,
  };
}
