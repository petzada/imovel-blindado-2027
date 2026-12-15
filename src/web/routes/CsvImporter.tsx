import { formatMonth } from "@/lib/format"
import { decimal } from "@/lib/format"
import { useRef, useState } from "react"
import { Link } from "react-router-dom"
import { FileUp } from "lucide-react"
import { ProUpgradeModal } from "@/components/ProUpgradeModal"
import { Failure } from "@/components/RequestState"
import { MoneyValue } from "@/components/brand/MoneyValue"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useAccount } from "@/hooks/useAccount"
import { useResource } from "@/hooks/useResource"
import { api } from "@/lib/api/client"
import { getPortfolio } from "@/lib/api/portfolio"
import { buildImport, expenseKeys, expensesFor, fields, type Draft } from "@/lib/csv-import"
import { closeMonth, parseCents, reais } from "@/lib/fiscal-adapters"
import { parseAirbnbCsv, type AirbnbParseResult } from "@/lib/parsers/airbnb-csv"
import { parseBookingCsv } from "@/lib/parsers/booking-csv"

const platforms = { AIRBNB_CSV: "Airbnb", BOOKING_CSV: "Booking.com" }
type Source = keyof typeof platforms

export default function CsvImporter() {
  const { entitlement, refreshMe } = useAccount()
  const [open, setOpen] = useState(true)
  return <>
    <h1 className="text-2xl font-semibold sm:text-3xl">Importar CSV de reservas</h1>
    {entitlement.isProActive ? <Upload /> : <>
      <p>A importação e o fechamento mensal do Carnê-Leão fazem parte do plano Pro.</p>
      <Button variant="pro" onClick={() => setOpen(true)}>Conhecer o Pro</Button>
      <ProUpgradeModal open={open} onOpenChange={setOpen} triggerFeature="CSV_IMPORT" onUpgraded={refreshMe} />
    </>}
  </>
}

type Saved = { ok: boolean; importedCount: number; createdCount: number; updatedCount: number }

function Upload() {
  const [source, setSource] = useState<Source>("AIRBNB_CSV")
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<{ name: string; parsed: AirbnbParseResult }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function read(files: FileList | null) {
    if (!files?.length || busy || file) return
    const selected = files[0]!
    if (files.length !== 1 || !/\.csv$/i.test(selected.name)) {
      setError("Selecione apenas um arquivo .csv.")
      return
    }
    setError("")
    setBusy(true)
    try {
      const parsed: AirbnbParseResult = (source === "BOOKING_CSV" ? parseBookingCsv : parseAirbnbCsv)(await selected.text())
      if (!parsed.months.length) setError(parsed.warnings.map(w => w.message).join(" ") || "Nenhuma reserva encontrada. Confira o extrato.")
      else setFile({ name: selected.name, parsed })
    } catch { setError("Falha ao ler o CSV. Confira o extrato e a plataforma selecionada.") }
    finally { setBusy(false) }
  }
  if (file) return <Preview source={source} parsed={file.parsed} name={file.name} reset={() => setFile(undefined)} />
  return <Card className="space-y-4 border-dashed border-input p-6 text-center"
    onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void read(e.dataTransfer.files) }}>
    <fieldset disabled={busy}>
      <legend className="mx-auto font-semibold">Plataforma do extrato</legend>
      <div className="flex flex-wrap justify-center gap-3">
        {(Object.keys(platforms) as Source[]).map(id => <label key={id} className="flex min-h-11 items-center gap-2">
          <input type="radio" name="platform" checked={source === id} onChange={() => { setSource(id); setError("") }} />
          {platforms[id]}
        </label>)}
      </div>
    </fieldset>
    <FileUp className="mx-auto size-8 text-accent" aria-hidden />
    <CardTitle>Arraste o histórico de transações para cá</CardTitle>
    <p>O arquivo fica neste navegador. Só enviamos os totais mensais quando você salvar.</p>
    <input hidden type="file" ref={input} accept=".csv" onChange={e => { void read(e.target.files); e.target.value = "" }} />
    <Button loading={busy} onClick={() => input.current?.click()}>{busy ? "Lendo…" : "Selecionar CSV"}</Button>
    {error && <p role="alert" className="text-danger">{error}</p>}
  </Card>
}

