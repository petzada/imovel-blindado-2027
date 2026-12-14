import { useEffect, useEffectEvent, useState } from "react"
import { getStatus, type Pix } from "@/lib/api/billing"
import { Button } from "../ui/button"
import { Input } from "../ui/input"

export function PixPayment({ pix, paid, reset }: { pix: Pix; paid: () => void; reset: () => void }) {
  const [message, setMessage] = useState("Aguardando confirmação do Pix…")
  const [expired, setExpired] = useState(false)
  const [copy, setCopy] = useState("")
  const confirm = useEffectEvent(paid)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    async function poll() {
      try {
        const { status } = await getStatus(pix.orderId, signal)
        if (signal.aborted) return
        if (status === "PAID") return confirm()
        if (["EXPIRED", "FAILED", "CANCELED"].includes(status) || Date.now() >= Date.parse(pix.expiresAt)) {
          setExpired(true)
          return
        }
        setMessage("Aguardando confirmação do Pix…")
      } catch {
        if (signal.aborted) return
        if (Date.now() >= Date.parse(pix.expiresAt)) {
          setExpired(true)
          return
        }
        setMessage("Não conseguimos consultar o pagamento. Vamos tentar de novo automaticamente.")
      }
      timer = window.setTimeout(poll, 3000)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [pix])

  if (expired) return <div role="alert">
    <p>Pix expirado ou cancelado. Se já pagou, confira seu histórico antes de gerar outro.</p>
    <Button variant="link" onClick={reset}>Voltar às formas de pagamento</Button>
  </div>
  async function copyCode() {
    try { await navigator.clipboard.writeText(pix.brCode); setCopy("Código copiado.") }
    catch { setCopy("Selecione o código no campo e copie manualmente.") }
  }
  return <div className="grid min-w-0 gap-3">
    <p role="status">{message}</p>
    <img className="mx-auto w-48" alt="QR Code para pagar com Pix"
      src={pix.brCodeBase64.startsWith("data:") ? pix.brCodeBase64 : "data:image/png;base64," + pix.brCodeBase64} />
    <p className="text-sm">Válido até {new Date(pix.expiresAt).toLocaleString("pt-BR")}.</p>
    <label>Pix Copia e Cola<Input readOnly value={pix.brCode} onFocus={e => e.target.select()} /></label>
    <Button onClick={copyCode}>Copiar código Pix</Button>
    <span role="status">{copy}</span>
  </div>
}
