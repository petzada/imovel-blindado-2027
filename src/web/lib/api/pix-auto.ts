import { api } from "./client"
import type { Plan } from "./billing"
import { attribution } from "@/lib/quiz"

export interface PixDetails {
  customer: { name: string; email: string; taxId: string; phone: string }
  address: { zipcode: string; street: string; number: string; complement?: string; neighborhood: string; city: string; state: string }
}

export type AutoPlan = Plan | "SAAS_ANNUAL_397" | "SAAS_MONTHLY_49"
export type Approval = {
  subscriptionId: string; status: "PENDING_APPROVAL"; trackingEventId: string
  brCode?: string; qrCodeImageUrl?: string; paymentLinkUrl?: string
}
type Status = {
  status: "PENDING_APPROVAL" | "ACTIVE" | "REJECTED" | "CANCELLED"
  paid: boolean; proExpiresAt: number | null; autoLogin: boolean
}

export function requestApproval(plan: AutoPlan, data: PixDetails, token: string, key: string) {
  let tracking
  try {
    const { utm, ...ids } = attribution(new URL(location.href), document.cookie)
    tracking = { ...ids, utmSource: utm.source, utmMedium: utm.medium, utmCampaign: utm.campaign,
      utmContent: utm.content, utmTerm: utm.term }
  } catch { /* Cookies opcionais */ }
  return api<Approval>("/api/checkout/pix-auto", {
    method: "POST", headers: { "Idempotency-Key": key },
    body: JSON.stringify({ plan, ...data, turnstileToken: token, tracking }),
    signal: AbortSignal.timeout(30000),
  })
}

export function getApprovalStatus(subscriptionId: string, signal: AbortSignal) {
  return api<Status>("/api/subscriptions/" + encodeURIComponent(subscriptionId) + "/status", {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  })
}
