import { cn } from "@/lib/utils"

export const legalDisclaimer = "O ImóvelBlindado 2027 é uma plataforma educacional e de simulação matemática paramétrica baseada na legislação pública vigente (LC nº 214/2025, LC nº 227/2026, Lei nº 15.270/2025 e IN RFB nº 1.500/2014). Os resultados não constituem parecer jurídico, consultoria tributária individualizada nem substituem a apuração oficial realizada por contador registrado no CRC ou advogado tributarista registrado na OAB. Utilize o Dossiê Executivo gerado como instrumento de apoio na reunião com seu profissional de confiança."

type LegalDisclaimerProps = {
  variant?: "compact" | "full"
  className?: string
}

export function LegalDisclaimer({ variant = "full", className }: LegalDisclaimerProps) {
  return (
    <aside aria-label="Aviso legal" className={cn("max-w-prose text-sm leading-relaxed text-muted-foreground", variant === "full" && "border-t pt-4", className)}>
      {variant === "full" && <p className="mb-1 font-semibold text-foreground">Aviso legal</p>}
      <p>{legalDisclaimer}</p>
    </aside>
  )
}
