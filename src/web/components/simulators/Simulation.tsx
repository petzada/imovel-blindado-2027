import { formatMonth } from "@/lib/format"
import { useId, useState, type ComponentType, type ReactNode } from "react"
import { Link } from "react-router-dom"
import type { PropertyInput } from "@tax-engine/index"
import { ProLock } from "@/components/brand/ProLock"
import { MoneyValue } from "@/components/brand/MoneyValue"
import { Failure, Loading } from "@/components/RequestState"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { Table, TableCaption, TableHead, TableHeader, TableRow, TableCell, TableFooter } from "@/components/ui/table"
import { useResource } from "@/hooks/useResource"
import { getPortfolio } from "@/lib/api/portfolio"
import { getIpca } from "@/lib/api/ipca"
import { useAccount } from "@/hooks/useAccount"
import { ProUpgradeModal } from "@/components/ProUpgradeModal"
import type { Ipca, PropertyDTO } from "@/lib/api/types"
import { fromRangeUnits, rangeUnits, simulatePortfolio, toSimulationProperty } from "@/lib/fiscal-adapters"
import { formatBRL, formatPercent } from "@/lib/utils"

type Feature = "ART_487" | "PROJECTION_2033" | "SPOUSE_SPLIT" | "DAILY_MARKUP" | "STAY_91"
export function Preview({ feature, triggerFeature }: { feature: string; triggerFeature: Feature }) {
  const { refreshMe } = useAccount()
  const [open, setOpen] = useState(false)
  return <>
    <ProLock locked feature={feature} onUpgrade={() => setOpen(true)}>
      <div className="flex h-64 items-end gap-3 p-6">
        {[25, 40, 38, 56, 65, 73, 94].map(height =>
          <div key={height} className="flex-1 rounded-t-control bg-accent" style={{ height: height + "%" }} />)}
      </div>
    </ProLock>
    <ProUpgradeModal open={open} onOpenChange={setOpen} triggerFeature={triggerFeature} onUpgraded={refreshMe} />
  </>
}

export type Inputs = { portfolio: PropertyDTO[]; ipca: Ipca; properties: PropertyInput[]; ipcaFactor: number; pro: boolean; taxpayer: boolean }
type Screen = { title: string; simulator: ComponentType<Inputs>; required?: Feature; shortOnly?: boolean }

export function Simulation({ title, required, ...props }: Screen) {
  const { entitlement } = useAccount()
  return <>
    <h1 className="text-2xl font-semibold sm:text-[32px]">{title} · 2027</h1>
    {!entitlement.isProActive && required ? <Preview feature={title} triggerFeature={required} /> :
      entitlement.tier === "FREE" ? <Button asChild><Link to="/app/conta">Conhecer Lite e Pro</Link></Button> :
      <PortfolioInputs {...props} pro={entitlement.isProActive} />}
  </>
}

function PortfolioInputs({ simulator: Calculator, shortOnly, pro }: Pick<Screen, "simulator" | "shortOnly"> & { pro: boolean }) {
  const portfolio = useResource(getPortfolio)
  const ipca = useResource(getIpca)
  if (portfolio.failed) return <Failure subject="os imóveis" retry={portfolio.retry} />
  if (!portfolio.data) return <Loading />
  const all = portfolio.data.properties
  const properties = all.filter(p => !shortOnly || p.rentalType === "SHORT_STAY").map(toSimulationProperty)
  if (!properties.length) return <Panel>
    <CardTitle>{all.length ? "Cadastre um imóvel de temporada para simular." : "Você ainda não cadastrou imóveis."}</CardTitle>
    <Button asChild><Link to="/app/imoveis">Cadastrar imóvel</Link></Button>
  </Panel>
  if (ipca.failed) return <Failure subject="o IPCA" retry={ipca.retry} />
  if (!ipca.data) return <Loading />
  return <>
    <Calculator portfolio={all} ipca={ipca.data} properties={properties} ipcaFactor={ipca.data.cumulativeFactor} pro={pro}
      taxpayer={!!shortOnly && simulatePortfolio(all, ipca.data.cumulativeFactor).trigger.isPfTaxpayerIbsCbs} />
    <p className="text-sm text-muted-foreground">Simulação com valores mensais constantes · IPCA até {formatMonth(ipca.data.referenceMonth)} (BCB, SGS 433).</p>
  </>
}

export function Panel({ children }: { children: ReactNode }) {
  return <Card className="min-w-0 space-y-4 p-4 sm:p-6">{children}</Card>
}

export function Highlight({ label, value }: { label: string; value: number }) {
  return <div role="status" className="space-y-1">
    <p className="font-medium">{label}</p>
    <MoneyValue value={value} className="block overflow-x-auto text-2xl font-bold sm:text-3xl" />
  </div>
}

export function Range({ label, value, onChange, max, step, money = false }: {
  label: string; value: number; onChange: (v: number) => void; max: number; step: number; money?: boolean
}) {
  const id = useId()
  const text = money ? formatBRL(value) : formatPercent(value)
  const [draft, setDraft] = useState<string>()
  const maxUnits = rangeUnits(max, money)
  const stepUnits = rangeUnits(step, money)
  const units = rangeUnits(value, money)
  return <div>
    <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
      <label htmlFor={id}>{label} ({money ? "R$" : "%"})</label>
      <input type="number" inputMode="decimal" min={0} max={maxUnits} step={stepUnits}
        aria-label={label + (money ? " em reais" : " em porcentagem")}
        className="fiscal-nums h-11 w-32 rounded-control border border-input px-2 text-right text-base invalid:border-danger"
        value={draft ?? units} onBlur={() => setDraft(undefined)}
        onChange={e => {
          const field = e.currentTarget
          setDraft(field.value)
          if (field.value && field.validity.valid) onChange(fromRangeUnits(field.valueAsNumber, money))
        }} />
    </div>
    <input id={id} type="range" className="h-11 w-full cursor-pointer accent-accent" min={0} max={max}
      step={step} value={value} aria-valuetext={text} onChange={e => onChange(e.currentTarget.valueAsNumber)} />
  </div>
}

type Row = [string, ReactNode, ReactNode]
export function Comparison({ caption, columns, rows, total }: {
  caption: string; columns: [string, string]; rows: Row[]; total?: Row
}) {
  function render([name, left, right]: Row) {
    return <TableRow key={name}>
      <TableHead scope="row">{name}</TableHead>
      {[left, right].map((cell, i) => <TableCell key={i} className="text-right whitespace-nowrap">
        {typeof cell === "number" ? <MoneyValue value={cell} /> : cell}
      </TableCell>)}
    </TableRow>
  }
  return <Table aria-label={caption}>
    <TableCaption>{caption}</TableCaption>
    <TableHeader><TableRow><TableHead>Referência</TableHead>
      {columns.map(c => <TableHead key={c} className="text-right">{c}</TableHead>)}
    </TableRow></TableHeader>
    <tbody>{rows.map(render)}</tbody>
    {total && <TableFooter>{render(total)}</TableFooter>}
  </Table>
}
