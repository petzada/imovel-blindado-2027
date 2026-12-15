import { formatBRL } from "@/lib/format"
import { useEffect, useRef, useState } from "react"
import { ApiError } from "@/lib/api/client"
import { requestApproval, getApprovalStatus, type Approval, type AutoPlan, type PixDetails } from "@/lib/api/pix-auto"
import { saasPurchase } from "@/lib/checkout/saas"
import { allPlans as prices, saasPlans } from "@/lib/api/billing"
import { devToken } from "@/lib/turnstile"
import { PixAutoAddressForm } from "./PixAutoAddressForm"
import { Verification } from "./upgrade/Verification"
import { Button } from "./ui/button"
import { Input } from "./ui/input"

type Props = { initial?: Partial<PixDetails["customer"]>; plan: AutoPlan; busy: boolean; setBusy: (busy: boolean) => void; back: () => void }

export function PixAutoCheckout({ initial, plan, busy, setBusy, back }: Props) {
  const [approval, show] = useState<Approval>()
  const [token, verify] = useState(devToken)
  const [attempt, reset] = useState(0)
  const [error, warn] = useState("")
  const key = useRef("")
  const lock = useRef(false)
  const { price, period } = prices[plan]

  async function submit(data: PixDetails) {
    if (lock.current || !token) return
    lock.current = true
    setBusy(true)
    warn("")
    try {
      key.current ||= crypto.randomUUID()
      const result = await requestApproval(plan, data, token, key.current)
      show(result)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 400) key.current = ""
      warn(cause instanceof ApiError && cause.code === "TURNSTILE_FAILED" ? "Refaça a verificação."
        : cause instanceof ApiError && cause.code === "VALIDATION_ERROR" ? "Confira os dados do pagador e o endereço."
        : "Não conseguimos confirmar o pedido. Consulte o banco antes de tentar novamente.")
    } finally {
      lock.current = false
      setBusy(false)
      verify("")
      reset(n => n + 1)
    }
  }

  return <section className="grid min-w-0 gap-3">
    <h2 autoFocus tabIndex={-1} className="font-semibold">Pix Automático · {formatBRL(price)}/{period}</h2>
    <p>O primeiro pagamento ocorre na autorização. A renovação é automática a cada {period}. Cancele em Minha conta.</p>
    {approval ? <Authorization plan={plan} approval={approval} back={back} /> : <>
      <Button variant="link" disabled={busy} onClick={back}>Alterar plano ou forma de pagamento</Button>
      <PixAutoAddressForm initial={initial} busy={busy} onSubmit={submit}>
        <Verification key={attempt} onToken={verify} />
        {error && <p role="alert" className="text-danger">{error}</p>}
        <Button variant="pro" type="submit" disabled={!token} loading={busy}>
          {busy ? "Solicitando…" : token ? "Gerar autorização do Pix Automático" : "Aguardando verificação…"}
        </Button>
      </PixAutoAddressForm>
    </>}
  </section>
}

function Authorization({ plan, approval, back }: { plan: AutoPlan; approval: Approval; back: () => void }) {
  const [message, report] = useState("Aguardando autorização do banco…")
  const [terminal, stop] = useState(false)
  const [expired, expire] = useState(false)
  const [cycle, restart] = useState(0)
  const [copy, copied] = useState("")
  const heading = useRef<HTMLHeadingElement>(null)
  const { brCode, qrCodeImageUrl, paymentLinkUrl, subscriptionId } = approval
  useEffect(() => {
    heading.current?.focus()
    const controller = new AbortController()
    let timer: number
    let delay = 2000
    // O contrato não informa a validade do mandato. Expira só a consulta local.
    const deadline = window.setTimeout(() => {
      controller.abort()
      clearTimeout(timer)
      expire(true)
      report("O tempo de consulta expirou. Confira a autorização no banco antes de iniciar outra.")
    }, 15 * 60 * 1000)
    async function poll() {
      try {
        const result = await getApprovalStatus(subscriptionId, controller.signal)
        if (controller.signal.aborted) return
        // PAYMENT_ON_APPROVAL: o 1º pagamento pode ser confirmado antes do mandato.
        // Acesso liberado = cobrança desta assinatura paga (não só status ACTIVE).
        if (result.paid) {
          clearTimeout(deadline)
          report("Pagamento confirmado. Redirecionando…")
          if (plan in saasPlans) saasPurchase(prices[plan].price, plan, result.trackingEventId ?? approval.trackingEventId, result.orderId ?? undefined)
          window.location.replace(result.autoLogin ? "/app" : "/verifique-email")
          return
        }
        if (result.status === "REJECTED" || result.status === "CANCELLED") {
          clearTimeout(deadline)
          stop(true)
          report(result.status === "REJECTED" ? "O banco recusou a autorização." : "Autorização cancelada ou expirada.")
          return
        }
        report(result.status === "ACTIVE" ? "Autorização confirmada. Aguardando a confirmação do primeiro pagamento…"
          : "Aguardando autorização do banco…")
      } catch {
        if (controller.signal.aborted) return
        report("Houve uma falha na consulta. Vamos tentar novamente em instantes.")
      }
      timer = window.setTimeout(poll, delay)
      delay = Math.min(delay * 1.5, 15000)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer); clearTimeout(deadline) }
  }, [subscriptionId, cycle, plan, approval.trackingEventId])

  async function copyCode() {
    try { await navigator.clipboard.writeText(brCode!); copied("Código copiado.") }
    catch { copied("Selecione o código e copie manualmente.") }
  }
  return <div className="grid min-w-0 gap-3">
    <h3 tabIndex={-1} ref={heading} className="font-semibold">Autorizar Pix Automático no app do seu banco</h3>
    <p role="status" className={terminal || expired ? "text-danger" : ""}>{message}</p>
    {terminal || expired ? <>
      {expired && <Button onClick={() => { expire(false); report("Consultando…"); restart(n => n + 1) }}>Consultar novamente</Button>}
      <Button variant="outline" onClick={back}>Voltar às formas de pagamento</Button>
    </> : <>
      {qrCodeImageUrl?.startsWith("https://") && <img src={qrCodeImageUrl} alt="QR Code de autorização do Pix Automático" className="mx-auto w-48" referrerPolicy="no-referrer" />}
      {brCode && <>
        <label>Pix Copia e Cola<Input readOnly value={brCode} onFocus={e => e.target.select()} /></label>
        <Button onClick={copyCode}>Copiar código Pix</Button><span role="status">{copy}</span>
      </>}
      {paymentLinkUrl?.startsWith("https://") && <Button asChild><a href={paymentLinkUrl} target="_blank" rel="noopener noreferrer">Abrir autorização do Pix Automático</a></Button>}
      {!brCode && !qrCodeImageUrl && !paymentLinkUrl && <p>Confira os pedidos de autorização pendentes no aplicativo do banco.</p>}
    </>}
  </div>
}
