import type {
  CarneLeaoAuditWarning,
  CarneLeaoInput,
  CarneLeaoResult,
} from "../types.js";
import { clampNonNegative, roundCurrency } from "../utils/rounding.js";
import { calcIrpfMensal } from "./irpf-2026.js";

const MALHA_FINA_MESSAGE =
  "Gastos com diarista avulsa, enxoval e mobília não são aceitos pacificamente pela RFB no Carnê-Leão de aluguéis (risco de malha fina).";

/**
 * Calcula o Carnê-Leão mensal da Pessoa Física (DARF 0190 — IN RFB 1.500/2014 art. 31),
 * o IRPF marginal real somado à outra renda tributável e a diferença de Ajuste Anual.
 *
 * Regras aplicadas:
 * - Receita bruta inclui aluguéis/diárias + taxa de limpeza cobrada do hóspede.
 * - Deduções permitidas: apenas IPTU, condomínio, taxa de administração/comissão Airbnb
 *   e contas de consumo (água, luz, gás, internet) suportadas pelo locador.
 * - Gastos com diarista PF, enxoval e reforma/mobília NÃO são deduzidos e geram `auditWarnings`.
 */
export function calculateCarneLeao(input: CarneLeaoInput): CarneLeaoResult {
  const rentGross = clampNonNegative(input.monthlyRentGross);
  const cleaningGross = clampNonNegative(input.monthlyCleaningFeeGross ?? 0);
  const grossRentalRevenueExact = rentGross + cleaningGross;

  const iptu = clampNonNegative(input.monthlyIptu ?? 0);
  const condo = clampNonNegative(input.monthlyCondo ?? 0);
  const platformOrAdmin = clampNonNegative(input.monthlyPlatformOrAdminFee ?? 0);
  const utilities = clampNonNegative(input.monthlyUtilities ?? 0);
  const allowedDeductionsExact = iptu + condo + platformOrAdmin + utilities;

  const cleanerPf = clampNonNegative(input.monthlyCleanerPf ?? 0);
  const linen = clampNonNegative(input.monthlyLinenAndSupplies ?? 0);
  const renovation = clampNonNegative(input.monthlyRenovationFurniture ?? 0);
  const nonDeductibleReportedExact = cleanerPf + linen + renovation;

  const auditWarnings: CarneLeaoAuditWarning[] = [];
  if (cleanerPf > 0) {
    auditWarnings.push({
      code: "CLEANER_PF_NOT_DEDUCTIBLE",
      amountMonthly: roundCurrency(cleanerPf),
      message: MALHA_FINA_MESSAGE,
    });
  }
  if (linen > 0) {
    auditWarnings.push({
      code: "LINEN_NOT_DEDUCTIBLE",
      amountMonthly: roundCurrency(linen),
      message: MALHA_FINA_MESSAGE,
    });
  }
  if (renovation > 0) {
    auditWarnings.push({
      code: "RENOVATION_NOT_DEDUCTIBLE",
      amountMonthly: roundCurrency(renovation),
      message: MALHA_FINA_MESSAGE,
    });
  }

  const rentalTaxableBaseExact = Math.max(
    0,
    grossRentalRevenueExact - allowedDeductionsExact,
  );
  const otherIncomeExact = clampNonNegative(input.otherMonthlyTaxableIncome ?? 0);

  const isolatedDarf0190Monthly = calcIrpfMensal(
    rentalTaxableBaseExact,
    input.irpfOptions,
  );
  const irpfWithoutRentalMonthly = calcIrpfMensal(
    otherIncomeExact,
    input.irpfOptions,
  );
  const irpfWithRentalMonthly = calcIrpfMensal(
    otherIncomeExact + rentalTaxableBaseExact,
    input.irpfOptions,
  );

  const marginalIrpfMonthlyExact = Math.max(
    0,
    irpfWithRentalMonthly - irpfWithoutRentalMonthly,
  );
  const marginalIrpfAnnualExact = marginalIrpfMonthlyExact * 12;
  const isolatedDarf0190AnnualExact = isolatedDarf0190Monthly * 12;
  const annualAdjustmentDifferenceExact =
    marginalIrpfAnnualExact - isolatedDarf0190AnnualExact;

  return {
    grossRentalRevenueMonthly: roundCurrency(grossRentalRevenueExact),
    allowedDeductionsMonthly: roundCurrency(allowedDeductionsExact),
    nonDeductibleReportedMonthly: roundCurrency(nonDeductibleReportedExact),
    rentalTaxableBaseMonthly: roundCurrency(rentalTaxableBaseExact),
    isolatedDarf0190Monthly,
    irpfWithoutRentalMonthly,
    irpfWithRentalMonthly,
    marginalIrpfMonthly: roundCurrency(marginalIrpfMonthlyExact),
    marginalIrpfAnnual: roundCurrency(marginalIrpfAnnualExact),
    isolatedDarf0190Annual: roundCurrency(isolatedDarf0190AnnualExact),
    annualAdjustmentDifference: roundCurrency(annualAdjustmentDifferenceExact),
    auditWarnings,
  };
}
