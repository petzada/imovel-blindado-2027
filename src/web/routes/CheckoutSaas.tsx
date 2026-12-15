import { Kit } from "@/components/checkout/Kit"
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

  return (
    <Page
      title={
        <>
          Assinar ImóvelBlindado <em className="text-[#0D6B53]">Pro.</em>
        </>
      }
      step="Plano e pagamento"
    >
      <section className="grid gap-5 rounded-[18px] border border-[#dce3dd] bg-white p-5 shadow-[0_8px_30px_rgb(24_47_37/0.06)] sm:p-6">
        <Payment key={plan} plan={plan} bump={bump}>
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-[#111827]">Escolha a frequência de pagamento</legend>
            {(["annual", "monthly"] as const).map((value) => (
              <label
                key={value}
                className="flex min-h-12 cursor-pointer items-center gap-3 rounded-[14px] border border-[#dce3dd] bg-[#faf9f6] p-4 text-sm font-medium transition-colors has-checked:border-[#0D6B53] has-checked:bg-[#e7f2eb]"
              >
                <input
                  type="radio"
                  name="plan"
                  className="size-4 accent-[#0D6B53]"
                  value={value}
                  checked={monthly === (value === "monthly")}
                  onChange={() => {
                    params.set("plan", value)
                    setParams(params, { replace: true })
                  }}
                />
                {value === "annual" ? "Anual · R$ 397,00/ano" : "Mensal · R$ 49,00/mês"}
              </label>
            ))}
          </fieldset>
          <Kit checked={bump} onChange={setBump} />
        </Payment>
      </section>
    </Page>
  )
}
