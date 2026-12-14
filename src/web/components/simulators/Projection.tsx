import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import type { HoldingYearlyProjection } from "@tax-engine/index"
import { formatBRL } from "@/lib/utils"
import { Comparison } from "./Simulation"

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact" })
export default function Projection({ projections }: { projections: HoldingYearlyProjection[] }) {
  const data = projections.map(({ year, pf, holding }) => ({ year, PF: pf.totalCostAnnual, Holding: holding.totalCostAnnual }))
  const last = data[data.length - 1]!
  return <figure>
    <figcaption className="text-sm">Custo anual em 2033 · PF (linha contínua) {formatBRL(last.PF)} · Holding (tracejada) {formatBRL(last.Holding)}</figcaption>
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ top: 16, right: 20 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="year" fontSize={12} />
        <YAxis tickFormatter={v => compact.format(v)} fontSize={12} />
        <Tooltip formatter={v => formatBRL(Number(v))} />
        <Line dataKey="PF" stroke="var(--color-primary)" strokeWidth={3} isAnimationActive={false} />
        <Line dataKey="Holding" stroke="var(--color-accent)" strokeDasharray="6 4" strokeWidth={3} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
    <details><summary className="min-h-11 cursor-pointer py-2 font-medium text-accent underline">Ver valores por ano</summary>
      <Comparison caption="Custo anual projetado · 2027–2033" columns={["PF", "Holding"]}
        rows={data.map(d => [String(d.year), d.PF, d.Holding])} />
    </details>
  </figure>
}
