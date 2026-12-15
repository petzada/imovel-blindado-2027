import { useEffect, useRef, useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import { Verification } from "@/components/upgrade/Verification"
import { formatBRL, formatMonth } from "@/lib/format"
import { getIpca } from "@/lib/api/ipca"
import { quizTrigger } from "@/lib/quiz-simulation"
import { Logo } from "@/components/brand/Logo"
import { Trust } from "@/components/checkout/Page"
import { MoneyValue } from "@/components/brand/MoneyValue"
import { TriggerSemaphore } from "@/components/brand/TriggerSemaphore"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { api, ApiError } from "@/lib/api/client"
import { attribution, questions, quizPayload, startPixel, trackLead, type Answers, type Diagnosis } from "@/lib/quiz"

function Result({ data, answers }: { data: Diagnosis; answers: Answers }) {
  const { assumedInputs, pfTrigger, estimatedIbsCbs, recommendation } = data
  const { pfTotalAnnual, holdingTotalAnnual, annualSavingsWithHolding: difference } = data.pfVsHolding.year2027
  const savings = difference === 0 ? "Os custos estimados são iguais em 2027."
    : (difference > 0 ? "A Holding" : "A pessoa física") + " custa " + formatBRL(Math.abs(difference)) + " a menos em 2027."
  return <div className="space-y-4">
    <TriggerSemaphore label={assumedInputs.alreadyUsesPj ? "PJ em 2027" : "Gatilho PF em 2027"} status={pfTrigger.status} description={pfTrigger.message} />
    <p>Cenário representativo da faixa escolhida com {assumedInputs.propertyCount} imóveis e <MoneyValue value={assumedInputs.annualRevenueBrl} /> por ano.
      {" "}Teto de receita pelo IPCA de {formatMonth(data.ipcaReferenceMonth)} — <MoneyValue value={pfTrigger.thresholdRevenueAnnual} />.</p>
    <div className="grid gap-4 border-y py-4 sm:grid-cols-2">
      <p>CBS e IBS estimados em 2027<MoneyValue className="block text-2xl font-bold" value={estimatedIbsCbs.year2027Annual} /></p>
      <p>Projeção anual para 2033<MoneyValue className="block text-xl" value={estimatedIbsCbs.year2033Annual} /></p>
    </div>
    <h2 className="text-lg font-semibold">{recommendation.headline}</h2>
    <p>{recommendation.summary}</p>
    <h2 className="font-semibold">Custo anual estimado em 2027</h2>
    <p>Pessoa física · {formatBRL(pfTotalAnnual)}<br />Holding · {formatBRL(holdingTotalAnnual)}</p>
    <p className="rounded-panel bg-success-soft p-4 font-semibold text-success">{savings}</p>
    <details>
      <summary className="min-h-11 cursor-pointer py-2 font-semibold text-accent underline">Ver projeção de 2027 a 2033</summary>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
          <caption className="py-2 text-left">Estimativas anuais · CBS e IBS na {assumedInputs.alreadyUsesPj ? "Holding" : "pessoa física"} e custos totais</caption>
          <thead><tr>{["Ano", "CBS e IBS", "Total PF", "Total Holding"].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
          <tbody>{data.pfVsHolding.yearlyProjection.map(row => <tr className="border-t" key={row.year}>
            <th className="p-2" scope="row">{row.year}</th>
            <td className="p-2">{formatBRL(assumedInputs.alreadyUsesPj ? row.holdingIbsCbsAnnual : row.pfIbsCbsAnnual)}</td>
            <td className="p-2">{formatBRL(row.pfTotalAnnual)}</td>
            <td className="p-2">{formatBRL(row.holdingTotalAnnual)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
    <Button asChild className="w-full" size="lg"><Link to="/checkout" state={{ email: answers.email, diagnosis: pfTrigger.message, savings }}>Ver o cálculo exato do meu caso</Link></Button>
    <Trust />
  </div>
}

export function Preview({ answers }: { answers: Answers }) {
  const pj = answers.propertyRange === "ALREADY_PJ"
  const [factor, setFactor] = useState<number>()
  useEffect(() => {
    const controller = new AbortController()
    getIpca(controller.signal).then(data => setFactor(data.cumulativeFactor)).catch(() => { /* Referência padrão do motor */ })
    return () => controller.abort()
  }, [])
  const trigger = quizTrigger(answers, factor)
  return <>
    <TriggerSemaphore label={pj ? "PJ em 2027" : "Art. 251 · Cenário de 2027"} status={pj ? "RED" : trigger.status}
      description={pj ? "Na PJ, a CBS e o IBS incidem desde o primeiro imóvel." : trigger.isPfTaxpayerIbsCbs
        ? "Pelas faixas informadas, você ultrapassa os limites de imóveis e receita."
        : "Pelas faixas informadas, você ainda não ultrapassa os dois limites ao mesmo tempo."} />
    <div className="space-y-3">
      {["CBS e IBS · 2027 a 2033", "Pessoa física × Holding", "Economia possível"].map(label =>
        <div key={label} className="flex flex-wrap justify-between gap-2 border-b pb-2">
          {label}<span aria-hidden="true" className="select-none font-bold blur-sm">R$ ••.•••,••</span>
        </div>)}
      <div aria-hidden="true" className="h-12 select-none overflow-hidden text-center text-2xl font-bold blur-sm">R$ ••.•••,••</div>
    </div>
  </>
}

type Response = { preDiagnosis: Diagnosis | null; leadEventId: string | null }

function readAttribution() {
  const url = new URL(location.href)
  let cookies = ""
  try { cookies = document.cookie } catch { /* Cookies bloqueados */ }
  return attribution(url, cookies)
}

export function captureVisit() {
  const tracking = readAttribution()
  const entries = [["ib_utm", JSON.stringify(tracking.utm)], ["_fbc", tracking.fbc], ["ib_gclid", tracking.gclid]]
  if (!tracking.fbp) entries.push(["_fbp", "fb.1." + Date.now() + "." + Math.floor(Math.random() * 2147483647)])
  for (const [key, value] of entries) {
    if (!value || value === "{}") continue
    try {
      document.cookie = key + "=" + encodeURIComponent(value) + "; Max-Age=7776000; Path=/; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "")
    } catch { /* O POST ainda recebe os parâmetros da URL. */ }
  }
  startPixel()
}

export default function QuizFlow() {
  const [step, setStep] = useState(1)
  const [answers, setAnswers] = useState<Answers>({})
  const [result, setResult] = useState<Diagnosis>()
  const [token, setToken] = useState("")
  const [attempt, retry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const heading = useRef<HTMLHeadingElement>(null)
  const first = useRef(true)
  const question = questions[step - 1]
  useEffect(captureVisit, [])
  useEffect(() => { heading.current?.focus() }, [step, result])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || (!question && !token)) return
    setBusy(true)
    setError("")
    try {
      const tracking = first.current ? readAttribution() : undefined
      const data = await api<Response>("/api/quiz/session", {
        method: "POST", body: JSON.stringify({ ...quizPayload(step, answers, tracking), turnstileToken: question ? undefined : token }),
      })
      first.current = false
      if (step < 6) setStep(step + 1)
      else {
        if (!data.preDiagnosis?.pfVsHolding) throw new Error()
        setResult(data.preDiagnosis)
        trackLead(data.leadEventId)
      }
    } catch (e) {
      if (!question) { setToken(""); retry(n => n + 1) }
      setError(e instanceof ApiError && e.code === "TURNSTILE_FAILED" ? "Conclua a verificação novamente."
        : e instanceof ApiError && e.status === 429 ? "Muitas tentativas. Aguarde e tente novamente."
        : e instanceof ApiError && e.status === 400 ? "Confira os dados informados e tente novamente."
        : "Não foi possível salvar. Verifique a conexão e tente novamente.")
    } finally { setBusy(false) }
  }

  return <main className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:p-8">
    <Logo />
    <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none sm:text-3xl">
      {result ? "Seu resultado completo" : step === 1 ? "Seu Airbnb ou imóvel de temporada entra no novo imposto de 6,30% em 1º de janeiro de 2027?" : "Pré-Diagnóstico de Risco 2027"}
    </h1>
    {!result && step === 1 && <p>Responda 5 perguntas rápidas (45 segundos) e descubra seu Nível de Risco Fiscal, o peso oculto da taxa de limpeza no seu teto e se abrir Holding hoje é economia ou armadilha.</p>}
    <Card className="p-4 sm:p-6">
      {result ? <Result data={result} answers={answers} /> : <form onSubmit={submit} className="space-y-5" aria-busy={busy}>
        <div aria-live="polite" className="text-sm font-semibold text-accent">Etapa {step} de 6
          <progress aria-label="Progresso do quiz" className="block h-2 w-full accent-accent" value={step} max={6} />
        </div>
        {question ? <fieldset key={step} disabled={busy} className="min-w-0 space-y-3">
          <legend className="mb-4 text-lg font-semibold">{question.title}</legend>
          {question.options.map(([value, label]) =>
            <label key={value} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-control border border-input p-3 hover:bg-muted has-checked:border-accent has-checked:bg-muted">
              <input type="radio" className="size-5 shrink-0 accent-accent" required name={question.key} value={value}
                checked={answers[question.key] === value} onChange={() => setAnswers({ ...answers, [question.key]: value })} />
              {label}
            </label>)}
        </fieldset> : <>
          <Preview answers={answers} />
          <section className="relative -mt-14 grid gap-3 rounded-panel border border-accent bg-card p-3 shadow-panel sm:p-5">
            <h2 className="text-lg font-semibold">Receba seu resultado completo grátis no seu e-mail</h2>
            <label>E-mail<Input required type="email" name="email" autoComplete="email" maxLength={254}
              value={answers.email ?? ""} onChange={e => setAnswers({ ...answers, email: e.target.value })} /></label>
            <Verification key={attempt} onToken={setToken} />
            <Button type="submit" disabled={!token} loading={busy}>{token ? "Ver resultado completo" : "Aguardando verificação…"}</Button>
          </section>
        </>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {step > 1 && <Button variant="ghost" disabled={busy} onClick={() => { setError(""); setToken(""); setStep(step - 1) }}>Voltar</Button>}
          {question && <Button type="submit" className="grow" loading={busy}>{busy ? "Salvando…" : "Continuar"}</Button>}
        </div>
      </form>}
    </Card>
  </main>
}
