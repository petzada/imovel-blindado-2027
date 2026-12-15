import { Check } from "lucide-react"

export function Kit({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <section
      className={`grid gap-3.5 rounded-[16px] border-2 p-4 transition-colors ${
        checked
          ? "border-[#0D6B53] bg-[#f3faf5]"
          : "border-[#e5c99d] bg-[#fffbf4]"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="grid gap-1">
          <p className={`text-xs font-semibold tracking-wider uppercase ${checked ? "text-[#0D6B53]" : "text-[#935218]"}`}>
            Opcional · Pagamento único
          </p>
          <h2 className="text-base font-semibold text-[#111827]">
            Kit Blindagem Carnê-Leão e Contratos
          </h2>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${checked ? "bg-[#e7f2eb] text-[#0F5132]" : "bg-[#fff3e3] text-[#935218]"}`}>
          + R$ 47,00
        </span>
      </div>

      <ul id="kit-items" className="grid gap-1.5 text-sm text-[#32433d]">
        {[
          "Checklist de deduções e comprovantes",
          "Guia visual dos extratos Airbnb e Booking",
          "Cláusulas comentadas para locações acima de 90 dias",
        ].map((item) => (
          <li key={item} className="flex items-start gap-2">
            <Check className={`mt-0.5 size-4 shrink-0 ${checked ? "text-[#0D6B53]" : "text-[#935218]"}`} aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>

      <label
        className={`flex min-h-12 cursor-pointer flex-wrap items-center justify-between gap-3 rounded-[11px] border px-3.5 py-2.5 text-sm font-semibold transition-colors ${
          checked
            ? "border-[#0D6B53] bg-white text-[#0F5132]"
            : "border-[#e5c99d] bg-white text-[#111827] hover:border-[#935218]"
        }`}
      >
        <span className="flex items-center gap-2.5">
          <input
            aria-describedby="kit-items"
            className="size-5 rounded accent-[#0D6B53]"
            type="checkbox"
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span>Sim, quero adicionar o kit</span>
        </span>
        <strong className={checked ? "text-[#0D6B53]" : "text-[#935218]"}>+ R$ 47,00</strong>
      </label>
    </section>
  )
}
