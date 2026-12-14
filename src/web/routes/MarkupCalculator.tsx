import { useId, useState } from "react"
import { calculateDailyMarkup } from "@tax-engine/index"
import { Highlight, Panel, Range, Simulation, type Inputs } from "@/components/simulators/Simulation"
import { Input } from "@/components/ui/input"
import { CardTitle } from "@/components/ui/card"
import { parseCents, reais } from "@/lib/fiscal-adapters"
import { formatBRL, formatPercent } from "@/lib/utils"

export default function MarkupCalculator() {
  return <Simulation title="Markup de diária" simulator={Listings} required="DAILY_MARKUP" shortOnly />
}

function Listings({ properties, taxpayer }: Inputs) {
  return <>
    <p>Informe a diária de cada anúncio para manter o mesmo líquido após a comissão e os tributos. O enquadramento inicial segue o painel do titular.</p>
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {properties.map(p => <Listing key={p.id} name={p.name} taxpayer={taxpayer} />)}
    </div>
  </>
}

function Listing({ name, taxpayer }: { name: string; taxpayer: boolean }) {
  const id = useId()
  const [price, setPrice] = useState("")
  const [fee, setFee] = useState(0.15)
  const [taxable, setTaxable] = useState(taxpayer)
  const cents = parseCents(price)
  const invalid = !!price && !cents
  const result = cents ? calculateDailyMarkup({
    currentDailyRate: reais(cents), platformFeeRate: fee, effectiveIbsCbsRate: taxable ? undefined : 0,
  }) : null
  return <Panel>
    <section aria-labelledby={id + "-title"} className="space-y-4">
      <CardTitle id={id + "-title"} className="wrap-anywhere">{name}</CardTitle>
      <div className="space-y-2">
        <label htmlFor={id}>Diária atual (R$)</label>
        <Input id={id} inputMode="decimal" placeholder="Ex. 350,00" value={price} aria-invalid={invalid}
          aria-describedby={invalid ? id + "-error" : undefined} onChange={e => setPrice(e.target.value)}
          onBlur={() => cents && setPrice(reais(cents).toLocaleString("pt-BR", { minimumFractionDigits: 2 }))} />
        {invalid && <p role="alert" className="text-sm text-danger" id={id + "-error"}>Informe uma diária positiva com até duas casas decimais.</p>}
      </div>
      <Range label="Comissão da plataforma" value={fee} onChange={setFee} max={0.5} step={0.001} />
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" checked={taxable} onChange={e => setTaxable(e.target.checked)} />
        Aplicar CBS e IBS de temporada
      </label>
      {result && <>
        <Highlight label="Nova diária mínima · 2027" value={result.newDailyRate} />
        <p className="fiscal-nums">Acréscimo de {formatBRL(result.absoluteIncrease)} ({formatPercent(result.percentageIncreaseRate)})</p>
        <p className="text-sm text-muted-foreground">CBS e IBS de {formatPercent(result.effectiveIbsCbsRate)} · Líquido de referência {formatBRL(result.baselineNetPerDaily)} antes do IR.</p>
      </>}
    </section>
  </Panel>
}
