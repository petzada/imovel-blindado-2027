import { loadScript } from "./upgrade/script"

interface Turnstile {
  render: (node: HTMLElement, options: Record<string, unknown>) => string
  remove: (id: string) => void
}
declare global { interface Window { turnstile?: Turnstile } }

const local = typeof location !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)
const sitekey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim() || (local ? "1x00000000000000000000AA" : "")
export const devToken = import.meta.env.DEV && !sitekey ? "dummy-turnstile-token" : ""

export async function mountVerification(node: HTMLElement, signal: AbortSignal,
  onToken: (token: string) => void, fail: () => void) {
  if (devToken) return onToken(devToken)
  if (!sitekey) throw new Error("Chave do Turnstile ausente")
  if (!window.turnstile) await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit")
  const widget = window.turnstile
  if (!widget) throw new Error("Turnstile indisponível")
  if (signal.aborted) return
  const id = widget.render(node, {
    sitekey, size: node.clientWidth && node.clientWidth < 300 ? "compact" : "flexible", language: "pt-BR",
    callback: (token: string) => { if (!signal.aborted) onToken(token) },
    "expired-callback": () => { if (!signal.aborted) onToken("") },
    "error-callback": () => { if (!signal.aborted) fail(); return true },
    "timeout-callback": () => { if (!signal.aborted) fail() },
  })
  signal.addEventListener("abort", () => widget.remove(id), { once: true })
}
