import type {
  PropertyInput,
  Simulate90vs91DaysInput,
  Simulate90vs91DaysResult,
  Stay91PropertyComparison,
} from "../types.js";
import {
  clampFraction,
  clampNonNegative,
  roundCurrency,
  roundRate,
} from "../utils/rounding.js";
import { calculatePropertyIbsCbs } from "./ibs-cbs.js";

function getDeductibleExpenses(property: PropertyInput): number {
  return (
    clampNonNegative(property.monthlyIptu ?? 0) +
    clampNonNegative(property.monthlyCondo ?? 0) +
    clampNonNegative(property.monthlyPlatformOrAdminFee ?? 0) +
    clampNonNegative(property.monthlyUtilities ?? 0)
  );
}

function getTotalOperatingExpenses(property: PropertyInput): number {
  return (
    getDeductibleExpenses(property) +
    clampNonNegative(property.monthlyCleanerPf ?? 0) +
    clampNonNegative(property.monthlyLinenAndSupplies ?? 0) +
    clampNonNegative(property.monthlyRenovationFurniture ?? 0)
  );
}

/**
 * Calcula o caixa líquido mensal de um imóvel em regime de longa duração (> 90 dias)
 * para um dado fator de desconto sobre a receita bruta original.
 */
function computeLongTermNetCash(params: {
  property: PropertyInput;
  shortGross: number;
  discountRate: number;
  opExReductionRate: number;
  marginalIncomeTaxRate: number;
  isIbsCbsTaxpayer: boolean;
  year: number;
  scenario: "CONSERVATIVE" | "BASE" | "STRESSED";
  ipcaFactor: number;
}): { longGross: number; longIbsCbs: number; longNetCash: number } {
  const longGross = params.shortGross * (1 - params.discountRate);
  const longOpEx = getTotalOperatingExpenses(params.property) * (1 - params.opExReductionRate);
  const longDeductible = getDeductibleExpenses(params.property) * (1 - params.opExReductionRate);

  const ibsRes = calculatePropertyIbsCbs({
    year: params.year,
    scenario: params.scenario,
    ipcaFactor: params.ipcaFactor,
    rentalType: "RESIDENTIAL_LONG",
    monthlyRentGross: longGross,
    monthlyCleaningFeeGross: 0,
    taxableFraction: params.property.taxableFraction,
    isTaxpayer: params.isIbsCbsTaxpayer,
    creditableExpenses: params.property.creditableExpenses,
    monthlyCreditOverride: params.property.monthlyIbsCbsCreditOverride,
  });

  const irTax = Math.max(0, longGross - longDeductible) * params.marginalIncomeTaxRate;
  const longNetCash = longGross - longOpEx - ibsRes.netTaxMonthly - irTax;

  return {
    longGross,
    longIbsCbs: ibsRes.netTaxMonthly,
    longNetCash,
  };
}

/**
 * Encontra via busca binária o desconto percentual máximo (`d* ∈ [0, 1]`) que o
 * proprietário pode conceder ao migrar para > 90 dias mantendo o mesmo caixa líquido.
 */
