import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CardForm, type Tokenize } from "@/components/upgrade/CardForm"
import { PixPayment } from "@/components/upgrade/PixPayment"
import { Verification } from "@/components/upgrade/Verification"
import { allPlans as plans, saasPlans, type Method, type Pix } from "@/lib/api/billing"
import { api, ApiError } from "@/lib/api/client"
import { attemptKey, contentId, destination, frontTotal, read, save, trackPayment, type OrderStatus } from "@/lib/checkout/state"
import { checkoutTracking, type AutoPlan as Plan } from "@/lib/api/pix-auto"
import { saasPurchase } from "@/lib/checkout/saas"
import { startPixel } from "@/lib/quiz"
import { devToken } from "@/lib/turnstile"

const PixAutoCheckout = lazy(() => import("../PixAutoCheckout").then(module => ({ default: module.PixAutoCheckout })))

type Contact = { name?: string; email?: string }
type QuizSession = { quizSessionId?: string; answers?: Contact }

function ContactFields({ quiz }: { quiz?: Contact }) {
  const { state } = useLocation()
  const [contact, setContact] = useState<Contact>(() => ({ name: state?.name, email: state?.email }))
  useEffect(() => {
    if (quiz) setContact(previous => ({ name: previous.name ?? quiz.name, email: previous.email ?? quiz.email }))
  }, [quiz])
  return <div className="grid gap-3 sm:grid-cols-2">
    <label htmlFor="name">Nome completo<Input id="name" name="name" required pattern=".*\S.*" autoComplete="name"
      value={contact.name ?? ""} onChange={e => setContact({ ...contact, name: e.target.value })} /></label>
    <label htmlFor="email">E-mail de acesso<Input id="email" name="email" required type="email" autoComplete="email"
      value={contact.email ?? ""} onChange={e => setContact({ ...contact, email: e.target.value })} /></label>
  </div>
}

type Props = { children?: ReactNode; plan?: Plan; bump?: boolean; decline?: { url: string; text: string } }

