export function Kit({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return <section className="grid gap-4 rounded-panel border-2 border-pro bg-pro-soft p-4">
    <div className="flex items-start gap-4">
      <svg viewBox="0 0 84 104" aria-hidden="true" className="w-16 shrink-0 text-primary sm:w-20">
        <rect x="14" y="3" width="66" height="92" rx="5" className="fill-card stroke-pro" />
        <rect x="4" y="9" width="66" height="92" rx="5" fill="currentColor" />
        <path d="M12 9v92M23 68h35M23 76h27M23 84h19" className="stroke-pro-soft" strokeWidth="2" />
        <path d="M24 40l16-14 16 14v16H24z" fill="none" className="stroke-card" strokeWidth="3" />
        <path d="M33 44l5 5 10-12" className="stroke-success-soft" strokeWidth="3" fill="none" />
      </svg>
      <div>
        <p className="text-sm font-semibold text-pro">Opcional · Pagamento único</p>
        <h2 className="text-lg font-bold">Kit Blindagem Carnê-Leão e Contratos</h2>
        <ul id="kit-items" className="mt-2 list-disc space-y-1 pl-4 text-sm">
          <li>Checklist de deduções e comprovantes</li>
          <li>Guia visual dos extratos Airbnb e Booking</li>
          <li>Cláusulas comentadas para locações acima de 90 dias</li>
        </ul>
      </div>
    </div>
    <label className="flex cursor-pointer flex-wrap items-center gap-3 rounded-control border border-pro bg-card p-3 font-semibold">
      <input aria-describedby="kit-items" className="size-6 accent-accent" type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      Sim, quero adicionar <strong className="ml-auto text-pro">+ R$ 47,00</strong>
    </label>
  </section>
}
