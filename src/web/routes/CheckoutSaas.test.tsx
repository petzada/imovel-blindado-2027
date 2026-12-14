import { afterEach, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { MemoryRouter } from "react-router-dom"
import { initSaasTags, saasPurchase } from "@/lib/checkout/saas"
import { simulateExpress } from "@/lib/fiscal-adapters"
import CheckoutSaas from "./CheckoutSaas"

afterEach(() => vi.unstubAllGlobals())

it("reserva o Pix avulso e as parcelas ao plano anual", () => {
  const render = (plan: string) => renderToStaticMarkup(<MemoryRouter initialEntries={["/saas/checkout?plan=" + plan]}><CheckoutSaas /></MemoryRouter>)
  const annual = render("annual")
  expect(annual).toContain("Cartão (até 12x)")
  expect(annual).toContain("Pix avulso")
  const monthly = render("monthly")
  expect(monthly).not.toContain("Pix avulso")
  expect(monthly).not.toContain("12x")
  for (const html of [annual, monthly]) {
    expect(html).toContain("Pix Automático")
    expect(html).toContain("R$ 47")
    expect(html).not.toMatch(/<input[^>]*type="checkbox"[^>]*checked/)
    expect(html).toContain("E-mail de acesso")
  }
})

it("deduplica as compras pela transação no Google e pelo evento no Pixel", async () => {
  const gtag = vi.fn(), fbq = vi.fn()
  vi.stubGlobal("window", { gtag, fbq })
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ tag: "AW-123", pro: "pro" })))
  await initSaasTags()
  const storage = new Map()
  vi.stubGlobal("sessionStorage", { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) })
  for (let i = 0; i < 2; i++) {
    saasPurchase(444, "SAAS_ANNUAL_397", "event", "order")
  }
  expect(gtag).toHaveBeenCalledTimes(1)
  expect(gtag).toHaveBeenCalledWith("event", "conversion", expect.objectContaining({ transaction_id: "order", send_to: "AW-123/pro" }))
  expect(fbq).toHaveBeenCalledTimes(1)
  expect(fbq).toHaveBeenCalledWith("track", "Purchase", expect.objectContaining({ value: 444 }), { eventID: "event" })
})

it("projeta a PF nos dois anos e usa o gatilho do motor", () => {
  const inputs = { monthlyRevenueCents: 2400000, propertyCount: 4, rentalType: "SHORT_STAY" } as const
  const result = simulateExpress(inputs)
  expect(result.pfTrigger.status).toBe("RED")
  expect(result.year2033.pf.totalCostMonthly).toBeGreaterThan(result.year2027.pf.totalCostMonthly)
  expect(simulateExpress({ ...inputs, propertyCount: 3 }).pfTrigger.isPfTaxpayerIbsCbs).toBe(false)
})