export function Payment({ children, plan, bump = false, decline }: Props) {
  const navigate = useNavigate()
  const front = !plan
  const saas = !!plan && plan in saasPlans
  const monthly = plan === "SAAS_MONTHLY_49"
  const guest = front || saas
  const saved = !guest && read("ib:method") === "CARD"
  const [method, setMethod] = useState<Method>(monthly ? "NEW_CARD" : saved ? "SAVED_CARD" : "PIX")
  const [automatic, setAutomatic] = useState(false)
  const [installments, setInstallments] = useState(1)
  const [tokenize, setTokenize] = useState<Tokenize | null>(null)
  const ready = useCallback((fn: Tokenize | null) => setTokenize(() => fn), [])
  const [verification, setVerification] = useState(devToken)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState("")
  useEffect(() => { setInstallments(1); setError("") }, [plan])
  const pixKey = "ib:pix:" + (saas ? plan : front ? "front" : plan === "PRO_ANNUAL_297" ? "annual" : "downsell")
  const [pix, setPix] = useState<(Pix & { scope: string; price: number; plan?: Plan }) | undefined>(() => {
    try {
      const pending = JSON.parse(read(pixKey) || "null")
      return pending?.orderId && pending.brCode && pending.brCodeBase64 ? pending : undefined
    } catch { return undefined }
  })
  const price = plan ? plans[plan].price + (saas && bump ? 47 : 0) : frontTotal(bump)
  const max = plan ? plans[plan].max : 12
  const paymentMethod = guest && method === "NEW_CARD" ? "CARD" : method
  const scope = ["ib", plan ?? "front", price, paymentMethod, installments].join(":")
  const [quiz, setQuiz] = useState<Contact>()
  useEffect(() => {
    startPixel()
    if (!front) return
    const controller = new AbortController()
    // A sessão do quiz é opcional: fetch direto para que um 401/404 não redirecione ao login.
    fetch("/api/quiz/session", { signal: controller.signal, credentials: "include" })
      .then(response => response.ok ? response.json() as Promise<QuizSession> : null)
      .catch(() => null)
      .then(data => {
        if (controller.signal.aborted) return
        if (data?.answers) setQuiz(data.answers)
        // Doc 06 §1: eventID ic_{quizSessionId}; sem quiz, um ID estável por aba.
        const id = data?.quizSessionId ? "ic_" + data.quizSessionId : "ic_" + attemptKey("ib:open")
        trackPayment("InitiateCheckout", frontTotal(false), id)
      })
    return () => controller.abort()
  }, [front])

  function complete(order: OrderStatus) {
    const path = saas && order.status === "PAID" ? (order.autoLogin ? "/app" : "/verifique-email") : destination(order, front)
    if (!path) return
    const value = pix?.price ?? price
    if (saas) saasPurchase(value, plan, order.trackingEventId ?? pix?.trackingEventId, order.orderId ?? pix?.orderId)
    else trackPayment("Purchase", value, order.trackingEventId ?? pix?.trackingEventId, [contentId(pix?.plan ?? plan, value)])
    save(pix?.scope ?? scope, "")
    save(pixKey, "")
    if (front) {
      save("ib:open", "")
      save("ib:method", paymentMethod)
    }
    navigate(path, { replace: true })
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current || !verification || (method === "NEW_CARD" && !tokenize)) return
    const fields = new FormData(event.currentTarget)
    const field = (key: string) => fields.get(key)?.toString().trim()
    lock.current = true
    setBusy(true)
    setError("")
    let submitted = false
    try {
      const cardSingleUseToken = method === "NEW_CARD" ? await tokenize!() : undefined
      const customer = guest ? { name: field("name"), email: field("email"), phone: field("cellphone"), taxId: field("taxId") } : undefined
      submitted = true
      const result = await api<Pix | OrderStatus>(saas ? "/api/checkout/saas" : front ? "/api/checkout/front" : "/api/checkout/oto", {
        method: "POST", headers: { "Idempotency-Key": attemptKey(scope) },
        body: JSON.stringify({ paymentMethod, plan, customer, ...(saas ? { bump, tracking: checkoutTracking() } : {}), includeBump: front ? bump : undefined,
          installments, cardSingleUseToken, turnstileToken: verification }),
      })
      if ("brCode" in result) {
        const pending = { ...result, scope, price, plan }
        save(pixKey, JSON.stringify(pending))
        setPix(pending)
      } else if (result.status === "PAID") complete(result)
      else if (["FAILED", "EXPIRED", "CANCELED"].includes(result.status)) {
        save(scope, "")
        setError("Pagamento recusado ou expirado. Confira os dados e tente novamente.")
      } else setError("Pedido em análise. Aguarde a confirmação por e-mail antes de fazer outro pagamento.")
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : ""
      if (!submitted) setError("Confira os dados do cartão e conclua a autenticação do banco.")
      else if (code === "TURNSTILE_FAILED") setError("Conclua a verificação novamente.")
      else if (code === "PAYMENT_NOT_APPROVED") {
        // FAILED é terminal: a próxima tentativa recebe uma chave nova (senão o replay só devolveria FAILED).
        // PENDING mantém a chave para o replay não gerar uma segunda cobrança.
        if (cause instanceof ApiError && cause.detail.status === "FAILED") save(scope, "")
        setError("Cartão não aprovado. Confira o lançamento no banco antes de tentar de novo ou usar outro método.")
      } else if (code === "NO_SAVED_CARD") setError("Cartão salvo indisponível. Use um cartão novo ou Pix.")
      else if (code === "VALIDATION_ERROR") setError("Confira os dados informados e tente novamente.")
      else if (cause instanceof ApiError && cause.status === 429) setError("Muitas tentativas. Aguarde alguns minutos.")
      else setError("Não conseguimos confirmar o pagamento. Verifique a conexão e seu extrato antes de tentar novamente.")
    } finally {
      if (submitted) { setVerification(""); setAttempt(n => n + 1) }
      lock.current = false
      setBusy(false)
    }
  }

  const summaryPlan = pix?.plan ?? plan
  const summary = <p role="status" className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-3">
    <strong>{summaryPlan ? "Pro " + plans[summaryPlan].label : "Total"}</strong>
    <strong className="text-2xl text-primary">R$ {pix?.price ?? price}{summaryPlan && (!saas || (pix?.price ?? price) === plans[summaryPlan].price) && "/" + plans[summaryPlan].period}</strong>
  </p>
  if (pix) return <section className="grid min-w-0 gap-4">{summary}
    <PixPayment pix={pix} paid={complete} reset={() => { save(pix.scope, ""); save(pixKey, ""); setPix(undefined) }} />
  </section>

  if (automatic && plan) return <Suspense fallback={<p role="status">Carregando Pix Automático…</p>}>
    <PixAutoCheckout plan={plan} busy={busy} setBusy={setBusy} back={() => setAutomatic(false)} />
  </Suspense>

  return <form className="grid min-w-0 gap-4" onSubmit={submit}>
    <fieldset disabled={busy} className="grid min-w-0 gap-4">
      {children}
      {summary}
      {guest && <ContactFields quiz={quiz} />}
      {saas && bump && <p>O kit é cobrado só uma vez. Desmarque o kit para usar Pix Automático.</p>}
      {plan && <Button disabled={saas && bump} variant="outline" onClick={() => { setVerification(""); setAutomatic(true) }}>
        Pix Automático (renova sozinho)
      </Button>}
      <Tabs value={method} onValueChange={value => { setMethod(value as Method); setInstallments(1); setError("") }}>
        <TabsList aria-label="Forma de pagamento">
          {saved && <TabsTrigger value="SAVED_CARD">Cartão salvo · 1 clique</TabsTrigger>}
          {!monthly && <TabsTrigger value="PIX">Pix</TabsTrigger>}
          <TabsTrigger value="NEW_CARD">{monthly ? "Cartão" : guest ? "Cartão (até 12x)" : "Cartão novo"}</TabsTrigger>
        </TabsList>
        <TabsContent value="PIX">Pague à vista pelo QR Code ou Pix Copia e Cola.{plan && " Pix avulso, sem renovação automática."}</TabsContent>
        {saved && <TabsContent value="SAVED_CARD">Use o mesmo cartão da compra do Lite com 1 clique.</TabsContent>}
        <TabsContent value="NEW_CARD"><CardForm amount={price * 100} ready={ready} contactProvided={guest} /></TabsContent>
      </Tabs>
      {method !== "PIX" && max > 1 && <label>Parcelas no cartão
        <select className="mt-1 block min-h-11 w-full rounded-control border border-input px-3"
          value={installments} onChange={e => setInstallments(Number(e.target.value))}>
          {Array.from({ length: max }, (_, i) => <option key={i} value={i + 1}>{i ? (i + 1) + "x com acréscimo" : "1x à vista"}</option>)}
        </select>
      </label>}
      {installments > 1 && <p role="status">As taxas de parcelamento serão somadas ao valor indicado.</p>}
      {plan && method !== "PIX" && <p>Renovação automática de R$ {plans[plan].price} a cada {plans[plan].period}. Cancele quando quiser em Minha conta.</p>}
    </fieldset>
    <Verification key={attempt} onToken={setVerification} />
    {error && <p role="alert" className="text-danger">{error}</p>}
    <Button type="submit" size="lg" variant={front ? "default" : "pro"} loading={busy}
      disabled={!verification || (method === "NEW_CARD" && !tokenize)}>
      <span aria-live="polite">{busy ? "Processando…" : !verification ? "Aguardando verificação…"
        : plan === "PRO_ANNUAL_297" ? "SIM! ATUALIZAR PARA O PLANO PRO POR R$ 297/ANO (COM R$ 100 DE DESCONTO)"
        : (method === "PIX" ? "Gerar Pix" : method === "SAVED_CARD" ? "Assinar com 1 clique" : "Pagar com cartão") + " · R$ " + price}</span>
    </Button>
    {decline && <Button variant="link" disabled={busy} onClick={() => navigate(decline.url, { replace: true })}>{decline.text}</Button>}
  </form>
}
