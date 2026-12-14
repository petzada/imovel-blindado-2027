import { useRef, useState } from "react"
import { getBilling, type Billing } from "@/lib/api/billing"
import { useResource } from "@/hooks/useResource"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog"
import { LegalDisclaimer } from "./brand/LegalDisclaimer"
import { Button } from "./ui/button"
import { Failure, Loading } from "./RequestState"
import { Checkout } from "./upgrade/Checkout"

const benefits = {
  "5TH_PROPERTY": ["Cadastre seu quinto imóvel", "Com o Pro, acompanhe imóveis ilimitados em vários CPFs."],
  PROJECTION_2033: ["Veja quando a comparação PF × Holding pode mudar", "Projete os custos ano a ano, de 2027 a 2033, e estime o prazo de retorno do ITBI."],
  PDF_DOSSIER: ["Leve seu Dossiê Executivo ao contador", "Exporte em PDF os cenários e a memória de cálculo para validar com seu profissional."],
  CSV_IMPORT: ["Importe o extrato das suas reservas", "Use o CSV do Airbnb ou Booking para acompanhar a receita acumulada e organizar o Carnê-Leão."],
  SPOUSE_SPLIT: ["Simule a divisão entre cônjuges", "Compare a copropriedade de 50% para cada cônjuge com a titularidade individual."],
  STAY_91: ["Compare 90 e 91 dias em toda a carteira", "Simule os dois prazos e veja o ponto de indiferença do portfólio."],
  DAILY_MARKUP: ["Quanto ajustar na diária?", "Estime o preço por anúncio para manter o lucro líquido no cenário simulado."],
  ART_487: ["Compare o art. 487 com o regime regular", "Simule a opção de 3,65% para contratos antigos antes de decidir com seu contador."],
}
export type TriggerFeature = keyof typeof benefits
export function parseFeature(value: string | null): TriggerFeature | undefined {
  if (value === "GUIDE") return "PROJECTION_2033"
  return value && Object.hasOwn(benefits, value) ? value as TriggerFeature : undefined
}

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onUpgraded: () => void
  restoreFocus?: () => void
  preview?: React.ReactNode
  billing?: Billing
} & ({ triggerFeature: TriggerFeature; kit?: false } | { kit: true; triggerFeature?: never })

export function ProUpgradeModal(props: Props) {
  if (!props.open) return null
  return <Offer {...props} />
}

function Offer(props: Props) {
  const [busy, setBusy] = useState(false)
  const opener = useRef(document.activeElement)
  const [title, description] = props.kit
    ? ["Kit Blindagem · R$ 47", "Pagamento único. Receba o checklist do Carnê-Leão, o guia do extrato Airbnb e minutas para contratos acima de 90 dias."]
    : benefits[props.triggerFeature]
  const close = () => { if (!busy) props.onOpenChange(false) }
  const content = (billing: Billing) => {
    if (props.kit ? billing.entitlement.hasBumpKit : billing.entitlement.isProActive)
      return <p role="status">Este acesso já está liberado na sua conta.</p>
    return <Checkout kit={!!props.kit} savedCard={billing.savedCard} busy={busy} setBusy={setBusy}
      paid={() => { props.onOpenChange(false); props.onUpgraded() }} />
  }
  return <Dialog open onOpenChange={close}>
    <DialogContent className="max-w-2xl grid-cols-1" onCloseAutoFocus={event => {
      event.preventDefault()
      if (props.restoreFocus) return props.restoreFocus()
      if (opener.current instanceof HTMLElement && opener.current.isConnected && opener.current !== document.body)
        opener.current.focus()
      else document.getElementById("conteudo")?.focus()
    }}>
      <DialogHeader>
        <span className="text-sm font-semibold text-pro">{props.kit ? "Oferta adicional" : "ImóvelBlindado Pro"}</span>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {props.preview}
      {props.billing ? content(props.billing) : <BillingLoader>{content}</BillingLoader>}
      <Button variant="link" disabled={busy} onClick={close}>Agora não, manter meu acesso atual</Button>
      <LegalDisclaimer variant="compact" />
    </DialogContent>
  </Dialog>
}

function BillingLoader({ children }: { children: (billing: Billing) => React.ReactNode }) {
  const billing = useResource(getBilling)
  if (billing.failed) return <Failure subject="as formas de pagamento" retry={billing.retry} />
  return billing.data ? children(billing.data) : <Loading />
}
