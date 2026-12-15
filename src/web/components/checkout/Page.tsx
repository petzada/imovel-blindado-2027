import { useEffect, useRef, type ReactNode } from "react"
import { Logo } from "@/components/brand/Logo"
import { useInRouterContext, useLocation } from "react-router-dom"
import { read } from "@/lib/checkout/state"
import { ShieldCheck } from "lucide-react"

export function Page({ title, step, children }: { title: string; step: string; children: ReactNode }) {
  const routed = useInRouterContext()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  return <main className="mx-auto grid max-w-3xl gap-5 px-4 py-6 sm:py-10">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
      <Logo /><strong className="text-sm text-primary">Garantia de 7 dias incondicionais</strong>
    </header>
    {routed && <DiagnosisSummary />}
    <p className="text-sm font-semibold text-muted-foreground">{step}</p>
    <h1 tabIndex={-1} ref={heading} className="text-2xl font-bold tracking-tight text-primary sm:text-3xl">{title}</h1>
    {children}
    <Trust />
  </main>
}

export function Trust() {
  return <aside className="grid gap-2 border-t pt-4 text-sm text-muted-foreground">
    <div className="flex flex-wrap items-center gap-2 text-primary">
      <ShieldCheck aria-hidden="true" /><strong>Pagamento seguro via Pix e cartão de crédito</strong>
      <svg role="img" aria-label="Visa" width="48" height="28" viewBox="0 0 48 28">
        <text x="2" y="20" fill="currentColor" fontSize="18" fontStyle="italic" fontWeight="900">VISA</text>
      </svg>
      <svg role="img" aria-label="Mastercard" width="42" height="28" viewBox="0 0 42 28">
        <circle cx="14" cy="14" r="12" fill="#eb001b" /><circle cx="28" cy="14" r="12" fill="#f79e1b" fillOpacity=".88" />
      </svg>
    </div>
    <p>O pagamento é processado por um provedor terceiro regulamentado pelo Banco Central.</p>
    <p>Os dados do cartão vão direto para o provedor. Nosso app não armazena o número, a validade nem o código de segurança do seu cartão.</p>
  </aside>
}

function DiagnosisSummary() {
  const { state, pathname } = useLocation()
  let result = state
  if (pathname === "/saas/checkout") {
    try { result = JSON.parse(read("ib:express-result") ?? "null") } catch { return null }
  }
  if (typeof result?.diagnosis !== "string" || typeof result?.savings !== "string") return null
  return <section className="grid gap-2 rounded-panel border bg-card p-5">
      <h2 className="font-semibold">Seu diagnóstico de 2027</h2>
      <p>{result.diagnosis}</p>
      <strong className="text-lg text-accent">{result.savings}</strong>
      <p className="text-sm">A estimativa usa os dados informados. No aplicativo, refine o cálculo com as receitas e despesas de cada imóvel.</p>
    </section>
}
