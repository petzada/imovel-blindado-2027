import { afterEach, expect, it, vi } from "vitest"
import { getApprovalStatus, requestApproval } from "./pix-auto"

afterEach(() => vi.unstubAllGlobals())

it("envia o pagador e a atribuição com chave idempotente e consulta a assinatura pelo ID codificado", async () => {
  const data = {
    customer: { name: "Ana", email: "ana@example.org", taxId: "52998224725", phone: "11999999999" },
    address: { zipcode: "01001000", street: "Praça da Sé", number: "1", neighborhood: "Sé", city: "São Paulo", state: "SP" },
  }
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => Response.json(init.method === "POST"
    ? { subscriptionId: "sub/1", status: "PENDING_APPROVAL", trackingEventId: "test" }
    : { status: "ACTIVE", autoLogin: false, proExpiresAt: null }))
  vi.stubGlobal("fetch", fetcher)
  vi.stubGlobal("document", { cookie: "_fbp=visit" })
  vi.stubGlobal("location", new URL("https://example.org/oferta-pro?utm_source=meta"))
  const result = await requestApproval("PRO_MONTHLY_39", data, "token", "attempt")
  const signal = new AbortController().signal
  expect(await getApprovalStatus(result.subscriptionId, signal)).toMatchObject({ status: "ACTIVE", autoLogin: false })
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["/api/checkout/pix-auto", "/api/subscriptions/sub%2F1/status"])
  const init = fetcher.mock.calls[0]![1]
  expect(new Headers(init.headers).get("Idempotency-Key")).toBe("attempt")
  expect(init.credentials).toBe("include")
  expect(JSON.parse(String(init.body))).toMatchObject({ plan: "PRO_MONTHLY_39", ...data, turnstileToken: "token",
    tracking: { fbp: "visit", utmSource: "meta" } })
})
