import { afterEach, expect, it, vi } from "vitest"
import { attemptKey, contentId, destination, frontTotal, save, trackPayment } from "./state"

afterEach(() => vi.unstubAllGlobals())

it("cobra o kit só quando selecionado", () => {
  expect(frontTotal(false)).toBe(97)
  expect(frontTotal(true)).toBe(144)
})

it("só apresenta a oferta com confirmação de pagamento e de login", () => {
  for (const status of ["PENDING", "FAILED", "EXPIRED"]) {
    expect(destination({ status, nextStep: "OTO", autoLogin: true }, true)).toBeNull()
    expect(destination({ status }, false)).toBeNull()
  }
  const status = "PAID"
  expect(destination({ status, nextStep: "OTO", autoLogin: true }, true)).toBe("/oferta-pro")
  expect(destination({ status, nextStep: "CHECK_EMAIL", autoLogin: true }, true)).toBe("/verifique-email")
  expect(destination({ status, nextStep: "OTO" }, true)).toBe("/verifique-email")
  expect(destination({ status, nextStep: "CHECK_EMAIL", autoLogin: false }, false)).toBe("/app")
})

it("reutiliza o UUID persistido até encerrar a tentativa", () => {
  const data = new Map<string, string>()
  vi.stubGlobal("sessionStorage", {
    getItem: data.get.bind(data), setItem: data.set.bind(data), removeItem: data.delete.bind(data),
  })
  const id = attemptKey("front")
  expect(data.get("front")).toBe(id)
  expect(attemptKey("front")).toBe(id)
  expect(attemptKey("oto")).not.toBe(id)
  save("front", "")
  expect(attemptKey("front")).not.toBe(id)
})

it("deduplica Purchase pelo ID do Worker e preserva o total em reais", () => {
  const fbq = vi.fn()
  vi.stubGlobal("window", { fbq })
  trackPayment("Purchase", 144)
  trackPayment("Purchase", 144, "worker-1")
  trackPayment("Purchase", 144, "worker-1")
  expect(fbq).toHaveBeenCalledOnce()
  expect(fbq).toHaveBeenCalledWith("track", "Purchase", { value: 144, currency: "BRL" }, { eventID: "worker-1" })
})

it("envia ao Pixel os mesmos content_ids da CAPI, sem dados pessoais", () => {
  expect(contentId(undefined, 97)).toBe("front_lite")
  expect(contentId(undefined, 144)).toBe("front_plus_bump")
  expect(contentId("PRO_ANNUAL_297", 297)).toBe("pro_annual")
  expect(contentId("PRO_SEMI_197", 197)).toBe("pro_semi")
  expect(contentId("PRO_MONTHLY_39", 39)).toBe("pro_monthly")
  const fbq = vi.fn()
  vi.stubGlobal("window", { fbq })
  trackPayment("Purchase", 297, "worker-oto", ["pro_annual"])
  expect(fbq).toHaveBeenCalledWith("track", "Purchase", { value: 297, currency: "BRL", content_ids: ["pro_annual"] }, { eventID: "worker-oto" })
})
