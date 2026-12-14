import { readFileSync } from "node:fs"
import { parseBookingCsv } from "./parsers/booking-csv"
import { expect, it } from "vitest"
import { buildImport, expensesFor } from "./csv-import"
import { closeMonth } from "./fiscal-adapters"
import { parseAirbnbCsv } from "./parsers/airbnb-csv"

const parsed = parseAirbnbCsv(`Date,Type,Confirmation Code,Start Date,Nights,Guest,Listing,Currency,Amount,Paid Out,Service Fee,Cleaning Fee,Gross earnings
01/15/2027,Reservation,A,01/15/2027,90,John,Loft,BRL,2910.00,,90.00,300.00,3000.00
01/17/2027,Reservation,B,01/17/2027,91,Jane,Studio,BRL,970.00,,30.00,100.00,1000.00`)

it("agrupa por vínculo sem enviar nomes, hóspedes ou despesas em duplicidade", () => {
  const draft = { "2027-01/p/iptu": "50,25", "2027-01/p/cleaner": "80" }
  const links = new Map([["Loft", "p"], ["Studio", "p"]])
  const { payload } = buildImport(parsed, links, draft)
  expect(payload).toEqual({ source: "AIRBNB_CSV", months: [{
    yearMonth: "2027-01", propertyId: "p", grossRentCents: 360000, cleaningFeeCents: 40000,
    platformFeeCents: 12000, nightsCount: 181, staysOver90d: 1,
    deductibleExpensesCents: 5025, nonDeductibleExpensesCents: 8000,
  }] })
  const result = closeMonth(parsed.months[0]!, expensesFor("2027-01/p/", draft), 0)
  expect(result.allowedDeductionsMonthly).toBe(170.25)
  expect(result.auditWarnings).toHaveLength(1)
  links.delete("Studio")
  expect(buildImport(parsed, links, draft).payload.months).toHaveLength(2)
  expect(buildImport(parsed, new Map(), {}).payload.months).toHaveLength(1)
})

it("mantém a origem Booking no envio dos totais mensais e omite os dados das reservas", () => {
  const csv = readFileSync(new URL("./parsers/__fixtures__/booking-ptbr.csv", import.meta.url), "utf8")
  const { payload } = buildImport(parseBookingCsv(csv), new Map(), {}, "BOOKING_CSV")
  expect(payload.source).toBe("BOOKING_CSV")
  expect(payload.months).toMatchObject([
    { yearMonth: "2027-01", grossRentCents: 250000 },
    { yearMonth: "2027-02", grossRentCents: 1380000, staysOver90d: 1 },
  ])
  expect(JSON.stringify(payload)).not.toMatch(/4100293841|Copacabana/)
})
