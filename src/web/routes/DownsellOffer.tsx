import { useState } from "react"
import { Page } from "@/components/checkout/Page"
import { Payment } from "@/components/checkout/Payment"
import type { Plan } from "@/lib/api/billing"

export default function DownsellOffer() {
  const [plan, setPlan] = useState<Plan>("PRO_SEMI_197")
  return <Page step="ImóvelBlindado PRO · Outros períodos"
    title="Entendido — R$ 297 de uma vez pode parecer puxado antes de testar o painel.">
    <Payment plan={plan} decline={{ url: "/app", text: "Não obrigado, entrar agora na minha conta Lite." }}>
      <fieldset className="grid gap-3">
        <legend className="mb-3">Experimente o <strong>ImóvelBlindado PRO completo</strong> sem compromisso anual:</legend>
        {(["PRO_SEMI_197", "PRO_MONTHLY_39"] as const).map(id =>
          <label key={id} className="flex cursor-pointer items-start gap-3 rounded-panel border p-4 has-checked:border-pro has-checked:bg-pro-soft">
            <input type="radio" className="mt-1 size-5 shrink-0" name="plan" checked={plan === id} onChange={() => setPlan(id)} />
            {id === "PRO_SEMI_197" ? <span>Mais escolhida · <strong>Plano Semestral por R$ 197</strong> (6 meses completos cobrindo toda a virada de jan–jun/2027 + declaração de IRPF)</span>
              : <span><strong>Plano Mensal por R$ 39/mês</strong> (Cartão ou Pix avulso — cancele quando quiser em 1 clique)</span>}
          </label>)}
      </fieldset>
    </Payment>
  </Page>
}
