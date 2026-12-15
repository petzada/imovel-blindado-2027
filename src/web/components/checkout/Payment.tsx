import { Installments } from "./Installments"
import { formatBRL } from "@/lib/format"
import { ContactFields, type Contact } from "./ContactFields"
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { Button } from "@/components/ui/button"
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

type QuizSession = { quizSessionId?: string; answers?: Contact }

type Props = { children?: ReactNode; plan?: Plan; bump?: boolean; decline?: { url: string; text: string } }

export function Payment({ children, plan, bump = false, decline }: Props) {
  const navigate = useNavigate()
  const { state } = useLocation()
  const front = !plan
  const saas = !!plan && plan in saasPlans
  const monthly = plan === "SAAS_MONTHLY_49"
  const guest = front || saas
  const saved = !guest && read("ib:method") === "CARD"
  const [method, setMethod] = useState<Method>(monthly ? "NEW_CARD" : saved ? "SAVED_CARD" : "PIX")
  const [payer, setPayer] = useState<Contact>()
  const [automatic, setAutomatic] = useState(false)
  const [installments, setInstallments] = useState(1)
  // Total da parcela escolhida (juros embutidos), calculado pelo servidor; o cartão é tokenizado com ele.
  const [cardTotal, setCardTotal] = useState<number>()
  const [apiMax, setApiMax] = useState<number>()
  const [tokenize, setTokenize] = useState<Tokenize | null>(null)
  const ready = useCallback((fn: Tokenize | null) => setTokenize(() => fn), [])
  const [verification, setVerification] = useState(devToken)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState("")
  useEffect(() => { setInstallments(1); setCardTotal(undefined); setApiMax(undefined); setError("") }, [plan, bump])
  const pixKey = "ib:pix:" + (saas ? plan : front ? "front" : plan === "PRO_ANNUAL_297" ? "annual" : "downsell")
  const [pix, setPix] = useState<(Pix & { scope: string; price: number; plan?: Plan }) | undefined>(() => {
    try {
      const pending = JSON.parse(read(pixKey) || "null")
      return pending?.orderId && pending.brCode && pending.brCodeBase64 ? pending : undefined
    } catch { return undefined }
  })
  const price = plan ? plans[plan].price + (saas && bump ? 47 : 0) : frontTotal(bump)
  const max = plan ? plans[plan].max : 10
  const effectiveMax = apiMax ?? max
  const paymentMethod = guest && method === "NEW_CARD" ? "CARD" : method
  const scope = ["ib", plan ?? "front", price, paymentMethod, installments].join(":")
  const [quiz, setQuiz] = useState<Contact>()
  useEffect(() => {
    startPixel()
    const controller = new AbortController()
    // A sessão do quiz é opcional: fetch direto para que um 401/404 não redirecione ao login.
    fetch("/api/quiz/session", { signal: controller.signal, credentials: "include" })
      .then(response => response.ok ? response.json() as Promise<QuizSession> : null)
      .catch(() => null)
      .then(data => {
        if (controller.signal.aborted) return
        if (data?.answers) setQuiz(data.answers)
        if (!front) return
        // Doc 06 §1: eventID ic_{quizSessionId}; sem quiz, um ID estável por aba.
        const id = data?.quizSessionId ? "ic_" + data.quizSessionId : "ic_" + attemptKey("ib:open")
        trackPayment("InitiateCheckout", frontTotal(false), id)
      })
    return () => controller.abort()
  }, [front])

  function complete(order: OrderStatus) {
    const path = saas && order.status === "PAID" ? (order.autoLogin ? "/app" : "/verifique-email") : destination(order, front)
    if (!path) return
    const value = pix?.price ?? (paymentMethod === "PIX" ? price : (cardTotal ?? price * 100) / 100)
    if (saas) saasPurchase(value, plan, order.trackingEventId ?? pix?.trackingEventId, order.orderId ?? pix?.orderId)
    else trackPayment("Purchase", value, order.trackingEventId ?? pix?.trackingEventId, [contentId(pix?.plan ?? plan, value)])
    save(pix?.scope ?? scope, "")
    save(pixKey, "")
    if (saas) {
      save("ib:express-email", "")
      save("ib:express-result", "")
    }
    if (front) {
      save("ib:open", "")
      save("ib:method", paymentMethod)
    }
    navigate(path, { replace: true, state: path === "/oferta-pro" ? state : undefined })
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
      const customer = { name: field("name"), email: field("email"), taxId: field("taxId")?.replace(/\D/g, "") }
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
  const summary = (
    <p role="status" className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-[#dce3dd] bg-[#faf9f6] px-4 py-3">
      <strong className="text-sm font-semibold text-[#111827]">
        {summaryPlan ? "Pro " + plans[summaryPlan].label : installments > 1 ? "Preço à vista" : "Total"}
      </strong>
      <strong className="text-2xl font-semibold tracking-tight text-[#0F5132]">
        {formatBRL(pix?.price ?? price)}
        {summaryPlan && (!saas || (pix?.price ?? price) === plans[summaryPlan].price) && "/" + plans[summaryPlan].period}
      </strong>
    </p>
  )
  if (pix) return (
    <section className="grid min-w-0 gap-4">
      {summary}
      <PixPayment pix={pix} paid={complete} reset={() => { save(pix.scope, ""); save(pixKey, ""); setPix(undefined) }} />
    </section>
  )

  if (automatic && plan) return (
    <Suspense fallback={<p role="status" className="text-sm text-[#53635e]">Carregando Pix Automático…</p>}>
      <PixAutoCheckout initial={payer} plan={plan} busy={busy} setBusy={setBusy} back={() => setAutomatic(false)} />
    </Suspense>
  )

  const installmentPicker = max > 1 && (
    <Installments
      key={price}
      product={plan ?? "FRONT"}
      bump={bump}
      max={max}
      value={installments}
      onChange={setInstallments}
      onTotal={setCardTotal}
      onMax={setApiMax}
    />
  )

  return (
    <form className="grid min-w-0 gap-4" onSubmit={submit}>
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        {children}
        {summary}
        <ContactFields
          quiz={quiz}
          initial={payer ?? { name: state?.name, email: state?.email ?? (saas ? read("ib:express-email") : undefined) }}
        />
        {saas && bump && (
          <p className="rounded-xl bg-[#fff3e3] px-3.5 py-2.5 text-xs text-[#784119]">
            O kit é cobrado só uma vez. Desmarque o kit para usar Pix Automático.
          </p>
        )}
        {plan && (
          <Button
            disabled={saas && bump}
            variant="outline"
            className="w-full border-[#dce3dd]"
            onClick={event => {
              const fields = new FormData(event.currentTarget.form!)
              setPayer({ name: String(fields.get("name")), email: String(fields.get("email")), taxId: String(fields.get("taxId")) })
              setVerification("")
              setAutomatic(true)
            }}
          >
            Pix Automático (renova sozinho)
          </Button>
        )}
        <Tabs value={method} onValueChange={value => { setMethod(value as Method); setInstallments(1); setError("") }}>
          <TabsList aria-label="Forma de pagamento" className="w-full rounded-[12px] bg-[#edf1ee] p-1">
            {saved && <TabsTrigger value="SAVED_CARD" className="flex-1">Cartão salvo · 1 clique</TabsTrigger>}
            {!monthly && <TabsTrigger value="PIX" className="flex-1">Pix</TabsTrigger>}
            <TabsTrigger value="NEW_CARD" className="flex-1">
              {monthly ? "Cartão" : guest ? `Cartão (até ${effectiveMax}x)` : "Cartão novo"}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="PIX" className="rounded-xl bg-[#edf1ee]/70 px-4 py-3 text-sm text-[#32433d]">
            Pague à vista pelo QR Code ou Pix Copia e Cola.{plan && " Pix avulso, sem renovação automática."}
          </TabsContent>
          {saved && (
            <TabsContent value="SAVED_CARD" className="grid gap-3 rounded-xl bg-[#edf1ee]/60 p-4 text-sm text-[#32433d]">
              <p>Use o mesmo cartão da compra do Lite com 1 clique.</p>
              {method === "SAVED_CARD" && installmentPicker}
            </TabsContent>
          )}
          <TabsContent value="NEW_CARD" className="grid gap-3">
            {method === "NEW_CARD" && installmentPicker}
            <CardForm amount={cardTotal ?? price * 100} ready={ready} />
          </TabsContent>
        </Tabs>
        {plan && method !== "PIX" && (
          <p className="text-xs leading-relaxed text-[#53635e]">
            Renovação automática de {formatBRL(plans[plan].price)} a cada {plans[plan].period}. Cancele quando quiser em Minha conta.
          </p>
        )}
      </fieldset>
      <Verification key={attempt} onToken={setVerification} />
      {error && (
        <p role="alert" className="rounded-xl border border-[#e8c6be] bg-[#fef4f2] px-3.5 py-2.5 text-sm text-[#a13e2d]">
          {error}
        </p>
      )}
      <Button
        type="submit"
        size="lg"
        variant={front ? "default" : "pro"}
        loading={busy}
        className="min-h-14 w-full rounded-[11px] text-base"
        disabled={!verification || (method === "NEW_CARD" && !tokenize)}
      >
        <span aria-live="polite">
          {busy
            ? "Processando…"
            : !verification
              ? "Aguardando verificação…"
              : (method === "PIX" ? "Gerar Pix" : method === "SAVED_CARD" ? "Assinar" : "Pagar com cartão") +
                (installments > 1 ? " em " + installments + "x" : " · " + formatBRL(price))}
        </span>
      </Button>
      {decline && (
        <Button
          variant="link"
          disabled={busy}
          className="text-sm font-medium text-[#53635e] hover:text-[#111827]"
          onClick={() => navigate(decline.url, { replace: true, state: decline.url === "/oferta-especial" ? state : undefined })}
        >
          {decline.text}
        </Button>
      )}
    </form>
  )
}