function findIndifferenceDiscountRate(
  targetNetCash: number,
  evalNetCashAtDiscount: (discount: number) => number,
): number {
  const netAtZero = evalNetCashAtDiscount(0);
  if (netAtZero <= targetNetCash) {
    return 0;
  }

  let low = 0;
  let high = 1;
  for (let i = 0; i < 42; i++) {
    const mid = (low + high) / 2;
    if (evalNetCashAtDiscount(mid) >= targetNetCash) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return roundRate(low, 6);
}

/**
 * Simulador "Hack dos 91 Dias" (Short-Stay <= 90d vs. Residencial Média/Longa Duração > 90d).
 *
 * Calcula a redução de CBS/IBS (de 60% para 30% da alíquota padrão + Redutor Social de
 * R$ 600 × IPCA por imóvel) e o **Ponto de Indiferença** em % de desconto na receita bruta.
 */
export function simulate90vs91Days(
  input: Simulate90vs91DaysInput,
): Simulate90vs91DaysResult {
  const year = input.year ?? 2027;
  const scenario = input.scenario ?? "BASE";
  const isIbsCbsTaxpayer = input.isIbsCbsTaxpayer ?? true;
  const expectedDiscount = clampFraction(input.expectedGrossDiscountRate ?? 0);
  const opExReduction = clampFraction(input.expectedOperatingExpenseReductionRate ?? 0);
  const marginalIncomeTaxRate = clampFraction(input.marginalIncomeTaxRate ?? 0.275);

  const selectedIds = input.propertyIdsToConvert
    ? new Set(input.propertyIdsToConvert)
    : null;

  const targetProperties = input.properties.filter((p) => {
    if (selectedIds) {
      return selectedIds.has(p.id);
    }
    return p.rentalType === "SHORT_STAY";
  });

  const perProperty: Stay91PropertyComparison[] = [];

  for (const property of targetProperties) {
    const shortGross =
      clampNonNegative(property.monthlyRentGross) +
      clampNonNegative(property.monthlyCleaningFeeGross ?? 0);

    const shortIbsRes = calculatePropertyIbsCbs({
      year,
      scenario,
      ipcaFactor: input.ipcaFactor,
      rentalType: "SHORT_STAY",
      monthlyRentGross: property.monthlyRentGross,
      monthlyCleaningFeeGross: property.monthlyCleaningFeeGross,
      taxableFraction: property.taxableFraction,
      isTaxpayer: isIbsCbsTaxpayer,
      creditableExpenses: property.creditableExpenses,
      monthlyCreditOverride: property.monthlyIbsCbsCreditOverride,
    });

    const shortOpEx = getTotalOperatingExpenses(property);
    const shortDeductible = getDeductibleExpenses(property);
    const shortIr = Math.max(0, shortGross - shortDeductible) * marginalIncomeTaxRate;
    const shortNetCash = shortGross - shortOpEx - shortIbsRes.netTaxMonthly - shortIr;

    const longRes = computeLongTermNetCash({
      property,
      shortGross,
      discountRate: expectedDiscount,
      opExReductionRate: opExReduction,
      marginalIncomeTaxRate,
      isIbsCbsTaxpayer,
      year,
      scenario,
      ipcaFactor: input.ipcaFactor,
    });

    const indifferenceDiscountRate =
      shortGross > 0
        ? findIndifferenceDiscountRate(shortNetCash, (d) =>
            computeLongTermNetCash({
              property,
              shortGross,
              discountRate: d,
              opExReductionRate: opExReduction,
              marginalIncomeTaxRate,
              isIbsCbsTaxpayer,
              year,
              scenario,
              ipcaFactor: input.ipcaFactor,
            }).longNetCash,
          )
        : 0;

    perProperty.push({
      propertyId: property.id,
      propertyName: property.name,
      shortStayGrossMonthly: roundCurrency(shortGross),
      longTermGrossMonthly: roundCurrency(longRes.longGross),
      shortStayIbsCbsMonthly: shortIbsRes.netTaxMonthly,
      longTermIbsCbsMonthly: longRes.longIbsCbs,
      ibsCbsMonthlySavings: roundCurrency(
        shortIbsRes.netTaxMonthly - longRes.longIbsCbs,
      ),
      shortStayNetCashMonthly: roundCurrency(shortNetCash),
      longTermNetCashMonthly: roundCurrency(longRes.longNetCash),
      netCashDifferenceMonthly: roundCurrency(longRes.longNetCash - shortNetCash),
      indifferenceDiscountRate,
    });
  }

  const totalShortStayIbsCbsMonthly = roundCurrency(
    perProperty.reduce((acc, p) => acc + p.shortStayIbsCbsMonthly, 0),
  );
  const totalLongTermIbsCbsMonthly = roundCurrency(
    perProperty.reduce((acc, p) => acc + p.longTermIbsCbsMonthly, 0),
  );
  const totalIbsCbsMonthlySavings = roundCurrency(
    totalShortStayIbsCbsMonthly - totalLongTermIbsCbsMonthly,
  );
  const totalIbsCbsAnnualSavings = roundCurrency(totalIbsCbsMonthlySavings * 12);

  const totalShortStayNetCashMonthly = roundCurrency(
    perProperty.reduce((acc, p) => acc + p.shortStayNetCashMonthly, 0),
  );
  const totalLongTermNetCashMonthly = roundCurrency(
    perProperty.reduce((acc, p) => acc + p.longTermNetCashMonthly, 0),
  );
  const totalNetCashDifferenceMonthly = roundCurrency(
    totalLongTermNetCashMonthly - totalShortStayNetCashMonthly,
  );

  // Ponto de indiferença consolidado do conjunto convertido
  const totalShortGross = perProperty.reduce(
    (acc, p) => acc + p.shortStayGrossMonthly,
    0,
  );
  const portfolioIndifferenceDiscountRate =
    totalShortGross > 0 && targetProperties.length > 0
      ? findIndifferenceDiscountRate(totalShortStayNetCashMonthly, (d) =>
          targetProperties.reduce((acc, prop) => {
            const sg =
              clampNonNegative(prop.monthlyRentGross) +
              clampNonNegative(prop.monthlyCleaningFeeGross ?? 0);
            return (
              acc +
              computeLongTermNetCash({
                property: prop,
                shortGross: sg,
                discountRate: d,
                opExReductionRate: opExReduction,
                marginalIncomeTaxRate,
                isIbsCbsTaxpayer,
                year,
                scenario,
                ipcaFactor: input.ipcaFactor,
              }).longNetCash
            );
          }, 0),
        )
      : 0;

  return {
    year,
    scenario,
    convertedCount: perProperty.length,
    totalShortStayIbsCbsMonthly,
    totalLongTermIbsCbsMonthly,
    totalIbsCbsMonthlySavings,
    totalIbsCbsAnnualSavings,
    totalShortStayNetCashMonthly,
    totalLongTermNetCashMonthly,
    totalNetCashDifferenceMonthly,
    portfolioIndifferenceDiscountRate,
    perProperty,
  };
}
