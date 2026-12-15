import { useState } from "react"
import { simulate90vs91Days } from "@tax-engine/index"
import { Comparison, Highlight, Panel, Preview, Range, Simulation, type Inputs } from "@/components/simulators/Simulation"
import { formatPercent } from "@/lib/utils"

export default function Stay91Simulator() {
  return <Simulation title="90 × 91 dias" simulator={Stay} shortOnly />
}

function Stay({ properties, ipcaFactor, pro, taxpayer }: Inputs) {
  const [ids, setIds] = useState(() => pro ? properties.map(p => p.id) : [properties[0]!.id])
  const [discount, setDiscount] = useState(0.15)
  const [reduction, setReduction] = useState(0)
  const [taxable, setTaxable] = useState(taxpayer)
  const result = simulate90vs91Days({
    properties, ipcaFactor, propertyIdsToConvert: ids, isIbsCbsTaxpayer: taxable,
    expectedGrossDiscountRate: discount, expectedOperatingExpenseReductionRate: reduction,
  })
  return <>
    <Panel>
      <fieldset>
        <legend className="font-semibold">{pro ? "Imóveis de temporada a converter" : "Escolha um imóvel de temporada"}</legend>
        {properties.map(p => <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-3 wrap-anywhere">
          <input type={pro ? "checkbox" : "radio"} name="imovel" checked={ids.includes(p.id)}
            onChange={e => setIds(!pro ? [p.id] : e.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id))} />
          {p.name}
        </label>)}
      </fieldset>
      <div className="grid gap-x-8 lg:grid-cols-2">
        <Range label="Desconto na receita bruta" value={discount} onChange={setDiscount} max={1} step={0.005} />
        <Range label="Redução das despesas" value={reduction} onChange={setReduction} max={1} step={0.005} />
      </div>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" checked={taxable} onChange={e => setTaxable(e.target.checked)} />
        Simular como contribuinte de CBS e IBS
      </label>
      <p className="text-sm text-muted-foreground">Valores integrais dos anúncios selecionados. O enquadramento inicial segue o painel do titular. IR marginal de 27,50%.</p>
    </Panel>
    {!ids.length ? <p role="status">Selecione ao menos um imóvel para comparar.</p> : <Panel>
      <Highlight label="Variação do caixa líquido mensal com 91 dias ou mais" value={result.totalNetCashDifferenceMonthly} />
      <Comparison caption="Estimativa mensal · 2027" columns={["Até 90 dias", "91 dias ou mais"]}
        rows={[["CBS e IBS", result.totalShortStayIbsCbsMonthly, result.totalLongTermIbsCbsMonthly]]}
        total={["Caixa líquido", result.totalShortStayNetCashMonthly, result.totalLongTermNetCashMonthly]} />
      {pro && <p className="rounded-control bg-muted p-4">Ponto de indiferença · <strong className="fiscal-nums">
        {formatPercent(result.portfolioIndifferenceDiscountRate)}</strong> de desconto na receita bruta para manter o caixa líquido.</p>}
    </Panel>}
    {!pro && <Preview feature="Portfólio completo e ponto de indiferença" triggerFeature="STAY_91" />}
  </>
}
