import { useEffect, useRef, type ReactNode } from "react"
import { Logo } from "@/components/brand/Logo"
import { useInRouterContext, useLocation } from "react-router-dom"
import { read } from "@/lib/checkout/state"
import { ShieldCheck } from "lucide-react"

type PageProps = {
  title: ReactNode
  step: string
  children: ReactNode
  wide?: boolean
  hideDiagnosisBanner?: boolean
}

export function Page({ title, step, children, wide = false, hideDiagnosisBanner = false }: PageProps) {
  const routed = useInRouterContext()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])

  const widthClass = wide ? "max-w-[960px]" : "max-w-3xl"

  return (
    <div className="min-h-screen bg-[#faf9f6] text-[#111827]">
      <header className="sticky top-0 z-10 border-b border-[#dce3dd] bg-[#faf9f6]/95 backdrop-blur-sm">
        <div className={`mx-auto flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 ${widthClass}`}>
          <div className="flex items-center gap-2.5">
            <Logo className="text-lg text-[#0F5132]" />
            <span className="h-3.5 w-px bg-[#dce3dd]" aria-hidden="true" />
            <span className="text-xs font-medium text-[#53635e]">2027</span>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#dce3dd] bg-white px-3 py-1 text-xs font-semibold text-[#0F5132]">
            <ShieldCheck className="size-3.5 text-[#0D6B53]" aria-hidden="true" />
            <strong>Garantia de 7 dias incondicionais</strong>
          </span>
        </div>
      </header>

      <main className={`mx-auto grid gap-6 px-4 py-7 sm:px-6 sm:py-10 ${widthClass}`}>
        {routed && !hideDiagnosisBanner && <DiagnosisSummary />}
        <div className="grid gap-2">
          <p className="text-xs font-semibold tracking-wider text-[#0D6B53] uppercase">{step}</p>
          <h1
            tabIndex={-1}
            ref={heading}
            className="font-[family-name:var(--font-serif)] text-3xl leading-[1.08] font-normal tracking-[-0.03em] text-[#111827] outline-none sm:text-4xl"
          >
            {title}
          </h1>
        </div>
        {children}
        <Trust />
      </main>
    </div>
  )
}

export function Trust() {
  return (
    <aside className="mt-2 grid gap-2 border-t border-[#dce3dd] pt-5 text-xs leading-relaxed text-[#53635e]">
      <div className="flex flex-wrap items-center gap-2.5 text-[#0F5132]">
        <ShieldCheck className="size-4 text-[#0D6B53]" aria-hidden="true" />
        <strong className="text-sm font-semibold">Pagamento seguro via Pix e cartão de crédito</strong>
        <svg role="img" aria-label="Visa" width="44" height="24" viewBox="0 0 48 28">
          <text x="2" y="20" fill="currentColor" fontSize="18" fontStyle="italic" fontWeight="900">VISA</text>
        </svg>
        <svg role="img" aria-label="Mastercard" width="38" height="24" viewBox="0 0 42 28">
          <circle cx="14" cy="14" r="12" fill="#eb001b" />
          <circle cx="28" cy="14" r="12" fill="#f79e1b" fillOpacity=".88" />
        </svg>
      </div>
      <p>O pagamento é processado por um provedor terceiro regulamentado pelo Banco Central.</p>
      <p>Os dados do cartão vão direto para o provedor. Nosso app não armazena o número, a validade nem o código de segurança do seu cartão.</p>
    </aside>
  )
}

function DiagnosisSummary() {
  const { state, pathname } = useLocation()
  let result = state as Record<string, unknown> | null
  if (pathname === "/saas/checkout") {
    try { result = JSON.parse(read("ib:express-result") ?? "null") } catch { return null }
  }
  if (typeof result?.diagnosis !== "string" || typeof result?.savings !== "string") return null
  return (
    <section className="grid gap-2 rounded-[16px] border border-[#dce3dd] bg-white p-5 shadow-[0_6px_22px_rgb(24_47_37/0.04)]">
      <p className="text-xs font-semibold tracking-wider text-[#0D6B53] uppercase">Seu diagnóstico de 2027</p>
      {typeof result.summary === "string" && (
        <p className="text-xs text-[#53635e]">{result.summary}</p>
      )}
      <p className="text-sm text-[#111827]">{result.diagnosis}</p>
      <strong className="text-base font-semibold text-[#0F5132]">{result.savings}</strong>
      <p className="text-xs text-[#53635e]">
        A estimativa usa os dados informados. No aplicativo, refine o cálculo com as receitas e despesas de cada imóvel.
      </p>
    </section>
  )
}
