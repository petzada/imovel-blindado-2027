import { api } from "@/lib/api/client"
import { startPixel } from "@/lib/quiz"
import { read, save, trackPayment } from "./state"

type Tags = { pixel: string; tag: string; pro: string }
declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void
    dataLayer?: unknown[]
  }
}

let tags: Tags | undefined
export async function initSaasTags() {
  try {
    tags = await api<Tags>("/saas?config=tracking")
    if (/^\d+$/.test(tags.pixel) && !window.fbq) {
      const meta = document.createElement("meta")
      meta.name = "meta-pixel-id"
      meta.content = tags.pixel
      document.head.append(meta)
      startPixel()
    }
    if (!/^AW-\d+$/.test(tags.tag) || window.gtag) return
    window.dataLayer ??= []
    window.gtag = function () { window.dataLayer!.push(arguments) }
    window.gtag("js", new Date())
    window.gtag("config", tags.tag)
    const script = document.createElement("script")
    script.async = true
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + tags.tag
    document.head.append(script)
  } catch { /* O pagamento independe dos scripts de atribuição. */ }
}

export function conversion(id: string, tag?: string, label?: string, value?: number) {
  const key = "ib:google:" + id
  if (!window.gtag || !tag || !/^AW-\d+$/.test(tag) || read(key)) return
  try {
    window.gtag("event", "conversion", {
      send_to: label ? tag + "/" + label : tag, transaction_id: id,
      ...(value === undefined ? {} : { value, currency: "BRL" }),
    })
    save(key, "1")
  } catch { /* Scripts bloqueados não impedem o acesso. */ }
}

export function saasPurchase(value: number, plan: string, eventId?: string, orderId?: string) {
  const monthly = plan === "SAAS_MONTHLY_49"
  const ids = [monthly ? "saas_monthly" : "saas_annual"]
  if (value > (monthly ? 49 : 397)) ids.push("bump_kit")
  trackPayment("Purchase", value, eventId, ids)
  if (orderId) conversion(orderId, tags?.tag, tags?.pro, value)
}
