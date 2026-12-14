// @vitest-environment node
import { expect, it } from "vitest"
import type { PropertyDTO } from "@/lib/api/types"
import { buildDossierData } from "./dossier-data"
import { generateDossierPdf } from "./DossierDocument"

const portfolio: PropertyDTO[] = Array.from({ length: 5 }, (_, i) => ({
  id: String(i), name: "Studio " + i, createdAt: 0, updatedAt: 0,
  rentalType: "SHORT_STAY", ownershipMode: "JOINT_50_50", primarySharePct: 0.5,
  monthlyGrossCents: 1_100_000, monthlyCleaningFeeCents: 100_000,
  monthlyDeductibleCents: 50_000, monthlyNonDeductibleCents: 0,
  monthlyCbsCreditRegularCents: 1000, monthlyCbsCreditSimplesCents: 0, marketValueCents: 0,
}))
const ipca = { referenceMonth: "2026-12", cumulativeFactor: 1.0892 }
const data = buildDossierData(portfolio, ipca, "2027-01-02", { scenario: "STRESSED", otherMonthlyTaxableIncome: 1000 })

it("preserva a fração do titular na capa e simula os imóveis integrais na projeção", () => {
  expect(data.annual).toBe(360000)
  expect(data.trigger.status).toBe("RED")
  expect(data.comparison.year2027.grossRevenueAnnual).toBe(720000)
  expect(data.comparison.scenario).toBe("STRESSED")
  expect(data.comparison.projections.map(p => p.year)).toEqual([2027, 2028, 2029, 2030, 2031, 2032, 2033])
  expect(data.stay.convertedCount).toBe(5)
  expect(data.split?.modeACoOwnership.cpfB.propertiesCount).toBe(5)
  expect(data.markup?.newDailyRate).toBe(378.02)
  expect(JSON.parse(JSON.stringify(data))).toEqual(data)
})

it("omite o exemplo de diária quando não há temporada", () => {
  const result = buildDossierData([{ ...portfolio[0]!, rentalType: "COMMERCIAL" }], ipca, "2027-01-02")
  expect(result.markup).toBeNull()
  expect(result.stay.convertedCount).toBe(0)
})

it("gera um Blob PDF de quatro páginas", async () => {
  const blob = await generateDossierPdf(data)
  expect(blob).toBeInstanceOf(Blob)
  expect(blob.size).toBeGreaterThan(4096)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("%PDF")
  expect(new TextDecoder().decode(bytes).match(/\/Type\s*\/Page\b/g)).toHaveLength(4)
})
