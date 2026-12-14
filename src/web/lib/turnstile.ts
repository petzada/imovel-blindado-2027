import { loadScript } from "./upgrade/script"

interface Turnstile {
  ready: (callback: () => void) => void
  render: (node: HTMLElement, options: Record<string, unknown>) => string
  remove: (id: string) => void
}
declare global { interface Window { turnstile?: Turnstile } }

const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY
export const devToken = import.meta.env.DEV && !sitekey ? "dummy-turnstile-token" : ""

export async function mountVerification(node: HTMLElement, signal: AbortSignal,
  onToken: (token: string) => void, fail: () => void) {
  if (devToken) return onToken(devToken)
  if (!sitekey) throw new Error("Chave do Turnstile ausente")
  if (!window.turnstile) await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit")
  const widget = window.turnstile
  if (!widget) throw new Error("Turnstile indisponível")
  await new Promise<void>(resolve => widget.ready(resolve))
  if (signal.aborted) return
  const id = widget.render(node, {
    sitekey, size: "flexible", language: "pt-BR",
    callback: (token: string) => { if (!signal.aborted) onToken(token) },
    "expired-callback": () => { if (!signal.aborted) onToken("") },
    "error-callback": fail,
  })
  signal.addEventListener("abort", () => widget.remove(id), { once: true })
}
