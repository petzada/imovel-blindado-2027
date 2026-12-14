import { runFullSimulation, type FullSimulationInput } from "@tax-engine/index"
import type { Ipca, PropertyDTO } from "@/lib/api/types"
import { monthlyCredits, simulatePortfolio, toSimulationProperty } from "@/lib/fiscal-adapters"

export type DossierOptions = Partial<Pick<FullSimulationInput, "scenario" | "holdingConfig" | "otherMonthlyTaxableIncome">>
export type DossierData = ReturnType<typeof buildDossierData>

export function buildDossierData(portfolio: PropertyDTO[], ipca: Pick<Ipca, "referenceMonth" | "cumulativeFactor">,
  generatedOn: string, options: DossierOptions = {}) {
  const properties = portfolio.map(toSimulationProperty)
  const { annual, count, trigger } = simulatePortfolio(portfolio, ipca.cumulativeFactor)
  const otherMonthlyTaxableIncome = options.otherMonthlyTaxableIncome ?? 0
  const holdingConfig = { pjMonthlyIbsCbsCreditOverride: monthlyCredits(properties), ...options.holdingConfig }
  // A capa segue as frações do painel. A projeção compara a carteira integral, como em PF × Holding.
  const result = runFullSimulation({
    properties, ipcaFactor: ipca.cumulativeFactor, otherMonthlyTaxableIncome, holdingConfig,
    scenario: options.scenario, spouseSimulation: { spouseB: { otherMonthlyTaxableIncome: 0 } },
    // Preço por noite não é persistido. Exemplo identificado como tal no documento.
    markupInput: properties.some(p => p.rentalType === "SHORT_STAY") ? {
      currentDailyRate: 350, platformFeeRate: 0.15,
      effectiveIbsCbsRate: trigger.isPfTaxpayerIbsCbs ? undefined : 0,
    } : undefined,
  })
  return {
    generatedOn, referenceMonth: ipca.referenceMonth, factor: ipca.cumulativeFactor,
    annual, count, trigger, portfolioSize: properties.length, missingValue: properties.some(p => !p.marketValue),
    otherMonthlyTaxableIncome, credits: holdingConfig.pjMonthlyIbsCbsCreditOverride,
    engineVersion: result.engineVersion, scenario: result.scenario, comparison: result.holdingComparison,
    stay: result.stay91Simulation, split: result.spouseSplit, markup: result.dailyMarkup,
  }
}
