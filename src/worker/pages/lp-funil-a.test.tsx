// @vitest-environment node
/** @jsxImportSource hono/jsx */
import { expect, it } from "vitest"
import { renderLpFunilA } from "./lp-funil-a"

const origin = "https://example.com"
it("renderiza conteúdo, links e dados estruturados antes do JavaScript", () => {
  const html = renderLpFunilA({ origin })
  expect(html).toMatch(/^<!doctype html>/)
  expect(html).toContain("<title>ImóvelBlindado")
  expect(html).toContain('property="og:title"')
  expect(html).toContain('property="og:image" content="https://example.com/og/funil-a.png"')
  expect(html).toContain('href="/quiz"')
  expect(html).toContain("Como a reforma muda o imposto do")
  expect(html).toContain("Iniciar diagnóstico gratuito")
  expect(html).toContain("sem pedir e-mail")
  expect(html).not.toContain("R$ 97")
  const schemas = [...html.matchAll(/<script type="application\/ld\+json">(.+?)<\/script>/g)].map(m => JSON.parse(m[1]!))
  expect(schemas.map(schema => schema["@type"])).toEqual(["Course", "FAQPage"])
  expect(schemas[1].mainEntity).toHaveLength(3)
  expect(html).not.toContain("fbevents.js")
})

it("inicia PageView apenas com ID numérico", () => {
  expect(renderLpFunilA({ origin, metaPixelId: "123" })).toContain("fbq('track','PageView')")
  expect(renderLpFunilA({ origin, metaPixelId: "</script>" })).not.toContain("fbevents.js")
})

it("mantém a query nos CTAs e grava a atribuição por 90 dias", () => {
  const html = renderLpFunilA({ origin })
  const script = html.match(/<script>([\s\S]+?)<\/script>/)?.[1]
  expect(script).toBeDefined()
  const writes: string[] = []
  const links = [{ search: "" }, { search: "" }]
  const document = {
    querySelectorAll: () => links,
    set cookie(value: string) { writes.push(value) },
  }
  const search = "?utm_source=meta&fbclid=abc&gclid=test"
  new Function("document", "location", script!)(document, { search, protocol: "https:" })
  expect(links.map(link => link.search)).toEqual([search, search])
  expect(writes).toHaveLength(4)
  expect(writes[1]).toMatch(/^_fbc=fb\.1\.\d+\.abc;/)
  expect(writes[2]).toMatch(/^_fbp=fb\.1\.\d+\.\d+;/)
  expect(writes.every(value => value.includes("Max-Age=7776000; Path=/; SameSite=Lax; Secure"))).toBe(true)
})

it("não regrava _fbc do mesmo fbclid nem sobrescreve _fbp existente", () => {
  const script = renderLpFunilA({ origin }).match(/<script>([\s\S]+?)<\/script>/)![1]!
  const writes: string[] = []
  const document = {
    querySelectorAll: () => [],
    get cookie() { return "_fbc=fb.1.111.abc; _fbp=fb.1.1.42" },
    set cookie(value: string) { writes.push(value) },
  }
  new Function("document", "location", script)(document, { search: "?fbclid=abc", protocol: "http:" })
  expect(writes).toEqual([])
})

it("não reflete a querystring no HTML do SSR", () => {
  const html = renderLpFunilA({ origin: "https://example.com" })
  expect(html).not.toContain("location.search=")
  expect(renderLpFunilA({ origin, metaPixelId: "1'+alert(1)+'" })).not.toContain("alert(1)")
})