type Totals = AirbnbParseResult["totals"]
function Summary({ row }: { row: Omit<Totals, "cleaningFeeSharePct"> }) {
  return <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3 overflow-x-auto py-3 text-sm">
    <div><dt>Diárias</dt><dd><MoneyValue value={reais(row.grossRentCents)} /></dd></div>
    <div><dt>Limpeza</dt><dd><MoneyValue value={reais(row.cleaningFeeCents)} /></dd></div>
    <div><dt>Taxa da plataforma</dt><dd><MoneyValue value={reais(row.platformFeeCents)} /></dd></div>
    <div><dt>Até 90 noites</dt><dd>{row.staysShortCount} estadia(s)</dd></div>
    <div><dt>Mais de 90 noites</dt><dd>{row.staysOver90d} estadia(s)</dd></div>
    <div><dt>Receita bruta</dt><dd><MoneyValue className="font-bold" value={reais(row.totalGrossCents)} /></dd></div>
  </dl>
}

function Preview({ source, parsed, name, reset }: { source: Source; parsed: AirbnbParseResult; name: string; reset: () => void }) {
  const portfolio = useResource(getPortfolio)
  const [links, setLinks] = useState(new Map<string, string>())
  const [draft, setDraft] = useState<Draft>({})
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<Saved>()
  const [failure, setFailure] = useState(false)
  const { payload, groups, error } = buildImport(parsed, links, draft, source)
  const invalid = Object.values(draft).some(v => parseCents(v) === null)
  const locked = saving || !!saved

  async function save() {
    if (locked || error || invalid) return
    setFailure(false)
    setSaving(true)
    try {
      const result = await api<Saved>("/api/ledger/import", { method: "POST", body: JSON.stringify(payload) })
      if (!result.ok) throw new Error()
      setSaved(result)
    } catch { setFailure(true) }
    finally { setSaving(false) }
  }

  function amount(id: string, label: string) {
    const value = draft[id] ?? ""
    const cents = parseCents(value)
    return <label key={id} className="block text-sm">{label} (R$)
      <Input inputMode="decimal" placeholder="0,00" value={value} aria-invalid={cents === null}
        aria-describedby={cents === null ? id + "-error" : undefined}
        onBlur={() => {
          if (value && cents !== null) setDraft(prev => ({ ...prev, [id]: decimal.format(reais(cents)) }))
        }}
        onChange={e => setDraft({ ...draft, [id]: e.target.value })} />
      {cents === null && <span id={id + "-error"} className="text-danger">Use um valor positivo com até duas casas decimais.</span>}
    </label>
  }

  return <>
    <p role="status" className="break-all">{platforms[source]} · {name} · {parsed.distinctListingsCount} anúncio(s) · {parsed.months.length} mês(es)</p>
    {parsed.warnings.map(w => <p key={w.code} className="rounded-control bg-warning-soft p-3 text-warning">{w.message}</p>)}
    <fieldset disabled={locked} className="min-w-0 space-y-5">
      <Card className="p-4 sm:p-6">
        <CardTitle>Por anúncio</CardTitle>
        {portfolio.failed && <Failure subject="os imóveis" retry={portfolio.retry} />}
        {parsed.byListing.map(row => <div key={row.listing} className="mt-4 border-t pt-4">
          <h3 className="font-semibold break-words">{row.listing}</h3>
          <Summary row={row} />
          <label className="block text-sm">Imóvel do portfólio (opcional)<span className="sr-only"> de {row.listing}</span>
            <select className="block min-h-11 w-full rounded-control border border-input bg-card px-3 text-base"
              value={links.get(row.listing) ?? ""} disabled={!portfolio.data?.properties.length}
              onChange={e => {
                if (Object.values(draft).some(Boolean) && !window.confirm("Mudar o vínculo limpa os valores digitados. Continuar?")) return
                setDraft({})
                setLinks(new Map(links).set(row.listing, e.target.value))
              }}>
              <option value="">Sem vínculo</option>
              {portfolio.data?.properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        </div>)}
      </Card>
      <h2 className="text-xl font-semibold">Fechamento Carnê-Leão (DARF 0190)</h2>
      <p>Estimativa apenas deste arquivo. Confira se o mês da reserva coincide com o recebimento.
        {" "}<a className="text-accent underline" href="https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/pagamento/carne-leao">Vencimento</a> até o último dia útil do mês seguinte ao recebimento. Valide com seu contador antes de pagar.</p>
      {parsed.months.map(month => {
        const ym = month.yearMonth
        const rows = [...groups].filter(([, row]) => row.yearMonth === ym)
        const totals = expensesFor("", {})
        for (const [prefix] of rows) {
          const values = expensesFor(prefix, draft)
          for (const key of expenseKeys) totals[key] += values[key]
        }
        const result = closeMonth(month, totals, parseCents(draft[ym] ?? "") ?? 0)
        return <Card key={ym} className="space-y-4 p-4 sm:p-6">
          <h3 className="text-lg font-semibold">{formatMonth(ym)} · {month.distinctListings.length} anúncio(s)</h3>
          <Summary row={month} />
          <p className="text-sm">Despesas opcionais do locador. A taxa da plataforma já foi considerada.</p>
          {rows.map(([prefix, row]) => <fieldset key={prefix} className="min-w-0">
            <legend className="mb-2 font-semibold">{portfolio.data?.properties.find(p => p.id === row.propertyId)?.name ?? "Sem vínculo"}</legend>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {expenseKeys.map(key => amount(prefix + key, fields[key]))}
            </div>
          </fieldset>)}
          {result.auditWarnings[0] && <p role="alert" className="rounded-control bg-danger-soft p-3 text-danger">
            <strong>Não dedutível / risco de malha fina.</strong> {result.auditWarnings[0].message}
          </p>}
          {amount(ym, "Outra renda tributável mensal, só para simulação")}
          {!invalid && !error && <div className="space-y-2 overflow-x-auto border-t pt-4">
            <p>Deduções <MoneyValue value={result.allowedDeductionsMonthly} /> · Base <MoneyValue value={result.rentalTaxableBaseMonthly} /></p>
            <p aria-live="polite">DARF 0190 estimado <MoneyValue className="block text-2xl font-bold" value={result.isolatedDarf0190Monthly} /></p>
            <p className="text-sm">IRPF marginal mensal <MoneyValue value={result.marginalIrpfMonthly} /> · Ajuste anual se o mês se repetir 12 vezes <MoneyValue value={result.annualAdjustmentDifference} /></p>
          </div>}
        </Card>
      })}
    </fieldset>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {invalid && <p role="alert" className="text-danger">Corrija os campos destacados para calcular e salvar.</p>}
    {failure && <p role="alert" className="text-danger">Não foi possível confirmar a importação. Confira a conexão e tente novamente.</p>}
    {saved ? <p role="status" className="text-success">{saved.importedCount} registro(s) salvos, {saved.createdCount} novos e {saved.updatedCount} atualizados. O painel mostra o ano corrente.</p>
      : <p className="rounded-control bg-warning-soft p-3 text-warning">O envio substitui os totais de {platforms[source]} para o mesmo mês e vínculo. Se você já importou este período com outro vínculo de imóvel, o lançamento anterior continua salvo e a receita do termômetro pode ficar duplicada. Mantenha o mesmo vínculo usado na importação anterior.</p>}
    <div className="flex flex-wrap gap-3">
      {saved ? <Button asChild><Link to="/app">Ver termômetro</Link></Button>
        : <Button loading={saving} disabled={!!error || invalid} onClick={save}>{saving ? "Salvando…" : "Salvar no ledger"}</Button>}
      <Button variant="outline" disabled={saving} onClick={reset}>Escolher outro CSV</Button>
    </div>
  </>
}
