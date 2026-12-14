import { expect, it, vi } from "vitest"
import { attribution, quizPayload, trackLead } from "./quiz"

it("preserva o clique da LP e envia os dados de atribuição no primeiro POST", () => {
  const url = new URL("https://example.org/quiz?utm_source=meta&fbclid=abc")
  const cookies = "ib_utm=%7B%22campaign%22%3A%22A%22%7D; _fbc=fb.1.1.abc; _fbp=visitor; ib_gclid=123"
  const tracking = attribution(url, cookies, 42)
  expect(quizPayload(1, { propertyRange: "3", email: "a@b.com" }, tracking)).toEqual({
    step: 1, answers: { propertyRange: "3" }, fbc: "fb.1.1.abc", fbp: "visitor", gclid: "123",
    eventSourceUrl: url.href, utm: { source: "meta" },
  })
  expect(attribution(new URL("https://example.org/quiz"), cookies).utm).toEqual({ campaign: "A" })
  expect(quizPayload(2, { annualRevenueRange: "UP_TO_150K" })).toEqual({
    step: 2, answers: { annualRevenueRange: "UP_TO_150K" },
  })
  expect(attribution(url, "ib_utm=%xx; _fbc=fb.1.2.previous", 42).fbc).toBe("fb.1.42.abc")
})

it("deduplica Lead mesmo sem armazenamento local", () => {
  const fbq = vi.fn()
  vi.stubGlobal("window", { fbq })
  try {
    trackLead("id-123")
    trackLead("id-123")
    expect(fbq).toHaveBeenCalledOnce()
    expect(fbq).toHaveBeenCalledWith("track", "Lead", {}, { eventID: "id-123" })
  } finally { vi.unstubAllGlobals() }
})
