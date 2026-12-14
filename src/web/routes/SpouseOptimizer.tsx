import { simulateSpouseSplit } from "@tax-engine/index"
import { Comparison, Highlight, Panel, Simulation, type Inputs } from "@/components/simulators/Simulation"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatBRL } from "@/lib/utils"

export default function SpouseOptimizer() {
  return <Simulation title="Divisão entre cônjuges" simulator={Spouses} required="SPOUSE_SPLIT" />
}

function Spouses({ properties, ipcaFactor }: Inputs) {
  const result = simulateSpouseSplit({
    properties, ipcaFactor, spouseA: { otherMonthlyTaxableIncome: 0 }, spouseB: { otherMonthlyTaxableIncome: 0 },
  })
  const individual = result.modeBIndividualOwnership
  const names = (ids: string[]) => properties.filter(p => ids.includes(p.id)).map(p => p.name).join(", ") || "Nenhum imóvel"
  return <>
    <aside className="space-y-1 rounded-panel bg-warning-soft p-4 text-warning">
      <h2 className="font-semibold">Consulte um advogado registrado na OAB</h2>
      <p>{result.legalWarning}</p>
    </aside>
    <p>As duas hipóteses usam a carteira inteira, sem outras rendas. Com tudo no CPF A, os tributos estimados são de {formatBRL(result.baselineSingleCpf.totalTaxAnnual)} por ano.</p>
    <Tabs defaultValue="A">
      <TabsList aria-label="Regime de titularidade" className="grid lg:grid-cols-2">
        <TabsTrigger value="A">Modo A: Copropriedade 50%/50% (Art. 263 §3º)</TabsTrigger>
        <TabsTrigger value="B">Modo B: Titularidade Individual/Usufruto</TabsTrigger>
      </TabsList>
      {[result.modeACoOwnership, individual].map((mode, index) => {
        const { cpfA: a, cpfB: b } = mode
        const key = index === 0 ? "A" : "B"
        return <TabsContent key={key} value={key}>
          <Panel>
            <Highlight label="Economia anual estimada em relação ao CPF único" value={mode.annualSavingsVsBaseline} />
            {index === 0 ? <p>Cada imóvel conta para os dois CPFs. Cada cônjuge recebe metade da receita.</p> :
              <div className="space-y-2 wrap-anywhere">
                <p>Distribuição simulada para imóveis de titularidade ou usufruto exclusivo</p>
                <p><strong>CPF A</strong> · {names(individual.cpfAPropertyIds)}</p>
                <p><strong>CPF B</strong> · {names(individual.cpfBPropertyIds)}</p>
              </div>}
            <Comparison caption={"Modo " + key + " · Valores anuais de 2027"} columns={["CPF A", "CPF B"]}
              rows={[
                ["Imóveis", String(a.propertiesCount), String(b.propertiesCount)],
                ["Receita", a.annualGrossRevenue, b.annualGrossRevenue],
                ["CBS e IBS", a.ibsCbsAnnual, b.ibsCbsAnnual],
                ["IRPF marginal", a.irpfMarginalAnnual, b.irpfMarginalAnnual],
              ]} total={["Tributos", a.totalTaxAnnual, b.totalTaxAnnual]} />
            <p className="fiscal-nums font-semibold">Tributos do casal · {formatBRL(mode.combinedTotalTaxAnnual)}</p>
          </Panel>
        </TabsContent>
      })}
    </Tabs>
  </>
}
