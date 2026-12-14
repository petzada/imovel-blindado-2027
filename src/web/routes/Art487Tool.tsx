import { useState } from "react"
import { MoneyValue } from "@/components/brand/MoneyValue"
import { Preview } from "@/components/simulators/Simulation"
import { Card, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useAccount } from "@/hooks/useAccount"
import { compareArt487, LEGAL_CONSTANTS, parseCents, reais } from "@/lib/fiscal-adapters"
import { formatPercent } from "@/lib/utils"

export default function Art487Tool() {
  const { entitlement } = useAccount()
  return <>
    <h1 className="text-2xl font-semibold sm:text-[32px]">Art. 487 · Contratos anteriores a 16/01/2025</h1>
    <p>Compare a opção irretratável de 3,65% sobre o aluguel bruto com o regime regular, de 3,15% a 8,25% no cenário base.</p>
    {entitlement.isProActive ? <Contract /> : <Preview feature="Comparação do art. 487 · Exemplo fictício" triggerFeature="ART_487" />}
  </>
}

export function Contract() {
  const [start, setStart] = useState("2024-10-10")
  const [end, setEnd] = useState("2028-10-10")
  const [rent, setRent] = useState("5.000,00")
  const [residential, setResidential] = useState(true)
  const cents = parseCents(rent)
  const startError = !start || start.length !== 10 || start >= LEGAL_CONSTANTS.ART487_CONTRACT_CUTOFF_DATE
  const endError = !end || end < "2027-01-01" || end.length !== 10
  const result = cents && !startError && !endError ? compareArt487({
    contractStartDate: start, contractEndDate: end, monthlyRent: reais(cents),
    rentalType: residential ? "RESIDENTIAL_LONG" : "COMMERCIAL",
    ipcaFactor: LEGAL_CONSTANTS.DEFAULT_IPCA_FACTOR_DEC_2026,
  }) : null
  return <>
    <Card className="space-y-4 p-4 sm:p-6">
      <CardTitle>Dados do contrato</CardTitle>
      <p className="text-sm text-muted-foreground">Substitua os dados de exemplo para atualizar a simulação.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <label htmlFor="signed">Assinatura<Input id="signed" type="date" required max="2025-01-15" value={start}
          onChange={e => setStart(e.target.value)} aria-invalid={startError} aria-describedby={startError ? "signed-error" : undefined} />
          {startError && <span id="signed-error" className="text-danger">Informe uma data anterior a 16/01/2025.</span>}</label>
        <label htmlFor="ends">Término<Input id="ends" type="date" required min="2027-01-01" value={end}
          onChange={e => setEnd(e.target.value)} aria-invalid={endError} aria-describedby={endError ? "ends-error" : undefined} />
          {endError && <span id="ends-error" className="text-danger">Informe uma data a partir de 01/01/2027.</span>}</label>
        <label htmlFor="rent">Aluguel mensal (R$)<Input id="rent" inputMode="decimal" required value={rent}
          onChange={e => setRent(e.target.value)} onBlur={() => { if (cents) setRent(reais(cents).toLocaleString("pt-BR", { minimumFractionDigits: 2 })) }}
          aria-invalid={!cents} aria-describedby={!cents ? "rent-error" : undefined} />
          {!cents && <span id="rent-error" className="text-danger">Informe um valor positivo com até duas casas decimais.</span>}</label>
        <label htmlFor="rental">Uso do imóvel<select id="rental" className="block min-h-11 w-full rounded-control border border-input bg-card px-3"
          value={residential ? "res" : "com"} onChange={e => setResidential(e.target.value === "res")}>
          <option value="res">Residencial</option><option value="com">Comercial</option>
        </select></label>
      </div>
    </Card>
    {result && <Card className="min-w-0 space-y-4 p-4 sm:p-6">
      <div role="status" className={"rounded-control p-4 " + (result.verdict === "AVOID_ART487" ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning")}>
        <strong>{result.verdict === "AVOID_ART487" ? "Evite a opção irretratável de 3,65%" : "Avalie a opção de 3,65% com seu contador"}</strong>
        <p>{result.netSavingsWithArt487 === 0 ? "Os dois regimes têm o mesmo custo estimado."
          : <>Até o término, o art. 487 custa <MoneyValue className="font-bold text-inherit" value={Math.abs(result.netSavingsWithArt487)} />
            {result.netSavingsWithArt487 < 0 ? " a mais" : " a menos"} que o regime regular.</>}</p>
        {end <= "2029-12-31" && <p>Este contrato vence até 2029. A opção feita na primeira nota fiscal não pode ser desfeita.</p>}
      </div>
      <Table className="whitespace-nowrap [&_td]:text-right">
        <TableCaption>Estimativa de CBS/IBS de janeiro de 2027 até o mês de término · {result.totalMonthsEvaluated} meses</TableCaption>
        <TableHeader><TableRow><TableHead>Ano</TableHead><TableHead className="text-right">Meses</TableHead>
          <TableHead className="text-right">Art. 487 · 3,65%</TableHead><TableHead className="text-right">Alíquota regular</TableHead>
          <TableHead className="text-right">Regime regular</TableHead></TableRow></TableHeader>
        <TableBody>{result.yearlyBreakdown.map(row => <TableRow key={row.year}>
          <TableHead scope="row">{row.year}</TableHead><TableCell>{row.monthsInYear}</TableCell>
          <TableCell><MoneyValue value={row.art487Annual} /></TableCell><TableCell>{formatPercent(row.regularEffectiveRate)}</TableCell>
          <TableCell><MoneyValue value={row.regularAnnual} /></TableCell>
        </TableRow>)}</TableBody>
        <TableFooter><TableRow><TableHead scope="row">Total</TableHead><TableCell>{result.totalMonthsEvaluated}</TableCell>
          <TableCell><MoneyValue value={result.art487TotalTax} /></TableCell><TableCell>—</TableCell>
          <TableCell><MoneyValue value={result.regularTotalTax} /></TableCell></TableRow></TableFooter>
      </Table>
      <p className="text-sm">Cenário base do motor fiscal, com aluguel constante, sem créditos e com o fator de IPCA estimado para dezembro de 2026. O redutor social se aplica ao cenário residencial regular.</p>
    </Card>}
    <p>Esta simulação pressupõe contrato por prazo determinado e registro regular. Confirme os requisitos legais com seu contador ou advogado antes de fazer a opção irretratável.</p>
  </>
}
