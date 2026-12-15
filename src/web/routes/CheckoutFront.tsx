import { useState } from "react"
import { useLocation } from "react-router-dom"
import { Check, ShieldCheck } from "lucide-react"
import { Kit } from "@/components/checkout/Kit"
import { Page } from "@/components/checkout/Page"
import { Payment } from "@/components/checkout/Payment"
import { frontTotal } from "@/lib/checkout/state"
import { formatBRL } from "@/lib/format"

type CheckoutLocationState = {
  focus?: string
  summary?: string
  diagnosis?: string
  savings?: string
}

export default function CheckoutFront() {
  const [bump, setBump] = useState(false)
  const { state } = useLocation()
  const quiz = (state ?? null) as CheckoutLocationState | null
  const hasQuizContext = Boolean(quiz?.diagnosis || quiz?.summary || quiz?.focus)

  return (
    <Page
      wide
      hideDiagnosisBanner
      step="Passo 1 de 2 · Confira seu pedido"
      title={
        <>
          Guia Interativo ImóvelBlindado 2027 + <em className="text-[#0D6B53]">Web App Lite.</em>
        </>
      }
    >
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_1.06fr] lg:gap-8">
        <div className="grid gap-4">
          <section className="grid gap-4 rounded-[18px] border border-[#dce3dd] bg-white p-5 shadow-[0_8px_30px_rgb(24_47_37/0.06)] sm:p-6">
            <div className="flex items-baseline justify-between gap-3">
              <div className="grid gap-0.5">
                <h2 className="text-lg font-semibold text-[#111827]">Guia + Web App Lite Vitalício</h2>
                <p className="text-xs text-[#53635e]">6 módulos · até 4 imóveis · acesso vitalício</p>
              </div>
              <strong className="shrink-0 text-xl font-semibold text-[#0F5132]">R$ 97,00</strong>
            </div>

            <hr className="border-[#dce3dd]" />

            {hasQuizContext ? (
              <div className="grid gap-1.5 rounded-xl bg-[#faf9f6] p-3.5 text-sm">
                <p className="text-xs font-semibold tracking-wider text-[#0D6B53] uppercase">
                  Seu cenário para 2027
                </p>
                {quiz?.focus && <strong className="text-[#111827]">{quiz.focus}</strong>}
                {quiz?.summary && <p className="text-xs text-[#53635e]">{quiz.summary}</p>}
                {quiz?.diagnosis && <p className="text-xs leading-relaxed text-[#32433d]">{quiz.diagnosis}</p>}
                {quiz?.savings && <p className="text-xs font-semibold text-[#0F5132]">{quiz.savings}</p>}
              </div>
            ) : (
              <ul className="grid gap-2 text-sm text-[#32433d]">
                {[
                  "6 módulos do guia interativo sobre a Reforma Tributária (LC 214/2025)",
                  "Diagnóstico completo para até 4 imóveis com seus valores reais",
                  "Comparação PF × Holding para 2027 e simulador 90 vs 91+ dias",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#0D6B53]" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}

            <Kit checked={bump} onChange={setBump} />

            <div className="flex items-baseline justify-between gap-2 border-t border-[#dce3dd] pt-3">
              <strong className="text-sm font-semibold text-[#111827]">Total à vista</strong>
              <strong className="text-2xl font-semibold tracking-tight text-[#0F5132]">
                {formatBRL(frontTotal(bump))}
              </strong>
            </div>
          </section>

          <aside className="flex items-start gap-3 rounded-[16px] border border-[#dce3dd] bg-white p-4">
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#e7f2eb] text-[#0D6B53]">
              <ShieldCheck className="size-5" aria-hidden="true" />
            </span>
            <div className="grid gap-0.5">
              <strong className="text-sm font-semibold text-[#111827]">Garantia de 7 dias</strong>
              <p className="text-xs leading-relaxed text-[#53635e]">
                Reembolso integral dentro desse prazo, sem burocracia.
              </p>
            </div>
          </aside>
        </div>

        <section className="grid gap-4 rounded-[18px] border border-[#dce3dd] bg-white p-5 shadow-[0_8px_30px_rgb(24_47_37/0.06)] sm:p-6 lg:sticky lg:top-20">
          <div className="grid gap-1">
            <h2 className="text-lg font-semibold text-[#111827]">Dados e pagamento</h2>
            <p className="text-xs text-[#53635e]">
              Informe seus dados para liberar o acesso imediato no seu e-mail.
            </p>
          </div>
          <Payment bump={bump} />
        </section>
      </div>
    </Page>
  )
}
