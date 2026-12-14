import { useEffect, useRef, type ReactNode } from "react"
import { Logo } from "@/components/brand/Logo"
import { LegalDisclaimer } from "@/components/brand/LegalDisclaimer"

export function Page({ title, step, children }: { title: string; step: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  return <main className="mx-auto grid max-w-3xl gap-5 px-4 py-6 sm:py-10">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
      <Logo /><strong className="text-sm text-primary">Garantia de 7 dias incondicionais</strong>
    </header>
    <p className="text-sm font-semibold text-muted-foreground">{step}</p>
    <h1 tabIndex={-1} ref={heading} className="text-2xl font-bold tracking-tight text-primary sm:text-3xl">{title}</h1>
    {children}
    <LegalDisclaimer />
  </main>
}
