import { ExportDossierButton } from "@/components/ExportDossierButton"
import { lazy, Suspense, useState } from "react"
import { comparePfVsHolding, IVA_2033_TARGET_RATES, LEGAL_CONSTANTS as defaults, type IvaScenario } from "@tax-engine/index"
import { Comparison, Highlight, Panel, Preview, Range, Simulation, type Inputs } from "@/components/simulators/Simulation"
import { CardTitle } from "@/components/ui/card"
import { Loading } from "@/components/RequestState"
import { formatBRL, formatPercent } from "@/lib/utils"
import { monthlyCredits } from "@/lib/fiscal-adapters"

const Projection = lazy(() => import("@/components/simulators/Projection"))

export default function HoldingCompare() {
  return <Simulation title="PF × Holding" simulator={Holding} />
}

function Holding({ portfolio, ipca, properties, ipcaFactor, pro }: Inputs) {
  const [scenario, setScenario] = useState<IvaScenario>("BASE")
  const [itbi, setItbi] = useState<number>(defaults.HOLDING_DEFAULT_ITBI_RATE)
  const [notary, setNotary] = useState<number>(defaults.HOLDING_DEFAULT_NOTARY_RATE)
  const [accounting, setAccounting] = useState<number>(defaults.HOLDING_DEFAULT_ACCOUNTING_MONTHLY)
  const [setup, setSetup] = useState<number>(defaults.HOLDING_DEFAULT_SETUP_COST)
  const [income, setIncome] = useState(0)
  const registeredCredits = monthlyCredits(properties)
  const [credits, setCredits] = useState(registeredCredits)
  const holdingConfig = {
    itbiRate: itbi, notaryRegistryRate: notary, monthlyAccountingFee: accounting,
    setupAndCertificateCost: setup, pjMonthlyIbsCbsCreditOverride: credits,
  }
  const result = comparePfVsHolding({
    properties: pro ? properties : properties.map(p => ({ ...p, monthlyIbsCbsCreditOverride: 0 })),
    ipcaFactor, otherMonthlyTaxableIncome: pro ? income : 0, scenario, years: pro ? undefined : [2027],
    holdingConfig: pro ? holdingConfig : { monthlyAccountingFee: 0, dividendDistributionRatio: 0 },
  })
  const { pf, holding, annualSavingsWithHolding: savings } = result.year2027
  const costs = result.transitionCosts
  const rows: [string, number | string, number | string][] = [
    ["IRPF / IRPJ + CSLL", pf.irpfMarginalAnnual, holding.irpjCsllAnnual],
    ["CBS e IBS", pf.ibsCbsAnnual, holding.ibsCbsAnnual],
  ]
  if (pro) rows.push(["Contabilidade", "—", holding.accountingAnnual],
    ["IRRF sobre dividendos", "—", holding.dividendIrrfAnnual],
    ["Complemento IRPFM", pf.irpfmComplementAnnual, holding.irpfmComplementAnnual])
  return <>
    <Panel>
      <Highlight label="Saldo anual ao migrar para holding · 2027" value={savings} />
      <p>{savings === 0 ? "Custos iguais" : savings > 0 ? "Holding com menor custo" : "PF com menor custo"} em 2027, antes da transição.</p>
      <Comparison caption="Custo anual estimado · 2027 · Lucro presumido" columns={["PF", "Holding"]}
        rows={rows} total={["Total", pf.totalCostAnnual, holding.totalCostAnnual]} />
      <p className="text-sm text-muted-foreground">Simulação com todos os imóveis integrais em um único CPF ou CNPJ.
        {!pro && " O básico considera só tributos da locação, sem créditos, outras rendas, distribuição de lucros ou contabilidade."}</p>
    </Panel>
    <ExportDossierButton portfolio={portfolio} ipca={ipca} options={{ scenario, holdingConfig, otherMonthlyTaxableIncome: income }} />
    {pro ? <>
      <Panel>
        <CardTitle>Premissas da projeção</CardTitle>
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-2">Alíquota padrão do IVA em 2033</legend>
          {Object.entries(IVA_2033_TARGET_RATES).map(([key, rate]) =>
            <label key={key} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-input px-3 has-checked:bg-muted">
              <input type="radio" name="scenario" checked={scenario === key} onChange={() => setScenario(key as IvaScenario)} />
              {formatPercent(rate, 1)}
            </label>)}
        </fieldset>
        <div className="grid gap-x-8 lg:grid-cols-2">
          <Range label="ITBI" value={itbi} onChange={setItbi} max={0.1} step={0.001} />
          <Range label="Cartório" value={notary} onChange={setNotary} max={0.05} step={0.001} />
          <Range money label="Contabilidade mensal" value={accounting} onChange={setAccounting} max={3000} step={25} />
          <Range money label="Abertura e certificado" value={setup} onChange={setSetup} max={20000} step={100} />
          <Range money label="Créditos CBS mensais da PJ" value={credits} onChange={setCredits} max={Math.max(20000, registeredCredits)} step={0.01} />
          <Range money label="Outras rendas tributáveis mensais" value={income} onChange={setIncome} max={100000} step={100} />
        </div>
      </Panel>
      <Panel>
        <CardTitle>Projeção de custos · 2027–2033</CardTitle>
        <Suspense fallback={<Loading />}><Projection projections={result.projections} /></Suspense>
        <p>Saldo acumulado da holding após a transição <strong className="fiscal-nums">{formatBRL(result.totalNetSavings2027To2033)}</strong>.</p>
        <p>{result.firstAdvantageousYear ? "Primeiro ano com menor custo recorrente na holding: " + result.firstAdvantageousYear + "." :
          "A holding não apresenta custo recorrente menor no período."}</p>
      </Panel>
      <Panel>
        <CardTitle>Lei 15.270/2025 e retorno do investimento · 2027</CardTitle>
        <p>O total inclui o IRRF sobre a distribuição integral dos lucros e o complemento de IRPFM indicados na tabela.</p>
        {properties.some(p => !p.marketValue) && <p className="rounded-control bg-warning-soft p-3 text-warning">
          Há imóveis sem valor de mercado. Complete o cadastro para estimar o custo integral da transição.</p>}
        <dl className="fiscal-nums">
          {Object.entries({ "Valor dos imóveis": result.totalPortfolioMarketValue, ITBI: costs.itbi, Cartório: costs.notaryRegistry,
            "Abertura e certificado": costs.setupAndCertificate, "Total da transição": costs.totalTransitionCost }).map(([label, value]) =>
            <div key={label} className="flex flex-wrap justify-between gap-2 border-t py-2"><dt>{label}</dt><dd>{formatBRL(value)}</dd></div>)}
        </dl>
        <p className="font-semibold">Payback com o saldo de 2027 · {result.paybackMonths2027 === null ? "Sem retorno estimado" :
          result.paybackMonths2027.toLocaleString("pt-BR") + " meses"}</p>
      </Panel>
    </> : <>
      <Preview feature="Projeção de custos de 2027 a 2033" triggerFeature="PROJECTION_2033" />
      <Preview feature="Lei 15.270/2025, IRPFM e payback do ITBI" triggerFeature="PROJECTION_2033" />
    </>}
  </>
}
