import { describe, expect, it } from "vitest"
import { comparePfVsHolding, simulateSpouseSplit, simulate90vs91Days, calculateDailyMarkup } from "@tax-engine/index"
import { parseCents, reais, simulatePortfolio, toIbsCbsInput, toSimulationProperty } from "./fiscal-adapters"
import type { PropertyDraft } from "./api/types"

const property: PropertyDraft = {
  name: "Studio", rentalType: "SHORT_STAY", ownershipMode: "INDIVIDUAL_PRIMARY",
  primarySharePct: 1, monthlyGrossCents: 490_000, monthlyCleaningFeeCents: 10_000,
  monthlyDeductibleCents: 5000, monthlyNonDeductibleCents: 1000,
  monthlyCbsCreditRegularCents: 101, monthlyCbsCreditSimplesCents: 202, marketValueCents: 0,
}

describe("adaptadores fiscais", () => {
  const ipcaFactor = 1.0892
  const dto = { ...property, id: "1", createdAt: 0, updatedAt: 0 }

  it("preserva valores integrais, inclusive em copropriedade, antes da alocação por CPF", () => {
    expect(toSimulationProperty({ ...dto, primarySharePct: 0.5, ownershipMode: "JOINT_50_50" })).toMatchObject({
      id: "1", name: "Studio", monthlyRentGross: 4900, monthlyCleaningFeeGross: 100,
      monthlyPlatformOrAdminFee: 50, monthlyLinenAndSupplies: 10, monthlyIbsCbsCreditOverride: 3.03,
    })
  })

  it("reproduz os custos anuais e a transição dos três studios do caso 1", () => {
    const properties = Array.from({ length: 3 }, (_, i) => toSimulationProperty({
      ...dto, id: String(i), monthlyGrossCents: 800000, monthlyCleaningFeeCents: 100000,
      monthlyDeductibleCents: 250000, marketValueCents: 40000000,
    }))
    const result = comparePfVsHolding({ properties, ipcaFactor, otherMonthlyTaxableIncome: 0,
      holdingConfig: { pjMonthlyIbsCbsCreditOverride: 250 } })
    expect(result.year2027.pf.totalCostAnnual).toBe(53445.24)
    expect(result.year2027.holding.totalCostAnnual).toBe(49495.2)
    expect(result.transitionCosts.totalTransitionCost).toBe(51500)
    expect(result.projections).toHaveLength(7)
  })

  it("compara os cinco imóveis do caso 2 e restringe a conversão aos IDs escolhidos", () => {
    const properties = Array.from({ length: 5 }, (_, i) => toSimulationProperty({
      ...dto, id: String(i), monthlyGrossCents: 700000, monthlyCleaningFeeCents: 0,
      monthlyDeductibleCents: 180000, monthlyCbsCreditRegularCents: 8000, monthlyCbsCreditSimplesCents: 0,
    }))
    const result = comparePfVsHolding({ properties, ipcaFactor, otherMonthlyTaxableIncome: 15000 })
    expect(result.year2027.annualSavingsWithHolding).toBe(46344)
    const stay = simulate90vs91Days({ properties, ipcaFactor, propertyIdsToConvert: ["1", "3"] })
    expect(stay.convertedCount).toBe(2)
    expect(stay.totalIbsCbsMonthlySavings).toBeGreaterThan(0)
  })

  it("divide a receita uma única vez no caso 4A", () => {
    const properties = Array.from({ length: 4 }, (_, i) => toSimulationProperty({
      ...dto, id: String(i), primarySharePct: 0.5, ownershipMode: "JOINT_50_50",
      monthlyGrossCents: 740000, monthlyCbsCreditRegularCents: 0, monthlyCbsCreditSimplesCents: 0,
    }))
    const profile = { otherMonthlyTaxableIncome: 0 }
    const result = simulateSpouseSplit({ properties, ipcaFactor, spouseA: profile, spouseB: profile })
    expect(result.modeACoOwnership.cpfA.annualGrossRevenue).toBe(180000)
    expect(result.modeACoOwnership.cpfB.propertiesCount).toBe(4)
    expect(result.modeACoOwnership.ibsCbsAnnualSavingsVsBaseline).toBe(22680)
  })

  it("envia a diária em reais e aplica a taxa de plataforma em fração", () => {
    const currentDailyRate = reais(parseCents("350,00")!)
    expect(calculateDailyMarkup({ currentDailyRate, platformFeeRate: 0.15 }).newDailyRate).toBe(378.02)
  })

  it("preserva centavos e aceita entrada pt-BR", () => {
    expect(parseCents("1.234.567,89")).toBe(123456789)
    expect(parseCents("0,07")).toBe(7)
    expect(parseCents("12.5")).toBe(1250)
    expect(parseCents("")).toBe(0)
    expect(reais(12345)).toBe(123.45)
    for (const raw of ["-1", "1,235", "abc", "1.2.3", "9".repeat(20)]) expect(parseCents(raw)).toBeNull()
  })

  it("envia aluguel, limpeza e créditos apurados ao motor em reais", () => {
    expect(toIbsCbsInput(property, 1.04)).toMatchObject({
      monthlyRentGross: 4900, monthlyCleaningFeeGross: 100, monthlyCreditOverride: 3.03,
      year: 2027, ipcaFactor: 1.04, taxableFraction: 1,
    })
  })

  it("respeita o teto exato, o IPCA e a passagem para contribuinte", () => {
    const four = [property, property, property, property]
    const exact = simulatePortfolio(four, 1)
    expect(exact.annual).toBe(240000)
    expect(exact.trigger.status).toBe("YELLOW")
    expect(exact.tax.totalNetTaxAnnual).toBe(0)
    const above = [...four.slice(1), { ...property, monthlyGrossCents: 490001 }]
    expect(simulatePortfolio(above, 1).trigger.status).toBe("RED")
    expect(simulatePortfolio(above, 1).tax.totalNetTaxAnnual).toBeGreaterThan(0)
    expect(simulatePortfolio(above, 1.05).trigger.isPfTaxpayerIbsCbs).toBe(false)
  })

  it("considera apenas a fração do titular e ignora limpeza de contratos longos", () => {
    const result = simulatePortfolio([
      { ...property, ownershipMode: "JOINT_50_50", primarySharePct: 0.5 },
      { ...property, ownershipMode: "INDIVIDUAL_SPOUSE", primarySharePct: 0 },
      { ...property, rentalType: "RESIDENTIAL_LONG" },
    ], 1)
    expect(result.count).toBe(2)
    expect(result.annual).toBe(88800)
    expect(result.trigger.status).toBe("GREEN")
  })
})
