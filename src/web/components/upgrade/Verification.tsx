import { useEffect, useRef, useState } from "react"
import { loadScript } from "@/lib/upgrade/script"

declare global {
  interface Window {
    turnstile?: {
      ready: (callback: () => void) => void
      render: (node: HTMLElement, options: Record<string, unknown>) => string
      remove: (id: string) => void
    }
  }
}
export const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY

export function Verification({ onToken }: { onToken: (value: string) => void }) {
  const node = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!sitekey) return
    let disposed = false
    let id: string | undefined
    const fail = () => { onToken(""); setFailed(true) }
    async function mount() {
      if (!window.turnstile) await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit")
      const widget = window.turnstile
      if (!widget) throw new Error()
      widget.ready(() => {
        if (disposed || !node.current) return
        id = widget.render(node.current, {
          sitekey, size: "flexible", language: "pt-BR",
          callback: (token: string) => { setFailed(false); onToken(token) },
          "expired-callback": () => onToken(""), "error-callback": fail,
        })
      })
    }
    mount().catch(fail)
    return () => { disposed = true; if (id) window.turnstile?.remove(id) }
  }, [onToken])
  return <><div ref={node} />{failed && <p role="alert">Falha na verificação. Feche e abra a oferta para tentar de novo.</p>}</>
}
