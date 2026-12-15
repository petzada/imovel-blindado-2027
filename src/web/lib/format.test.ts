import { expect, it } from "vitest"
import { formatBRL, formatMonth, formatPercent } from "./format"

it("usa os separadores de milhares, centavos, percentuais e mês brasileiros", () => {
  expect(formatBRL(12345.67)).toMatch(/^R\$\s12\.345,67$/)
  expect(formatBRL(0)).toMatch(/^R\$\s0,00$/)
  expect(formatPercent(.0365)).toBe("3,65%")
  expect(formatMonth("2026-11")).toBe("11/2026")
})
