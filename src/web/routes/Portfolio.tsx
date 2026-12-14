import { useRef, useState } from "react"
import { useAccount } from "@/hooks/useAccount"
import { LockKeyhole, Pencil, Plus, Trash2 } from "lucide-react"
import { PropertyEditor, rentals, type EditorAction } from "@/components/PropertyEditor"
import { ProUpgradeModal } from "@/components/ProUpgradeModal"
import { MoneyValue } from "@/components/brand/MoneyValue"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { Failure, Loading } from "@/components/RequestState"
import { getPortfolio } from "@/lib/api/portfolio"
import { getIpca } from "@/lib/api/ipca"
import { reais } from "@/lib/fiscal-adapters"
import { useResource } from "@/hooks/useResource"

export default function Portfolio() {
  const { entitlement, refreshMe } = useAccount()
  const portfolio = useResource(getPortfolio)
  const ipca = useResource(getIpca)
  const [action, setAction] = useState<EditorAction>()
  const [upgrade, setUpgrade] = useState(false)
  const [notice, setNotice] = useState("")
  const opener = useRef<HTMLElement | null>(null)
  const add = useRef<HTMLButtonElement>(null)
  if (portfolio.failed) return <Failure subject="os imóveis" retry={portfolio.retry} />
  if (!portfolio.data) return <Loading />
  const { properties, limit } = portfolio.data
  const full = limit !== null && properties.length >= limit
  function start(button: HTMLElement, next: EditorAction) {
    opener.current = button
    setNotice("")
    if (next.mode === "create" && full) setUpgrade(true)
    else setAction(next)
  }
  function restoreFocus() {
    if (opener.current?.isConnected) opener.current.focus()
    else add.current?.focus()
  }
  return <>
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold sm:text-[32px]">Meus imóveis</h1>
        <p className="text-sm text-muted-foreground">{properties.length}{limit !== null && " de " + limit} cadastrados</p>
      </div>
      <Button ref={add} onClick={e => start(e.currentTarget, { mode: "create" })}>
        {full ? <LockKeyhole aria-hidden /> : <Plus aria-hidden />}
        {full ? "Adicionar com Pro" : properties.length ? "Adicionar imóvel" : "Cadastrar imóvel"}
      </Button>
    </div>
    {full && <p className="rounded-control bg-pro-soft p-3 text-sm text-pro">Limite do plano atingido. Você ainda pode editar ou excluir imóveis.</p>}
    {ipca.failed && <Failure subject="o IPCA para a simulação" retry={ipca.retry} />}
    <div role="status" className="text-success empty:hidden">{notice}</div>
    {!properties.length && <Card className="p-6">Você ainda não cadastrou imóveis.</Card>}
    <ul className="grid gap-4">
      {properties.map(property => <li key={property.id}>
        <Card className="flex flex-wrap items-center gap-4 p-4 sm:p-6">
          <div className="min-w-0 flex-auto">
            <CardTitle className="wrap-anywhere">{property.name}</CardTitle>
            <p className="text-sm text-muted-foreground">{rentals[property.rentalType]}</p>
          </div>
          <div className="ml-auto text-right">
            <p className="text-sm text-muted-foreground">Aluguel mensal</p>
            <MoneyValue value={reais(property.monthlyGrossCents)} className="font-semibold" />
          </div>
          <div className="flex gap-2">
            <Button variant="outline" aria-label={"Editar " + property.name}
              onClick={e => start(e.currentTarget, { mode: "edit", property })}><Pencil aria-hidden />Editar</Button>
            <Button variant="ghost" className="text-danger" aria-label={"Excluir " + property.name}
              onClick={e => start(e.currentTarget, { mode: "delete", property })}><Trash2 aria-hidden />Excluir</Button>
          </div>
        </Card>
      </li>)}
    </ul>
    {action && <PropertyEditor action={action} properties={properties} factor={ipca.data?.cumulativeFactor} isPro={entitlement.isProActive}
      close={() => setAction(undefined)} restoreFocus={restoreFocus}
      upgrade={() => { setAction(undefined); setUpgrade(true); portfolio.retry() }}
      saved={updated => {
        portfolio.setData({ properties: updated, limit })
        setAction(undefined)
        setNotice(action.mode === "delete" ? "Imóvel excluído." : "Imóvel salvo.")
      }} />}
    <ProUpgradeModal triggerFeature="5TH_PROPERTY" open={upgrade} onOpenChange={setUpgrade}
      restoreFocus={restoreFocus} onUpgraded={() => { refreshMe(); portfolio.retry() }} />
  </>
}
