import { useEffect, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Page } from "@/components/checkout/Page"
import { Payment } from "@/components/checkout/Payment"
import { initSaasTags } from "@/lib/checkout/saas"

export default function CheckoutSaas() {
  const [params, setParams] = useSearchParams()
  const monthly = params.get("plan") === "monthly"
  const plan = monthly ? "SAAS_MONTHLY_49" : "SAAS_ANNUAL_397"
  const [bump, setBump] = useState(false)
  useEffect(() => { void initSaasTags() }, [])
  return <Page title="Assinar ImóvelBlindado Pro" step="Plano e pagamento">
    <Payment key={plan} plan={plan} bump={bump}>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 font-semibold">Escolha a frequência de pagamento</legend>
        {(["annual", "monthly"] as const).map(value => <label key={value}
          className="flex min-h-12 cursor-pointer items-center gap-3 rounded-panel border border-input p-4 has-checked:border-accent has-checked:bg-success-soft">
          <input type="radio" name="plan" value={value} checked={monthly === (value === "monthly")}
            onChange={() => { params.set("plan", value); setParams(params, { replace: true }) }} />
          {value === "annual" ? "Anual · R$ 397/ano" : "Mensal · R$ 49/mês"}
        </label>)}
      </fieldset>
      <label className="flex cursor-pointer items-start gap-3 rounded-panel border border-pro bg-pro-soft p-4">
        <input type="checkbox" className="mt-1 size-5 shrink-0" checked={bump} onChange={e => setBump(e.target.checked)} />
        <span><strong>Adicionar Kit Carnê-Leão por R$ 47</strong> em pagamento único. Inclui checklist de deduções e cláusulas para contratos acima de 90 dias.</span>
      </label>
    </Payment>
  </Page>
}
