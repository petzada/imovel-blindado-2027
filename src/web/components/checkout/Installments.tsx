import { useEffect, useState } from "react"
import { api } from "@/lib/api/client"
import { formatBRL } from "@/lib/format"

type Option = { installments: number; installmentCents: number; totalCents: number }
type InstallmentsResponse = {
  maxInstallments?: number
  monthlyRatePct?: number
  annualRatePct?: number
  options: Option[]
}
type Rates = { monthlyRatePct: number; annualRatePct: number }
type Props = {
  product: string; bump?: boolean; max: number; value: number
  onChange: (count: number) => void
  /** Total cobrado da opção escolhida, em centavos: o cartão novo precisa ser tokenizado com este valor. */
  onTotal?: (cents: number | undefined) => void
  /** Máximo real de parcelas retornado pela API para o produto/bump atual. */
  onMax?: (count: number | undefined) => void
}

function formatRatePct(rate: number) {
  return rate.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function Installments({ product, bump, max, value, onChange, onTotal, onMax }: Props) {
  const [options, setOptions] = useState<Option[]>()
  const [rates, setRates] = useState<Rates>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const url = "/api/checkout/installments?product=" + encodeURIComponent(product) + "&bump=" + Number(!!bump)
    api<InstallmentsResponse>(url, { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return
      const filtered = data.options.filter(o => o.installments <= max)
      setOptions(filtered)
      if (typeof data.monthlyRatePct === "number" && typeof data.annualRatePct === "number") {
        setRates({ monthlyRatePct: data.monthlyRatePct, annualRatePct: data.annualRatePct })
      } else {
        setRates(undefined)
      }
      const apiMax = filtered.length > 0 ? filtered[filtered.length - 1]!.installments : data.maxInstallments
      onMax?.(apiMax)
    }).catch(() => {
      if (!controller.signal.aborted) {
        setOptions([])
        setRates(undefined)
        onMax?.(undefined)
      }
    })
    return () => controller.abort()
  }, [product, bump, max, attempt, onMax])
  const selected = options?.find(o => o.installments === value)
  const total = selected?.totalCents
  useEffect(() => { onTotal?.(total) }, [total, onTotal])
  // Sem a opção escolhida (falha na consulta), volta para 1x: o servidor nunca cobra parcelas não exibidas.
  useEffect(() => { if (options && !selected && value !== 1) onChange(1) }, [options, selected, value, onChange])
  if (!options) return <p role="status">Consultando parcelas em até {max}x…</p>
  if (!selected) return <p role="alert">Parcelamento indisponível. Pagamento em 1x.{" "}
    <button type="button" className="min-h-11 underline" onClick={() => { setOptions(undefined); retry(n => n + 1) }}>Consultar novamente</button></p>
  return <div>
    <label>Parcelas no cartão
      <select className="mt-1 block min-h-11 w-full rounded-control border border-input bg-card px-3"
        value={value} onChange={e => onChange(Number(e.target.value))}>
        {options.map(o => <option key={o.installments} value={o.installments}>{o.installments}x de {formatBRL(o.installmentCents / 100)}</option>)}
      </select>
    </label>
    <p role="status" className="mt-1 text-sm text-muted-foreground">{selected.installments > 1 ? "Total a prazo: " : "Total à vista: "}{formatBRL(selected.totalCents / 100)}</p>
    {selected.installments > 1 && rates && (
      <p className="mt-0.5 text-xs text-muted-foreground">
        Juros de {formatRatePct(rates.monthlyRatePct)}% a.m. ({formatRatePct(rates.annualRatePct)}% a.a.)
      </p>
    )}
  </div>
}
