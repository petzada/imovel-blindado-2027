import type { LedgerSummary } from "./api/types"
import type { AirbnbParseResult } from "./parsers/airbnb-csv"
import { parseCents, type MonthlyExpenses } from "./fiscal-adapters"

type Row = LedgerSummary["months"][number] & { propertyId?: string }
export type Draft = Record<string, string>
export const fields = {
  iptu: "IPTU", condo: "Condomínio", admin: "Administração adicional",
  utilities: "Contas", cleaner: "Diarista (não dedutível)", linen: "Enxoval (não dedutível)",
}
export const expenseKeys = Object.keys(fields) as (keyof MonthlyExpenses)[]

export function expensesFor(prefix: string, draft: Draft) {
  const amounts: MonthlyExpenses = { iptu: 0, condo: 0, admin: 0, utilities: 0, cleaner: 0, linen: 0 }
  for (const key of expenseKeys) amounts[key] = parseCents(draft[prefix + key] ?? "") ?? 0
  return amounts
}

// A chave do upsert no D1 combina mês, origem e imóvel (inclusive sem vínculo).
export function buildImport(parsed: AirbnbParseResult, links: Map<string, string>, draft: Draft, source: "AIRBNB_CSV" | "BOOKING_CSV" = "AIRBNB_CSV") {
  const groups = new Map<string, Row>()
  for (const r of parsed.reservations) {
    const propertyId = links.get(r.listing) || undefined
    const prefix = r.yearMonth + "/" + (propertyId ?? "") + "/"
    let row = groups.get(prefix)
    if (!row) {
      const e = expensesFor(prefix, draft)
      row = {
        yearMonth: r.yearMonth, propertyId, grossRentCents: 0, cleaningFeeCents: 0,
        platformFeeCents: 0, nightsCount: 0, staysOver90d: 0,
        deductibleExpensesCents: e.iptu + e.condo + e.admin + e.utilities,
        nonDeductibleExpensesCents: e.cleaner + e.linen,
      }
      groups.set(prefix, row)
    }
    row.grossRentCents += r.grossRentCents
    row.cleaningFeeCents += r.cleaningFeeCents
    row.platformFeeCents += r.platformFeeCents
    row.nightsCount += r.nights
    if (r.kind === "RESERVATION" && r.classification === "RESIDENTIAL_LONG") row.staysOver90d++
  }
  const months = Array.from(groups.values())
  const error = months.length > 120 ? "O limite é de 120 registros. Divida o extrato por mês."
    : months.some(row => Object.values(row).some(v => typeof v === "number" && (!Number.isSafeInteger(v) || v < 0)))
      ? "Há totais negativos ou fora do limite. Revise os ajustes por mês e imóvel antes de salvar." : ""
  return { payload: { source, months }, groups, error }
}
