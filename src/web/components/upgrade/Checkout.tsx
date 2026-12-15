import { useOutletContext } from "react-router-dom"
import type { Me } from "@/lib/api/types"
import { ContactFields } from "../checkout/ContactFields"
import { Installments } from "../checkout/Installments"
import { Trust } from "../checkout/Page"
import { formatBRL } from "@/lib/format"
import { lazy, Suspense, useCallback, useRef, useState, type FormEvent } from "react"
import { checkout, plans, type Billing, type Method, type Pix, type Plan } from "@/lib/api/billing"
import { ApiError } from "@/lib/api/client"
import { Button } from "../ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs"
import { CardForm, type Tokenize } from "./CardForm"
import { PixPayment } from "./PixPayment"
import { Verification } from "./Verification"
import { devToken } from "@/lib/turnstile"

const PixAutoCheckout = lazy(() => import("../PixAutoCheckout").then(module => ({ default: module.PixAutoCheckout })))

type Props = {
  savedCard: Billing["savedCard"]
  kit: boolean
  paid: () => void
  busy: boolean
  setBusy: (value: boolean) => void
}

export function Checkout({ savedCard, kit, paid, busy, setBusy }: Props) {
  const me = useOutletContext<Me | null>()
  const [plan, selectPlan] = useState<Plan>("PRO_ANNUAL_297")
  const [method, selectMethod] = useState<Method>(savedCard ? "SAVED_CARD" : "PIX")
  const [automatic, setAutomatic] = useState(false)
  const [installments, setInstallments] = useState(1)
  const [cardTotal, setCardTotal] = useState<number>()
  const [pix, setPix] = useState<Pix>()
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const [verification, setVerification] = useState(devToken)
  const [attempt, setAttempt] = useState(0)
  const [tokenize, setTokenize] = useState<Tokenize | null>(null)
  const ready = useCallback((fn: Tokenize | null) => setTokenize(() => fn), [])
  const key = useRef("")
  const onInstallments = useCallback((count: number) => { key.current = ""; setInstallments(count) }, [])
  const selected = plans[plan]
  const summary = kit ? "Kit Blindagem · R$ 47,00" : "Pro " + selected.label + " · " + formatBRL(selected.price) + "/" + selected.period

  function change() {
    setError("")
    key.current = ""
    setInstallments(1)
    setCardTotal(undefined)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !verification) return
    setBusy(true)
    setError("")
    let submitted = false
    try {
      const cardSingleUseToken = method === "NEW_CARD" ? await tokenize!() : ""
      key.current ||= crypto.randomUUID()
      submitted = true
      const result = await checkout(
        method === "NEW_CARD" ? { plan, paymentMethod: method, installments, cardSingleUseToken }
          : kit ? { paymentMethod: method }
          : method === "PIX" ? { plan, paymentMethod: method }
          : { plan, paymentMethod: method, installments },
        key.current, verification,
      )
      if ("brCode" in result) setPix(result)
      else if (result.status === "PAID") { paid(); return }
      else if (result.status === "FAILED") {
        key.current = ""
        setError("Pagamento recusado. Confira os dados ou escolha outra forma de pagamento.")
      } else setPending(true)
    } catch (err) {
      if (err instanceof ApiError && err.status < 500) key.current = ""
      if (!submitted) setError("Confira os dados do cartão e conclua a autenticação do banco.")
      else if (err instanceof ApiError && err.code === "TURNSTILE_FAILED") setError("Verifique novamente que você é uma pessoa.")
      else if (err instanceof ApiError && ["PAYMENT_NOT_APPROVED", "NO_SAVED_CARD"].includes(err.code))
        setError("Cartão não aprovado. Confira o pedido no histórico ou use Pix.")
      else setError("Não conseguimos confirmar o pagamento. Confira o histórico antes de tentar de novo.")
    } finally {
      setBusy(false)
      if (submitted) { setVerification(""); setAttempt(n => n + 1) }
    }
  }

  if (pending) return <p role="status">Pedido em análise. Consulte o histórico antes de tentar outro pagamento.</p>
  if (pix) return <div className="grid min-w-0 gap-3">
    <strong>{summary}</strong>
    <PixPayment pix={pix} paid={paid} reset={() => { change(); setPix(undefined) }} />
  </div>

  if (automatic && plan) return <Suspense fallback={<p role="status">Carregando Pix Automático…</p>}>
    <PixAutoCheckout plan={plan} busy={busy} setBusy={setBusy} back={() => setAutomatic(false)} />
  </Suspense>

  const installmentPicker = !kit && selected.max > 1 && <fieldset disabled={busy}><Installments key={plan} product={plan} max={selected.max}
    value={installments} onChange={onInstallments} onTotal={setCardTotal} /></fieldset>
  return <form className="grid min-w-0 gap-4" onSubmit={submit}>
    {!kit && <fieldset disabled={busy}>
      <legend className="mb-2 text-sm font-semibold">Escolha o período de acesso ao Pro completo</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {(Object.keys(plans) as Plan[]).map(id => {
          const item = plans[id]
          return <label key={id} className="flex cursor-pointer items-center gap-2 rounded-control border border-input p-3 has-checked:border-pro has-checked:bg-pro-soft has-checked:text-pro sm:grid">
            <span className="flex items-center gap-2 text-sm"><input type="radio" name="plan" value={id} checked={plan === id}
              onChange={() => { change(); selectPlan(id) }} />{item.label}</span>
            <strong className="ml-auto sm:ml-0">{formatBRL(item.price)}</strong>
            {item.max === 10 && item.price >= 97 && <span className="text-sm">Até {item.max}x</span>}
          </label>
        })}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">No anual, de <s>R$ 397,00</s> por R$ 297,00. Desconto de R$ 100,00.</p>
    </fieldset>}
    <ContactFields initial={{ name: me?.user.name ?? undefined, email: me?.user.email }} />
    {!kit && <Button variant="outline" disabled={busy} onClick={() => { setVerification(""); setAutomatic(true) }}>
      Pix Automático (renova sozinho)
    </Button>}
    <Tabs value={method} onValueChange={next => { change(); selectMethod(next as Method) }}>
      <TabsList aria-label="Forma de pagamento">
        {savedCard && <TabsTrigger disabled={busy} value="SAVED_CARD">Cartão salvo</TabsTrigger>}
        <TabsTrigger disabled={busy} value="PIX">Pix</TabsTrigger>
        {!kit && <TabsTrigger disabled={busy} value="NEW_CARD">Cartão novo</TabsTrigger>}
      </TabsList>
      <TabsContent value="SAVED_CARD" className="grid gap-3"><span>{savedCard?.brand || "Cartão"} {savedCard?.last4 && "final " + savedCard.last4}</span>
        {method === "SAVED_CARD" && installmentPicker}</TabsContent>
      <TabsContent value="PIX">Pague à vista pelo QR Code ou Pix Copia e Cola.</TabsContent>
      <TabsContent value="NEW_CARD" className="grid gap-3">{method === "NEW_CARD" && installmentPicker}
        <CardForm key={plan} amount={cardTotal ?? selected.price * 100} ready={ready} /></TabsContent>
    </Tabs>
    {!kit && method !== "PIX" && <p className="text-sm">Renovação automática a cada {selected.period}. Cancele quando quiser em Minha conta.</p>}
    <Verification key={attempt} onToken={setVerification} />
    <strong>{summary}</strong>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <Button type="submit" variant="pro" loading={busy} disabled={!verification || (method === "NEW_CARD" && !tokenize)}>
      <span aria-live="polite">{busy ? "Processando…" : !verification ? "Aguardando verificação…"
        : method === "PIX" ? "Gerar Pix" : method === "NEW_CARD" ? (tokenize ? "Ativar Pro com cartão novo" : "Aguardando formulário do cartão…")
        : (kit ? "Comprar Kit" : "Ativar Pro") + " com 1 clique" + (savedCard?.last4 ? " (cartão final " + savedCard.last4 + ")" : "")}</span>
    </Button>
    <Trust />
  </form>
}
