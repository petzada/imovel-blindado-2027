import { renderToStaticMarkup } from "react-dom/server"
import { MemoryRouter } from "react-router-dom"
import { expect, it } from "vitest"
import type { Diagnosis } from "@/lib/quiz"
import { DiagnosisStage } from "./QuizFlow"

const sampleDiagnosis: Diagnosis = {
  ipcaReferenceMonth: "2026-04",
  ipcaFactor: 1.095,
  assumedInputs: {
    propertyCount: 5,
    alreadyUsesPj: false,
    annualRevenueBrl: 336000,
    monthlyRevenueBrl: 28000,
    rentalProfile: "SHORT_STAY",
    otherMonthlyIncomeBrl: 12000,
  },
  pfTrigger: {
    status: "RED",
    isPfTaxpayerIbsCbs: true,
    thresholdRevenueAnnual: 262800,
    surgeThresholdRevenueAnnual: 315360,
    socialReducerMonthly: 657,
    message: "Gatilho da LC 214/2025 atingido: PF acima de 3 imóveis e acima do teto corrigido pelo IPCA.",
  },
  estimatedIbsCbs: {
    year2027Annual: 21168,
    year2033Annual: 55440,
    effectiveRate2027: 0.063,
    effectiveRate2033: 0.165,
  },
  pfVsHolding: {
    year2027: {
      pfTotalAnnual: 112560,
      holdingTotalAnnual: 52340,
      annualSavingsWithHolding: 60220,
    },
    year2033: {
      pfTotalAnnual: 146832,
      holdingTotalAnnual: 86612,
      annualSavingsWithHolding: 60220,
    },
    yearlyProjection: [
      { year: 2027, pfIbsCbsAnnual: 21168, holdingIbsCbsAnnual: 21168, pfTotalAnnual: 112560, holdingTotalAnnual: 52340 },
      { year: 2033, pfIbsCbsAnnual: 55440, holdingIbsCbsAnnual: 55440, pfTotalAnnual: 146832, holdingTotalAnnual: 86612 },
    ],
  },
  recommendation: {
    verdict: "HOLDING_LIKELY_FAVORABLE",
    headline: "Holding patrimonial tende a economizar significativamente em 2027.",
    summary: "Na sua faixa estimada, o impacto combinado de IRPF e IBS/CBS torna o estudo societário prioritário.",
    highlights: ["Mais de 3 imóveis e receita acima do teto IPCA."],
  },
}

it("entrega o diagnóstico completo R1 -> R2 -> R3 sem blur e sem pedir e-mail", () => {
  const answers = {
    propertyRange: "4_6",
    annualRevenueRange: "260K_TO_400K",
    rentalProfile: "SHORT_STAY",
    otherIncomeRange: "ABOVE_7350",
    declarationStatus: "NOT_STRUCTURED",
  }

  const r1 = renderToStaticMarkup(
    <MemoryRouter>
      <DiagnosisStage stage="r1" data={sampleDiagnosis} answers={answers} onNext={() => {}} />
    </MemoryRouter>,
  )
  expect(r1).toContain("Seu diagnóstico · 1 de 3")
  expect(r1).toContain("21.168")
  expect(r1).toContain("55.440")
  expect(r1).toContain("6,30%")
  expect(r1).toContain("16,50%")
  expect(r1).not.toContain("blur-sm")
  expect(r1).not.toContain('type="email"')

  const r2 = renderToStaticMarkup(
    <MemoryRouter>
      <DiagnosisStage stage="r2" data={sampleDiagnosis} answers={answers} onNext={() => {}} />
    </MemoryRouter>,
  )
  expect(r2).toContain("Onde sua margem")
  expect(r2).toContain("60.220")
  expect(r2).not.toContain('type="email"')

  const r3 = renderToStaticMarkup(
    <MemoryRouter>
      <DiagnosisStage stage="r3" data={sampleDiagnosis} answers={answers} onNext={() => {}} />
    </MemoryRouter>,
  )
  expect(r3).toContain("Teste o prazo de um imóvel")
  expect(r3).toContain("R$ 97")
  expect(r3).toContain('href="/checkout"')
  expect(r3).not.toContain('type="email"')
})
