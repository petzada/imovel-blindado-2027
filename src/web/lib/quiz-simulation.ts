import { evaluatePfTrigger, LEGAL_CONSTANTS } from "@imovelblindado/tax-engine"
import type { Answers } from "./quiz"

// Mesmas faixas representativas do contrato de /api/quiz/session.
// Antes do e-mail, só avaliamos o gatilho, sem calcular os valores do resultado.
const counts = new Map([["1_2", 2], ["3", 3], ["4_6", 5], ["7_PLUS", 8], ["ALREADY_PJ", 4]])
const revenues = new Map([["UP_TO_150K", 120000], ["150K_TO_260K", 216000], ["260K_TO_400K", 336000], ["ABOVE_400K", 540000]])

export function quizTrigger(answers: Answers, ipcaFactor: number = LEGAL_CONSTANTS.DEFAULT_IPCA_FACTOR_DEC_2026) {
  const count = counts.get(answers.propertyRange!)!
  const annual = revenues.get(answers.annualRevenueRange!)!
  return evaluatePfTrigger({
    previousYearProperties: count, currentYearProperties: count,
    previousYearRevenue: annual, currentYearRevenue: annual, ipcaFactor,
  })
}
