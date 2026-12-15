import { useAccount } from "@/hooks/useAccount"
import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { MoneyValue } from "@/components/brand/MoneyValue"
import { ProUpgradeModal, parseFeature } from "@/components/ProUpgradeModal"
import { Failure, Loading } from "@/components/RequestState"
import { useResource } from "@/hooks/useResource"
import { getBilling, allPlans as plans, stopRenewal } from "@/lib/api/billing"
import { authClient } from "@/lib/auth-client"

const date = (time: number) => new Date(time).toLocaleDateString("pt-BR")
const statuses: Record<string, string> = {
  PAID: "Pago", PENDING: "Pendente", FAILED: "Falhou", REFUNDED: "Reembolsado",
  EXPIRED: "Expirado", CANCELED: "Cancelado", CANCELLED: "Cancelado", APPROVED: "Aprovado",
  REQUESTED: "Solicitado", PROCESSING: "Em análise", COMPLETED: "Concluído", REJECTED: "Recusado",
}

export default function AccountBilling() {
  const { refreshMe } = useAccount()
  const billing = useResource(getBilling)
  const [params, setParams] = useSearchParams()
  const [renewal, setRenewal] = useState<"idle" | "busy" | "done" | "error">("idle")
  const [google, setGoogle] = useState<"idle" | "busy" | "error">("idle")
  if (billing.failed) return <Failure subject="os dados da assinatura" retry={billing.retry} />
  if (!billing.data) return <Loading />
  const { savedCard, entitlement, subscription, orders, linkedProviders } = billing.data
  const { isProActive, hasBumpKit, tier } = entitlement
  const end = entitlement.proExpiresAt ?? subscription?.currentPeriodEnd
  const access = end ? "até " + date(end) : "até o fim do período pago"
  const feature = parseFeature(params.get("upgrade"))
  const kit = params.get("offer") === "BUMP_KIT"
  const period = subscription && plans[subscription.plan]?.label
  const plan = isProActive ? "Pro " + (period ?? "") : tier === "FREE" ? "Grátis" : tier === "LITE" ? "Lite vitalício" : "Pro expirado"

  async function cancel(subscriptionId: string) {
    setRenewal("busy")
    try {
      const { subscription } = await stopRenewal(subscriptionId)
      if (!subscription || subscription.autoRenew !== false) throw new Error()
      billing.setData(current => current && { ...current, subscription })
      setRenewal("done")
    } catch { setRenewal("error") }
  }

  async function linkGoogle() {
    setGoogle("busy")
    try {
      const result = await authClient.linkSocial({ provider: "google", callbackURL: "/app/conta" })
      if (result.error) throw result.error
      setGoogle("idle")
    } catch { setGoogle("error") }
  }

  function close() {
    const next = new URLSearchParams(params)
    next.delete("upgrade")
    next.delete("offer")
    setParams(next, { replace: true })
  }

  return <>
    <h1 className="text-2xl font-semibold sm:text-[32px]">Minha conta</h1>
    {params.get("paid") === "pro" && isProActive && <p role="status" className="text-success">Pro ativado. Seus recursos já estão liberados.</p>}
    {params.get("paid") === "kit" && hasBumpKit && <p role="status" className="text-success">Kit liberado no Guia.</p>}
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="space-y-3 p-4 sm:p-6">
        <CardTitle>Plano atual</CardTitle>
        <p className="text-2xl font-semibold text-pro">{plan}</p>
        {isProActive && <p>Acesso garantido {access}.</p>}
        {!isProActive && <Button variant="pro" onClick={() => setParams({ upgrade: "PROJECTION_2033" })}>Conhecer o plano Pro</Button>}
        {subscription && <div className="space-y-2 border-t pt-3">
          {subscription.provider === "WOOVI" && <p>Pix Automático</p>}
          {subscription.autoRenew ? <>
            <p>Renovação automática ativa{subscription.currentPeriodEnd ? " para " + date(subscription.currentPeriodEnd) : ""}.</p>
            <p className="text-sm">Ao cancelar, você evita a próxima cobrança e mantém o acesso {access}.</p>
            <Button variant="outline" loading={renewal === "busy"} onClick={() => cancel(subscription.id)}>Cancelar renovação automática</Button>
          </> : <p>Renovação automática desativada.</p>}
          {renewal === "done" && <p role="status" className="text-success">Renovação cancelada. Seu acesso continua {access}.</p>}
          {renewal === "error" && <p role="alert" className="text-danger">Não conseguimos confirmar o cancelamento. Tente novamente.</p>}
        </div>}
      </Card>
      <Card className="space-y-3 p-4 sm:p-6">
        <CardTitle>Cartão salvo</CardTitle>
        <p>{savedCard ? [savedCard.brand || "Cartão", savedCard.last4 && "final " + savedCard.last4].filter(Boolean).join(" ") : "Nenhum cartão salvo."}</p>
        <hr />
        <CardTitle>Acesso à conta</CardTitle>
        {linkedProviders.includes("google") ? <p>Google vinculado.</p> :
          <Button variant="outline" loading={google === "busy"} onClick={linkGoogle}>Vincular Google</Button>}
        {google === "error" && <p role="alert">Não foi possível vincular o Google. Tente novamente.</p>}
      </Card>
    </div>
    <Card className="space-y-2 p-4 sm:p-6">
      <CardTitle>Kit Blindagem</CardTitle>
      {hasBumpKit ? <p>Disponível no Guia.</p> : <Button variant="link" className="px-0" onClick={() => setParams({ offer: "BUMP_KIT" })}>Conhecer o Kit por R$ 47,00</Button>}
    </Card>
    <Card className="space-y-3 p-4 sm:p-6">
      <CardTitle>Histórico de pedidos</CardTitle>
      {!orders.length && <p>Você ainda não tem pedidos.</p>}
      <ul className="divide-y">{orders.map(order => <li key={order.id} className="flex flex-wrap justify-between gap-2 py-3">
        <div>
          <p className="font-semibold">{order.product === "FRONT" ? "Lite" : order.product === "BUMP" ? "Kit Blindagem" : "Pro " + plans[order.product]?.label}</p>
          <p className="text-sm text-muted-foreground">{statuses[order.status] ?? order.status}{order.paidAt && " · " + date(order.paidAt)}</p>
          {order.refundStatus && order.refundStatus !== "NONE" && <p className="text-sm">Reembolso · {statuses[order.refundStatus] ?? order.refundStatus}</p>}
        </div>
        <MoneyValue value={order.amountCents / 100} />
      </li>)}</ul>
    </Card>
    {(kit || feature) && <ProUpgradeModal open billing={billing.data} onOpenChange={close}
      {...(kit ? { kit: true as const } : { triggerFeature: feature! })}
      onUpgraded={() => {
        refreshMe()
        billing.retry()
        setParams({ paid: kit ? "kit" : "pro" }, { replace: true })
      }} />}
  </>
}
