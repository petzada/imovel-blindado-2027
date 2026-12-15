import { api } from "./client"
import type { Me } from "./types"

export const plans = {
  PRO_ANNUAL_297: { label: "Anual", period: "ano", price: 297, max: 10 },
  PRO_SEMI_197: { label: "Semestral", period: "semestre", price: 197, max: 10 },
  PRO_MONTHLY_39: { label: "Mensal", period: "mês", price: 39, max: 10 },
} as const
export const saasPlans = {
  SAAS_ANNUAL_397: { label: "Anual", period: "ano", price: 397, max: 10 },
  SAAS_MONTHLY_49: { label: "Mensal", period: "mês", price: 49, max: 10 },
} as const
export const allPlans = { ...plans, ...saasPlans }
export type Plan = keyof typeof plans
export type Method = "SAVED_CARD" | "NEW_CARD" | "PIX"
export interface Billing {
  entitlement: Me["entitlement"]
  savedCard: { brand: string | null; last4: string | null } | null
  subscription: {
    id: string
    plan: keyof typeof allPlans
    provider: "ABACATEPAY" | "WOOVI"
    billingMethod: "CARD_TOKEN_CRON" | "WOOVI_PIX_AUTO" | "MANUAL"
    autoRenew: boolean
    status: string
    currentPeriodEnd: number | null
  } | null
  orders: {
    id: string
    product: keyof typeof allPlans | "FRONT" | "BUMP"
    amountCents: number
    status: string
    paidAt: number | null
    refundStatus: string | null
  }[]
  linkedProviders: string[]
}

export interface Pix {
  orderId: string
  brCode: string
  brCodeBase64: string
  expiresAt: string
  trackingEventId: string
}
type Purchase = { paymentMethod: "PIX" | "SAVED_CARD"; plan?: never }
  | { plan: Plan } & (
    | { paymentMethod: "PIX" }
    | { paymentMethod: "SAVED_CARD"; installments: number }
    | { paymentMethod: "NEW_CARD"; installments: number; cardSingleUseToken: string }
  )

export const getBilling = (signal: AbortSignal) => api<Billing>("/api/billing", { signal })
export const stopRenewal = (subscriptionId: string) => api<Pick<Billing, "subscription">>("/api/billing/cancel", {
  method: "POST", body: JSON.stringify({ subscriptionId }),
})
export const getStatus = (id: string, signal: AbortSignal) =>
  api<{ status: string }>("/api/orders/" + encodeURIComponent(id) + "/status", { signal })

export function checkout(body: Purchase, key: string, verification: string) {
  return api<Pix | { orderId: string; status: string }>("/api/checkout/" + (body.plan ? "oto" : "bump"), {
    method: "POST", body: JSON.stringify(body),
    headers: { "Idempotency-Key": key, ...(verification && { "cf-turnstile-response": verification }) },
  })
}
