/** @jsxRuntime automatic @jsxImportSource hono/jsx */
import { expect, it, vi } from "vitest"
import { createLpFunilBRoutes } from "./lp-funil-b"
import type { Env } from "../env"

const ASSETS = {
  fetch: async () => Response.json({ "src/web/entries/express.tsx": { file: "assets/express-abc123.js" } }),
} as unknown as Fetcher
const app = createLpFunilBRoutes()
const url = "https://example.org/saas"
it("renderiza o comparativo, ofertas e FAQ sem JavaScript e persiste o clique por 90 dias", async () => {
  const res = await app.request(url + "?gclid=click-123", {}, {
    ASSETS, META_PIXEL_ID: " 12345 ", GOOGLE_ADS_TAG_ID: " AW-987 ",
  } as Env)
  expect(res.status).toBe(200)
  expect(res.headers.get("set-cookie")).toMatch(/_gclid=click-123;.*Max-Age=7776000/i)
  const html = await res.text()
  for (const part of ["R$ 397,00/ano", "R$ 49,00/mês", "R$ 47,00", 'id="express-calculator"', 'id="calculadora"',
    'href="' + url + '"', "/assets/express-abc123.js", "fbq('init','12345')", "gtag('config','AW-987')",
    "2027", "2033", "/saas/checkout?plan=monthly", "/saas/checkout?plan=annual"]) expect(html).toContain(part)
  const schemas = [...html.matchAll(/<script type="application\/ld\+json">(.+?)<\/script>/g)].map(m => JSON.parse(m[1]!))
  expect(schemas.map(s => s["@type"])).toEqual(["Product", "FAQPage"])
  expect(schemas[0].offers).toMatchObject([{ "@type": "Offer", price: 397 }, { "@type": "Offer", price: 49 }])
  expect(schemas[1].mainEntity).toHaveLength(4)
})

it("funciona sem variáveis de anúncios configuradas", async () => {
  const res = await app.request(url, {}, { ASSETS } as Env)
  expect(res.status).toBe(200)
  expect(await res.text()).not.toMatch(/googletagmanager|fbevents/)
})

it("disponibiliza só os identificadores públicos para o checkout", async () => {
  const res = await app.request(url + "?config=tracking", {}, {
    ASSETS, META_PIXEL_ID: " 321 ", GOOGLE_ADS_TAG_ID: " AW-12345 ", GOOGLE_ADS_CONVERSION_LABEL_PRO: " compra_1 ",
    GOOGLE_ADS_DEVELOPER_TOKEN: "privado",
  } as Env)
  expect(await res.json()).toEqual({ pixel: "321", tag: "AW-12345", pro: "compra_1", lead: "" })
})

it("descarta identificadores de anúncios inválidos", async () => {
  const env = { ASSETS, META_PIXEL_ID: "1<script>", GOOGLE_ADS_TAG_ID: "AW-99';alert(1)" } as Env
  const html = await (await app.request(url, {}, env)).text()
  expect(html).not.toMatch(/fbevents|googletagmanager|alert\(1\)/)
  expect(await (await app.request("https://example.org/saas?config=tracking", {}, env)).json()).toMatchObject({ pixel: "", tag: "" })
})

it("renderiza a LP sem calculadora (200 com CTA para planos) e loga erro quando express-manifest.json falta", async () => {
  const errSpy = vi.spyOn(console, "error").mockImplementation(() => {})
  try {
    const missingAssets = {
      fetch: async () => new Response("Not Found", { status: 404 }),
    } as unknown as Fetcher
    const res = await app.request(url, {}, { ASSETS: missingAssets } as Env)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain("Escolha seu plano Pro")
    expect(html).toContain('href="#planos"')
    expect(html).toContain("/saas/checkout?plan=annual")
    expect(html).not.toContain('id="express-calculator"')
    expect(html).not.toContain('<script type="module"')
    expect(errSpy).toHaveBeenCalledWith(
      "[lp-funil-b] express-manifest.json indisponível; renderizando LP sem calculadora",
      { reason: "http_error", status: 404 }
    )
  } finally {
    errSpy.mockRestore()
  }
})
