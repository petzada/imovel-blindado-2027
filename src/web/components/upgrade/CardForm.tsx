import { useEffect, useRef, useState } from "react"
import { mountCard, simulated } from "@/lib/abacatepay-card"

export type Tokenize = () => Promise<string>

export function CardForm({ amount, ready }: { amount: number; ready: (fn: Tokenize | null) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const node = host.current!
    const form = node.closest("form")!
    mountCard(node, amount, controller.signal).then(tokenize => {
      if (controller.signal.aborted) return
      ready(() => {
        const fields = new FormData(form)
        const value = (key: string) => String(fields.get(key) ?? "").trim()
        return tokenize({ name: value("name"), email: value("email"), taxId: value("taxId").replace(/\D/g, "") })
      })
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => { controller.abort(); ready(null) }
  }, [amount, ready])

  return <div className="grid gap-3 text-sm">
    {simulated && <p>Simulação local de cartão. Nenhum dado real é necessário.</p>}
    <div ref={host} />
    {error && <p role="alert">Não foi possível carregar o cartão. Selecione Pix ou reabra a aba para tentar novamente.</p>}
  </div>
}
