import { useEffect, useRef, useState } from "react"
import { useOutletContext } from "react-router-dom"
import { mountCard, simulated } from "@/lib/abacatepay-card"
import type { Me } from "@/lib/api/types"
import { Input } from "../ui/input"

export type Tokenize = () => Promise<string>

export function CardForm({ amount, ready, contactProvided }: { contactProvided?: boolean; amount: number; ready: (fn: Tokenize | null) => void }) {
  const me = useOutletContext<Me | null>()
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
        return tokenize({ name: value("name"), email: value("email"), taxId: value("taxId"), cellphone: value("cellphone") })
      })
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => { controller.abort(); ready(null) }
  }, [amount, ready])

  return <div className="grid gap-3 text-sm">
    {simulated ? <p>Simulação local de cartão. Nenhum dado real é necessário.</p> : <>
      {!contactProvided && <><label>Nome completo<Input name="name" autoComplete="name" required defaultValue={me?.user.name ?? ""} /></label>
      <label>E-mail<Input name="email" type="email" autoComplete="email" required defaultValue={me?.user.email} /></label></>}
      <label>CPF ou CNPJ (somente números)<Input required name="taxId" inputMode="numeric" pattern="[0-9]{11}|[0-9]{14}" /></label>
      <label>Celular com DDD (somente números)<Input required name="cellphone" autoComplete="tel-national" inputMode="tel" pattern="[0-9]{10,11}" /></label>
    </>}
    <div ref={host} />
    {error && <p role="alert">Não foi possível carregar o cartão. Selecione Pix ou reabra a aba para tentar novamente.</p>}
  </div>
}
