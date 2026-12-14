import { afterEach, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { parseFeature } from "./ProUpgradeModal"
import { Checkout } from "./upgrade/Checkout"
import { checkout, getStatus, plans, stopRenewal } from "@/lib/api/billing"

afterEach(() => vi.unstubAllGlobals())

it("reconhece gatilhos e o link do guia, ignorando parâmetros estranhos", () => {
  for (const name of ["5TH_PROPERTY", "PROJECTION_2033", "PDF_DOSSIER", "CSV_IMPORT", "SPOUSE_SPLIT", "STAY_91", "DAILY_MARKUP", "ART_487"])
    expect(parseFeature(name)).toBe(name)
  expect(parseFeature("GUIDE")).toBe("PROJECTION_2033")
  expect(parseFeature("constructor")).toBeUndefined()
  expect(parseFeature(null)).toBeUndefined()
})

it("oferece cartão salvo em um clique, respeitando os limites do checkout", () => {
  const html = renderToStaticMarkup(<Checkout kit={false} savedCard={{ brand: "Visa", last4: "1234" }}
    paid={vi.fn()} busy={false} setBusy={vi.fn()} />)
  expect(html).toContain("Ativar Pro com 1 clique (cartão final 1234)")
  expect(html).toContain("12x com acréscimo")
  expect(html).toContain("Renovação automática")
  expect(Object.values(plans).map(p => [p.price, p.max])).toEqual([[297, 12], [197, 6], [39, 1]])
})

it("inicia pelo Pix sem cartão e não oferece cartão novo ou parcelas no Kit", () => {
  const render = (kit: boolean) => renderToStaticMarkup(<Checkout kit={kit} savedCard={null}
    paid={vi.fn()} busy={false} setBusy={vi.fn()} />)
  expect(render(false)).toContain("Pix Automático (renova sozinho)")
  expect(render(true)).not.toContain("Pix Automático")
  expect(render(false)).toContain("Cartão novo")
  expect(render(true)).toContain("Gerar Pix")
  expect(render(true)).not.toMatch(/Cartão novo|Parcelas|Renovação automática/)
})

it("envia apenas os campos do contrato e preserva os cabeçalhos do checkout", async () => {
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ status: "PAID" }))
  vi.stubGlobal("fetch", fetcher)
  const card = { plan: "PRO_SEMI_197", paymentMethod: "NEW_CARD", installments: 2, cardSingleUseToken: "ctok_test" } as const
  await checkout(card, "key", "proof")
  await checkout({ paymentMethod: "PIX" }, "kit", "")
  await getStatus("a/b", new AbortController().signal)
  await stopRenewal("sub-1")
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["/api/checkout/oto", "/api/checkout/bump", "/api/orders/a%2Fb/status", "/api/billing/cancel"])
  const [oto, kit, , cancel] = fetcher.mock.calls.map(([, init]) => init)
  if (!oto || !kit) throw new Error("Checkout não enviado")
  expect(oto.body).toBe(JSON.stringify(card))
  expect(new Headers(oto.headers).get("cf-turnstile-response")).toBe("proof")
  expect(new Headers(oto.headers).get("Idempotency-Key")).toBe("key")
  expect(kit.body).toBe(JSON.stringify({ paymentMethod: "PIX" }))
  expect(cancel).toMatchObject({ method: "POST", body: JSON.stringify({ subscriptionId: "sub-1" }) })
})
