import { formatBRL, formatMonth } from "@/lib/format"
import { useState, type FormEvent } from "react"
import { api } from "@/lib/api/client"
import { checkoutTracking } from "@/lib/api/pix-auto"
import { conversion } from "@/lib/checkout/saas"
import { parseCents, reais, simulateExpress, type ExpressInputs } from "@/lib/fiscal-adapters"
import { trackLead } from "@/lib/quiz"
import { devToken } from "@/lib/turnstile"
import { MoneyValue } from "./brand/MoneyValue"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { Verification } from "./upgrade/Verification"

const signals = { GREEN: "Gatilho não atingido", YELLOW: "Atenção ao limite", RED: "Gatilho atingido" }

export function ExpressCalculator({ tag, label }: { tag?: string; label?: string }) {
  const [amount, setAmount] = useState("")
  const [count, setCount] = useState("")
  const [type, setType] = useState<ExpressInputs["rentalType"]>("SHORT_STAY")
  const [inputs, setInputs] = useState<ExpressInputs>()
  const [result, setResult] = useState<ReturnType<typeof simulateExpress>>()
  const [month, setMonth] = useState("2026-12")
  const [token, verify] = useState(devToken)
  const [attempt, reset] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState("")

  function formatRevenue() {
    const cents = parseCents(amount)
    if (cents) setAmount(reais(cents).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    warn("")
    if (!inputs) {
      const cents = parseCents(amount)
      if (!cents || cents < 1) return warn("Informe uma receita positiva em reais com até duas casas decimais.")
      if (cents > 1_000_000_000) return warn("Informe uma receita de até R$ 10.000.000,00 por mês.")
      setInputs({ monthlyRevenueCents: cents, propertyCount: Number(count), rentalType: type })
      return
    }
    if (!token || busy) return
    setBusy(true)
    const data = new FormData(e.currentTarget)
    try {
      const { leadId, leadEventId, preview } = await api<{ leadId: string; leadEventId?: string; preview?: { ipcaFactor: number; ipcaReferenceMonth: string } }>("/api/express/lead", {
        method: "POST", signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ email: String(data.get("email")).trim(),
          inputs: { monthlyRevenue: reais(inputs.monthlyRevenueCents), properties: inputs.propertyCount, rentalType: inputs.rentalType },
          turnstileToken: token, tracking: checkoutTracking() }),
      })
      if (!leadId) throw new Error()
      const report = simulateExpress(inputs, preview?.ipcaFactor)
      const gap = report.year2027.annualSavingsWithHolding
      try {
        sessionStorage.setItem("ib:express-email", String(data.get("email")).trim())
        sessionStorage.setItem("ib:express-result", JSON.stringify({
          diagnosis: signals[report.pfTrigger.status] + " · Custo anual estimado na PF de " + formatBRL(report.year2027.pf.totalCostAnnual),
          savings: gap === 0 ? "Os custos estimados são iguais em 2027."
            : (gap > 0 ? "A Holding" : "A pessoa física") + " custa " + formatBRL(Math.abs(gap)) + " a menos em 2027.",
        }))
      } catch { /* O checkout permite digitar o e-mail novamente. */ }
      setMonth(preview?.ipcaReferenceMonth ?? "2026-12")
      setResult(report)
      trackLead(leadEventId ?? "lead_" + leadId)
      conversion(leadId, tag, label)
    } catch {
      warn("Não foi possível liberar o resultado. Confira os dados e tente novamente.")
      verify("")
      reset(n => n + 1)
    } finally { setBusy(false) }
  }

  function back() { setInputs(undefined); setResult(undefined); warn(""); verify(devToken) }
  if (result) return <>
    <strong role="status" tabIndex={-1} autoFocus className={result.pfTrigger.status}>{signals[result.pfTrigger.status]} · Art. 251</strong>
    <div className="scroll"><table><caption>Carga estimada da PF</caption>
      <thead><tr><th scope="col">Ano</th><th scope="col">Mensal</th><th scope="col">Anual</th></tr></thead>
      <tbody>{[result.year2027, result.year2033].map(({ year, pf }) => <tr key={year}>
        <th scope="row">{year}</th><td><MoneyValue value={pf.totalCostMonthly} /></td><td><MoneyValue value={pf.totalCostAnnual} /></td>
      </tr>)}</tbody>
    </table></div>
    <p>Cenário-base com receita constante, dividida igualmente entre imóveis, sem outras rendas, créditos ou despesas. IPCA de referência de {formatMonth(month)}.</p>
    <a className="cta" href="#planos">Comparar planos Pro</a>
    <Button className="secondary" onClick={back}>Refazer simulação</Button>
  </>
  return <form onSubmit={submit}>
    {!inputs ? <fieldset key="inputs">
      <label>Receita mensal média total (R$)<Input required inputMode="decimal" placeholder="Ex. 24.000,00"
        value={amount} onBlur={formatRevenue} onChange={e => setAmount(e.target.value)} /></label>
      <label>Imóveis no mesmo CPF<Input required type="number" min={1} max={100} inputMode="numeric"
        value={count} onChange={e => setCount(e.target.value)} /></label>
      <label>Tipo de locação<select value={type} onChange={e => setType(e.target.value as ExpressInputs["rentalType"])}>
        <option value="SHORT_STAY">Temporada · até 90 dias</option>
        <option value="RESIDENTIAL_LONG">Residencial · acima de 90 dias</option>
      </select></label>
    </fieldset> : <>
      <fieldset key="contact" disabled={busy}>
        <label>E-mail para liberar o resultado<Input required autoFocus type="email" name="email" autoComplete="email" /></label>
        <p>Usaremos seus dados para o diagnóstico e para enviar informações sobre os planos.</p>
        <Button className="secondary" onClick={back}>Revisar dados</Button>
      </fieldset>
      <Verification key={attempt} onToken={verify} />
    </>}
    {error && <p role="alert">{error}</p>}
    <Button type="submit" loading={busy} disabled={!!inputs && !token}>{!inputs ? "Continuar para o e-mail" :
      busy ? "Calculando…" : !token ? "Aguardando verificação…" : "Ver comparação gratuita"}</Button>
  </form>
}
