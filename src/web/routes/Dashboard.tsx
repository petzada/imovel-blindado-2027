import { formatMonth } from "@/lib/format"
import { ExportDossierButton } from "@/components/ExportDossierButton"
import { Link, useOutletContext } from "react-router-dom"
import { ArrowRight, HousePlus } from "lucide-react"
import { MoneyValue } from "@/components/brand/MoneyValue"
import { TriggerSemaphore } from "@/components/brand/TriggerSemaphore"
import { Failure, Loading } from "@/components/RequestState"
import { Card, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { getPortfolio } from "@/lib/api/portfolio"
import { getIpca } from "@/lib/api/ipca"
import { getLedger } from "@/lib/api/ledger"
import type { Me } from "@/lib/api/types"
import { useResource } from "@/hooks/useResource"
import { reais, simulatePortfolio } from "@/lib/fiscal-adapters"
import { formatPercent } from "@/lib/utils"

function RevenueBar({ label, amount, ceiling, surge }: {
  label: string; amount: number; ceiling: number; surge: number
}) {
  const ratio = amount / ceiling
  const marker = (ceiling / surge * 100) + "%"
  return <div className="space-y-3">
    <div className="flex flex-wrap justify-between gap-2 text-sm">
      <span>{label}</span><span className="fiscal-nums font-semibold">{formatPercent(ratio)} do teto</span>
    </div>
    <MoneyValue className="block overflow-x-auto text-2xl font-bold sm:text-3xl" value={amount} />
    <div className="relative pt-1">
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={surge}
        aria-valuenow={Math.min(amount, surge)} aria-valuetext={formatPercent(ratio) + " do teto"}
        className="h-3 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-accent" style={{ width: Math.min(100, amount / surge * 100) + "%" }} />
      </div>
      <span style={{ left: marker }} className="absolute top-0 h-5 border-l-2 border-primary" />
      <span className="absolute top-0 right-0 h-5 border-l-2 border-primary" />
      <div className="relative mt-2 flex justify-between text-xs fiscal-nums">
        <span>0%</span><span style={{ left: marker }} className="absolute -translate-x-full">100%</span><span>120%</span>
      </div>
    </div>
  </div>
}

function Ledger({ ceiling, surge }: { ceiling: number; surge: number }) {
  const ledger = useResource(getLedger)
  if (ledger.failed) return <Failure subject="o acumulado do ano" retry={ledger.retry} />
  if (ledger.data === undefined) return <Loading />
  return <Card className="space-y-4 p-4 sm:p-6">
    <CardTitle>Acumulado no ano · {ledger.data?.year ?? new Date().getFullYear()}</CardTitle>
    {ledger.data?.months.length ?
      <RevenueBar label="Receita bruta importada" amount={reais(ledger.data.ytdGrossCents)} ceiling={ceiling} surge={surge} /> :
      <p className="text-muted-foreground">Nenhum dado importado neste ano.</p>}
    <Button asChild variant="outline"><Link to="/app/csv">Importar CSV</Link></Button>
  </Card>
}

function Amount({ label, value }: { label: string; value: number }) {
  return <div className="flex flex-wrap items-baseline justify-between gap-2 border-t py-3 text-sm">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="ml-auto overflow-x-auto font-semibold"><MoneyValue value={value} /></dd>
  </div>
}

export default function Dashboard() {
  const { entitlement } = useOutletContext<Me>()
  const portfolio = useResource(getPortfolio)
  const ipca = useResource(getIpca)
  if (portfolio.failed) return <Failure subject="os imóveis" retry={portfolio.retry} />
  if (ipca.failed) return <Failure subject="o IPCA" retry={ipca.retry} />
  if (!portfolio.data || !ipca.data) return <Loading />
  const { properties } = portfolio.data
  const { annual, tax, trigger, count } = simulatePortfolio(properties, ipca.data.cumulativeFactor)
  const ceiling = trigger.thresholdRevenueAnnual
  const surge = trigger.surgeThresholdRevenueAnnual
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-semibold sm:text-[32px]">Painel fiscal · 2027</h1>
      {!!properties.length && <Button asChild variant="outline"><Link to="/app/imoveis">Gerenciar imóveis <ArrowRight aria-hidden /></Link></Button>}
    </div>
    {!properties.length ? <Card className="space-y-4 p-6">
      <HousePlus aria-hidden className="text-accent" />
      <CardTitle>Você ainda não cadastrou imóveis.</CardTitle>
      <p>Informe a receita mensal para simular o enquadramento do seu CPF em 2027.</p>
      <Button asChild><Link to="/app/imoveis">Cadastrar imóvel</Link></Button>
    </Card> : <>
      <ExportDossierButton portfolio={properties} ipca={ipca.data} />
      <TriggerSemaphore status={trigger.status} label="Simulação do art. 251 em 2027"
        description={trigger.message + (trigger.status === "RED" ? " Valide a projeção com seu contador." : "")} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Card className="min-w-0 space-y-5 p-4 sm:p-6">
          <RevenueBar label="Receita anual estimada do titular" amount={annual} ceiling={ceiling} surge={surge} />
          <dl>
            <Amount label="Teto corrigido · 100%" value={ceiling} />
            <Amount label="Limite adicional · 120%" value={surge} />
            {annual < ceiling && <Amount label="Margem até o teto" value={ceiling - annual} />}
          </dl>
          <p className="text-sm text-muted-foreground">IPCA até {formatMonth(ipca.data.referenceMonth)} · BCB, série SGS 433</p>
        </Card>
        <Card className="min-w-0 space-y-4 p-4 sm:p-6">
          <CardTitle>CBS e IBS estimados · 2027</CardTitle>
          <dl>
            <Amount label="Débito mensal" value={tax.totalGrossDebitMonthly} />
            <Amount label="Créditos mensais" value={tax.totalCreditsMonthly} />
            <Amount label="Líquido mensal" value={tax.totalNetTaxMonthly} />
            <Amount label="Líquido anual" value={tax.totalNetTaxAnnual} />
          </dl>
          <details className="text-sm text-muted-foreground">
            <summary className="min-h-11 cursor-pointer font-semibold text-accent">Premissas da simulação</summary>
            A projeção repete em 2026 e 2027 os mesmos aluguéis mensais, incluindo a limpeza de temporada.
            Considera a participação do titular em {count} de {properties.length} imóveis. O acumulado importado é exibido separadamente quando disponível.
          </details>
        </Card>
      </div>
    </>}
    {entitlement.isProActive && <Ledger ceiling={ceiling} surge={surge} />}
  </>
}
