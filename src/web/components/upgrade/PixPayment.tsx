import { useEffect, useEffectEvent, useRef, useState } from "react"
import type { OrderStatus } from "@/lib/checkout/state"
import type { Pix } from "@/lib/api/billing"
import { api } from "@/lib/api/client"
import { Button } from "../ui/button"
import { Input } from "../ui/input"

export function PixPayment({ pix, paid, reset }: { pix: Pix; paid: (order: OrderStatus) => void; reset: () => void }) {
  const [message, setMessage] = useState("Aguardando confirmação do Pix…")
  const [expired, setExpired] = useState(false)
  const [copy, setCopy] = useState("")
  const confirm = useEffectEvent(paid)
  const statusRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    statusRef.current?.focus()
    const controller = new AbortController()
    const { signal } = controller
    let timer: number
    let delay = 2000
    async function poll() {
      try {
        const order = await api<OrderStatus>("/api/orders/" + encodeURIComponent(pix.orderId) + "/status", { signal })
        const { status } = order
        if (signal.aborted) return
        if (status === "PAID") return confirm(order)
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
      timer = window.setTimeout(poll, Math.min(delay, Math.max(0, Date.parse(pix.expiresAt) - Date.now())))
      delay = Math.min(delay * 1.5, 10000)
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
    <p role="status" tabIndex={-1} ref={statusRef}>{message}</p>
    <img className="mx-auto w-48" alt="QR Code para pagar com Pix"
      src={pix.brCodeBase64.startsWith("data:") ? pix.brCodeBase64 : "data:image/png;base64," + pix.brCodeBase64} />
    <p className="text-sm">Válido até {new Date(pix.expiresAt).toLocaleString("pt-BR")}.</p>
    <label>Pix Copia e Cola<Input readOnly value={pix.brCode} onFocus={e => e.target.select()} /></label>
    <Button onClick={copyCode}>Copiar código Pix</Button>
    <span role="status">{copy}</span>
  </div>
}
