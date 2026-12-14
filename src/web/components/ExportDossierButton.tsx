import { useState } from "react"
import { FileDown, LockKeyhole } from "lucide-react"
import { useAccount } from "@/hooks/useAccount"
import type { Ipca, PropertyDTO } from "@/lib/api/types"
import type { DossierOptions } from "../pdf/dossier-data"
import { ProUpgradeModal } from "./ProUpgradeModal"
import { Button } from "./ui/button"

function CoverPreview() {
  return <div className="rounded-panel bg-muted p-3">
    <div className="mx-auto max-w-xs space-y-2 border bg-card p-4 text-sm">
      <p className="text-xs font-semibold text-accent">PRÉVIA ILUSTRATIVA · 1 / 4</p>
      <p className="text-lg font-bold">Dossiê Executivo · 2027</p>
      <p className="bg-success-soft p-2 font-semibold text-success">Art. 251 · Baixo risco</p>
      <p>Receita anual estimada · R$ 120.000,00</p>
      <p className="border-t pt-2 text-muted-foreground">IPCA · BCB 433 · Tetos corrigidos</p>
      <p className="text-xs text-muted-foreground">Aviso legal · CRC e OAB</p>
    </div>
  </div>
}

type Props = { portfolio: PropertyDTO[]; ipca: Ipca; options?: DossierOptions }

export function ExportDossierButton({ portfolio, ipca, options }: Props) {
  const { entitlement, refreshMe } = useAccount()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<"idle" | "busy" | "error">("idle")
  async function download() {
    if (!entitlement.isProActive) return setOpen(true)
    setState("busy")
    // No iOS, reserve a aba enquanto o gesto de toque ainda está ativo.
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    let tab: Window | null = null
    try {
      if (ios) tab = window.open("about:blank", "_blank")
      const date = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" })
      const { generateDossierPdf } = await import("../pdf/DossierDocument")
      const { buildDossierData } = await import("../pdf/dossier-data")
      const blob = await generateDossierPdf(buildDossierData(portfolio, ipca, date, options))
      const url = URL.createObjectURL(blob)
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      if (tab && !tab.closed) tab.location.replace(url)
      else {
        const link = document.createElement("a")
        link.href = url
        link.download = "ImovelBlindado-Dossie-" + date + ".pdf"
        document.body.append(link)
        try { link.click() } finally { link.remove() }
      }
      setState("idle")
    } catch {
      tab?.close()
      setState("error")
    }
  }
  return <div className="space-y-2">
    <Button className="w-full sm:w-auto" loading={state === "busy"} onClick={download}>
      {entitlement.isProActive ? <FileDown aria-hidden /> : <LockKeyhole aria-hidden />}
      {state === "busy" ? "Gerando…" : "Gerar Dossiê PDF"}
    </Button>
    {state === "error" && <p role="alert" className="text-sm text-danger">
      Não foi possível gerar o PDF. Verifique a conexão e tente novamente.
    </p>}
    <ProUpgradeModal open={open} onOpenChange={setOpen} triggerFeature="PDF_DOSSIER"
      preview={<CoverPreview />} onUpgraded={refreshMe} />
  </div>
}
