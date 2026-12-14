export type OrderStatus = {
  orderId?: string
  status: string
  nextStep?: "OTO" | "APP" | "CHECK_EMAIL" | null
  autoLogin?: boolean
  trackingEventId?: string
}

export const frontTotal = (bump: boolean) => 97 + (bump ? 47 : 0)

export function destination(order: OrderStatus, front: boolean) {
  if (order.status !== "PAID") return null
  if (!front) return "/app"
  return order.nextStep === "OTO" && order.autoLogin ? "/oferta-pro" : "/verifique-email"
}

const fallback = new Map<string, string>()
export function read(key: string) {
  try { return sessionStorage.getItem(key) } catch { return fallback.get(key) }
}
export function save(key: string, value: string) {
  fallback.set(key, value)
  try {
    if (value) sessionStorage.setItem(key, value)
    else sessionStorage.removeItem(key)
  } catch { /* Mantém a tentativa em memória se o navegador bloquear o armazenamento. */ }
}

export function attemptKey(scope: string) {
  const existing = read(scope)
  if (existing) return existing
  const id = crypto.randomUUID()
  save(scope, id)
  return id
}

// Espelha os content_ids enviados pelo Worker na CAPI (sem PII).
export function contentId(plan: string | undefined, total: number) {
  if (plan === "PRO_ANNUAL_297") return "pro_annual"
  if (plan === "PRO_SEMI_197") return "pro_semi"
  if (plan === "PRO_MONTHLY_39") return "pro_monthly"
  return total > frontTotal(false) ? "front_plus_bump" : "front_lite"
}

export function trackPayment(event: "InitiateCheckout" | "Purchase", value: number, id?: string, contentIds?: string[]) {
  if (!id || !window.fbq) return
  const key = "ib:" + event + ":" + id
  if (read(key)) return
  try {
    window.fbq("track", event, { value, currency: "BRL", ...(contentIds && { content_ids: contentIds }) }, { eventID: id })
    save(key, "1")
  } catch { /* O Pixel não deve interromper o pagamento. */ }
}
