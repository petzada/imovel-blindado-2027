import { comparePfVsHolding, LEGAL_CONSTANTS, calculateCarneLeao, calculatePortfolioIbsCbs, evaluatePfTrigger, roundCurrency, type PropertyIbsCbsInput } from "@imovelblindado/tax-engine"
import type { PropertyInput } from "@imovelblindado/tax-engine"
import type { PropertyDraft, PropertyDTO } from "./api/types"

// Os cenários de titularidade partem do imóvel integral. O motor de
// cônjuges aplica a fração de cada CPF após definir a alocação.
export function toSimulationProperty(p: PropertyDTO): PropertyInput {
  return {
    id: p.id, name: p.name, rentalType: p.rentalType,
    monthlyRentGross: reais(p.monthlyGrossCents),
    monthlyCleaningFeeGross: reais(p.monthlyCleaningFeeCents),
    marketValue: reais(p.marketValueCents),
    // O cadastro só distingue totais por dedutibilidade. Usamos um campo
    // de cada grupo na soma do motor, sem inferir despesas individuais.
    monthlyPlatformOrAdminFee: reais(p.monthlyDeductibleCents),
    monthlyLinenAndSupplies: reais(p.monthlyNonDeductibleCents),
    monthlyIbsCbsCreditOverride: reais(p.monthlyCbsCreditRegularCents + p.monthlyCbsCreditSimplesCents),
  }
}

export { compareArt487, LEGAL_CONSTANTS } from "@imovelblindado/tax-engine"

export const reais = (cents: number) => cents / 100

export function monthlyCredits(properties: PropertyInput[]) {
  return roundCurrency(properties.reduce((sum, p) => sum + (p.monthlyIbsCbsCreditOverride ?? 0), 0))
}

export function rangeUnits(value: number, money: boolean) {
  return money ? value : roundCurrency(value * 100)
}

export function fromRangeUnits(value: number, money: boolean) {
  return money ? value : value / 100
}

export function parseCents(text: string): number | null {
  const value = text.trim()
  if (!value) return 0
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{0,2})?$/.test(value) && !/^\d+\.\d{0,2}$/.test(value)) return null
  const normalized = /\.\d{3}/.test(value) ? value.replaceAll(".", "") : value
  const [whole, fraction = ""] = normalized.split(/[.,]/)
  const cents = Number(whole + fraction.padEnd(2, "0"))
  return Number.isSafeInteger(cents) ? cents : null
}

// Os campos de crédito do contrato já são créditos apurados, não despesas.
export function toIbsCbsInput(p: PropertyDraft, ipcaFactor: number): PropertyIbsCbsInput {
  return {
    year: 2027, ipcaFactor, rentalType: p.rentalType,
    monthlyRentGross: reais(p.monthlyGrossCents),
    monthlyCleaningFeeGross: reais(p.monthlyCleaningFeeCents),
    taxableFraction: p.primarySharePct,
    monthlyCreditOverride: reais(p.monthlyCbsCreditRegularCents + p.monthlyCbsCreditSimplesCents),
  }
}

export function simulatePortfolio(properties: PropertyDraft[], ipcaFactor: number) {
  const inputs = properties.filter(p => p.primarySharePct > 0).map(p => toIbsCbsInput(p, ipcaFactor))
  const bases = calculatePortfolioIbsCbs(inputs)
  // Cenário estático: repetir a base mensal proporcional do motor nos dois anos.
  const annual = roundCurrency(bases.properties.reduce((sum, p) => sum + p.proportionalGrossBase, 0) * 12)
  const trigger = evaluatePfTrigger({
    previousYearProperties: inputs.length, currentYearProperties: inputs.length,
    previousYearRevenue: annual, currentYearRevenue: annual, ipcaFactor,
  })
  const tax = trigger.isPfTaxpayerIbsCbs ? bases :
    calculatePortfolioIbsCbs(inputs.map(input => ({ ...input, isTaxpayer: false })))
  return { trigger, annual, tax, count: inputs.length }
}

export type MonthlyExpenses = Record<"iptu" | "condo" | "admin" | "utilities" | "cleaner" | "linen", number>

export function closeMonth(month: { grossRentCents: number; cleaningFeeCents: number; platformFeeCents: number },
  expenses: MonthlyExpenses, otherIncomeCents: number) {
  return calculateCarneLeao({
    monthlyRentGross: reais(month.grossRentCents),
    monthlyCleaningFeeGross: reais(month.cleaningFeeCents),
    monthlyPlatformOrAdminFee: reais(month.platformFeeCents + expenses.admin),
    monthlyIptu: reais(expenses.iptu),
    monthlyCondo: reais(expenses.condo),
    monthlyUtilities: reais(expenses.utilities),
    monthlyCleanerPf: reais(expenses.cleaner),
    monthlyLinenAndSupplies: reais(expenses.linen),
    otherMonthlyTaxableIncome: reais(otherIncomeCents),
  })
}

export type ExpressInputs = {
  monthlyRevenueCents: number
  propertyCount: number
  rentalType: "SHORT_STAY" | "RESIDENTIAL_LONG"
}

export function simulateExpress({ monthlyRevenueCents, propertyCount, rentalType }: ExpressInputs, ipcaFactor: number = LEGAL_CONSTANTS.DEFAULT_IPCA_FACTOR_DEC_2026) {
  // Distribui centavos indivisíveis entre os primeiros imóveis, preservando o total.
  const share = Math.floor(monthlyRevenueCents / propertyCount)
  const properties = Array.from({ length: propertyCount }, (_, i): PropertyInput => ({
    id: String(i + 1),
    name: "Imóvel " + (i + 1),
    monthlyRentGross: reais(share + Number(i < monthlyRevenueCents % propertyCount)),
    rentalType,
  }))
  return comparePfVsHolding({
    properties, otherMonthlyTaxableIncome: 0, ipcaFactor,
  })
}
