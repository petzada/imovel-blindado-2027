import { useEffect, useRef, useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import { LegalDisclaimer } from "@/components/brand/LegalDisclaimer"
import { Logo } from "@/components/brand/Logo"
import { MoneyValue } from "@/components/brand/MoneyValue"
import { TriggerSemaphore } from "@/components/brand/TriggerSemaphore"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { api, ApiError } from "@/lib/api/client"
import { attribution, questions, quizPayload, startPixel, trackLead, type Answers, type Diagnosis } from "@/lib/quiz"

function Result({ data, answers }: { data: Diagnosis; answers: Answers }) {
  const { assumedInputs, pfTrigger, estimatedIbsCbs, recommendation } = data
  return <div className="space-y-4 overflow-x-auto">
    <TriggerSemaphore label={assumedInputs.alreadyUsesPj ? "PJ em 2027" : "Gatilho PF em 2027"} status={pfTrigger.status} description={pfTrigger.message} />
    <p>Cenário representativo da faixa escolhida com {assumedInputs.propertyCount} imóveis e <MoneyValue value={assumedInputs.annualRevenueBrl} /> por ano.
      {" "}Teto de receita pelo IPCA de {data.ipcaReferenceMonth} — <MoneyValue value={pfTrigger.thresholdRevenueAnnual} />.</p>
    <div className="grid gap-4 border-y py-4 sm:grid-cols-2">
      <p>CBS e IBS estimados em 2027<MoneyValue className="block text-2xl font-bold" value={estimatedIbsCbs.year2027Annual} /></p>
      <p>Projeção anual para 2033<MoneyValue className="block text-xl" value={estimatedIbsCbs.year2033Annual} /></p>
    </div>
    <h2 className="text-lg font-semibold">{recommendation.headline}</h2>
    <p>{recommendation.summary}</p>
    <p>Atenção: no Short-Stay (≤ 90 dias), a alíquota efetiva da CBS+IBS começa em 6,30% em 2027 (sem o Redutor Social de ~R$ 653/mês) e pode chegar a ~16,5% até 2033 — o dobro da locação residencial acima de 90 dias.</p>
    <p>Além disso, sua taxa de limpeza cobrada do hóspede entra na conta do limite e do Carnê-Leão, mas o pagamento à diarista não abate o imposto.</p>
    <p className="font-semibold">Cálculo exato em reais (PF × Holding × Estratégia 91 dias) pronto para liberar abaixo</p>
    <Button asChild className="w-full" size="lg"><Link to="/checkout" state={{ name: answers.name, email: answers.email }}>Ver meu plano completo por R$ 97</Link></Button>
    <LegalDisclaimer />
  </div>
}

type Response = { preDiagnosis: Diagnosis | null; leadEventId: string | null }
const fields = [
  ["name", "Nome (opcional)", "text", 120],
  ["email", "E-mail", "email", 254],
  ["phone", "WhatsApp (opcional)", "tel", 30],
] as const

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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const heading = useRef<HTMLHeadingElement>(null)
  const first = useRef(true)
  const question = questions[step - 1]
  useEffect(captureVisit, [])
  useEffect(() => { heading.current?.focus() }, [step, result])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError("")
    try {
      const tracking = first.current ? readAttribution() : undefined
      const data = await api<Response>("/api/quiz/session", {
        method: "POST", body: JSON.stringify(quizPayload(step, answers, tracking)),
      })
      first.current = false
      if (step < 6) setStep(step + 1)
      else {
        if (!data.preDiagnosis) throw new Error()
        setResult(data.preDiagnosis)
        trackLead(data.leadEventId)
      }
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429 ? "Muitas tentativas. Aguarde e tente novamente."
        : e instanceof ApiError && e.status === 400 ? "Confira os dados informados e tente novamente."
        : "Não foi possível salvar. Verifique a conexão e tente novamente.")
    } finally { setBusy(false) }
  }

  return <main className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:p-8">
    <Logo />
    <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none sm:text-3xl">
      {result ? "Pré-Diagnóstico Parcial" : step === 1 ? "Seu Airbnb ou imóvel de temporada entra no novo imposto de 6,30% em 1º de janeiro de 2027?" : "Pré-Diagnóstico de Risco 2027"}
    </h1>
    {!result && step === 1 && <p>Responda 6 perguntas rápidas (45 segundos) e descubra seu Nível de Risco Fiscal, o peso oculto da taxa de limpeza no seu teto e se abrir Holding hoje é economia ou armadilha.</p>}
    <Card className="p-4 sm:p-6">
      {result ? <Result data={result} answers={answers} /> : <form onSubmit={submit} className="space-y-5" aria-busy={busy}>
        <div aria-live="polite" className="text-sm font-semibold text-accent">Etapa {step} de 6
          <progress aria-label="Progresso do quiz" className="block h-2 w-full accent-accent" value={step} max={6} />
        </div>
        <fieldset key={step} disabled={busy} className="min-w-0 space-y-3">
          <legend className="mb-4 text-lg font-semibold">{question?.title ?? "Para qual e-mail devemos enviar seu Pré-Diagnóstico de Risco 2027?"}</legend>
          {question ? question.options.map(([value, label]) =>
            <label key={value} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-control border border-input p-3 hover:bg-muted has-checked:border-accent has-checked:bg-muted">
              <input type="radio" className="size-5 shrink-0 accent-accent" required name={question.key} value={value}
                checked={answers[question.key] === value} onChange={() => setAnswers({ ...answers, [question.key]: value })} />
              {label}
            </label>) : fields.map(([name, label, type, max]) =>
            <label key={name} className="block">{label}
              <Input type={type} autoComplete={name === "phone" ? "tel" : name} name={name} required={name === "email"}
                maxLength={max} value={answers[name] ?? ""} onChange={e => setAnswers({ ...answers, [name]: e.target.value })} />
            </label>)}
        </fieldset>
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {step > 1 && <Button variant="ghost" disabled={busy} onClick={() => { setError(""); setStep(step - 1) }}>Voltar</Button>}
          <Button type="submit" className="grow" loading={busy}>{busy ? "Salvando…" : question ? "Continuar" : "Ver pré-diagnóstico"}</Button>
        </div>
      </form>}
    </Card>
  </main>
}
