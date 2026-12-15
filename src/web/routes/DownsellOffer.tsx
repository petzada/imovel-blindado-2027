import { useState } from "react"
import { Page } from "@/components/checkout/Page"
import { Payment } from "@/components/checkout/Payment"
import type { Plan } from "@/lib/api/billing"

export default function DownsellOffer() {
  const [plan, setPlan] = useState<Plan>("PRO_SEMI_197")

  return (
    <Page
      step="ImóvelBlindado PRO · Outros períodos"
      title={
        <>
          Entendido — R$ 297,00 de uma vez pode parecer puxado{" "}
          <em className="text-[#0D6B53]">antes de testar o painel.</em>
        </>
      }
    >
      <section className="grid gap-5 rounded-[18px] border border-[#dce3dd] bg-white p-5 shadow-[0_8px_30px_rgb(24_47_37/0.06)] sm:p-6">
        <Payment plan={plan} decline={{ url: "/app", text: "Não obrigado, entrar agora na minha conta Lite." }}>
          <fieldset className="grid gap-3">
            <legend className="mb-3 text-sm text-[#32433d]">
              Experimente o <strong className="text-[#111827]">ImóvelBlindado PRO completo</strong> sem compromisso anual:
            </legend>
            {(["PRO_SEMI_197", "PRO_MONTHLY_39"] as const).map((id) => (
              <label
                key={id}
                className="flex cursor-pointer items-start gap-3 rounded-[14px] border border-[#dce3dd] bg-[#faf9f6] p-4 text-sm transition-colors has-checked:border-[#935218] has-checked:bg-[#fffbf4]"
              >
                <input
                  type="radio"
                  className="mt-1 size-5 shrink-0 accent-[#935218]"
                  name="plan"
                  checked={plan === id}
                  onChange={() => setPlan(id)}
                />
                {id === "PRO_SEMI_197" ? (
                  <span className="leading-relaxed text-[#32433d]">
                    <span className="mr-2 inline-block rounded-full bg-[#fff3e3] px-2 py-0.5 text-[11px] font-semibold text-[#935218]">
                      Mais escolhida
                    </span>
                    <strong className="text-[#111827]">Plano Semestral por R$ 197,00</strong> (6 meses completos cobrindo toda a virada de jan–jun/2027 + declaração de IRPF)
                  </span>
                ) : (
                  <span className="leading-relaxed text-[#32433d]">
                    <strong className="text-[#111827]">Plano Mensal por R$ 39,00/mês</strong> (Cartão, Pix avulso ou Pix Automático)
                  </span>
                )}
              </label>
            ))}
          </fieldset>
        </Payment>
      </section>
    </Page>
  )
}
