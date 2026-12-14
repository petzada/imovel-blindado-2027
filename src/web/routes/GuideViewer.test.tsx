import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { renderToReadableStream } from "react-dom/server"
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom"
import catalog from "../../shared/guides.json"
import { compile } from "@mdx-js/mdx"
import { readFile } from "node:fs/promises"
import GuideViewer from "./GuideViewer"

const { modules, kit } = catalog

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const source = await readFile("src/web/content/mdx/" + url.split("/").pop() + ".mdx", "utf8")
    const code = await compile(source, { outputFormat: "function-body", providerImportSource: "@mdx-js/react" })
    return new Response(String(code), { headers: { "Content-Type": "text/javascript" } })
  }))
})

async function render(slug = "", hasBumpKit = false, tier = "LITE", id = "A") {
  const context = { user: { id }, entitlement: { tier, hasBumpKit } }
  const stream = await renderToReadableStream(
    <MemoryRouter initialEntries={["/app/guia/" + slug]}>
      <Routes>
        <Route element={<Outlet context={context} />}>
          <Route path="/app/guia/:slug?" element={<GuideViewer />} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  await stream.allReady
  return (await new Response(stream).text()).replaceAll("<!-- -->", "")
}

afterEach(() => vi.unstubAllGlobals())

it.each([...modules, ...kit])("renderiza $slug com aviso e tabela", async ({ slug }) => {
  const html = await render(slug, true)
  expect(fetch).toHaveBeenCalledWith("/api/content/" + slug, expect.objectContaining({ cache: "no-store" }))
  expect(html).toContain("CRC")
  expect(html).toContain("OAB")
  expect(html).toContain("<table")
  expect(html.includes("?upgrade=GUIDE")).toBe(["modulo-04", "modulo-05"].includes(slug))
})

it("oferece upgrade ou kit quando o servidor nega uma leitura", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 403 })))
  expect(await render("modulo-01")).toContain("?upgrade=GUIDE")
  const html = await render("kit-bump-carne-leao", true)
  expect(html).toContain("?offer=BUMP_KIT")
  expect(html).not.toContain("Marcar como concluído")
})

it("bloqueia acesso direto ao Kit inclusive no Pro sem compra", async () => {
  for (const { slug } of kit) {
    const html = await render(slug, false, "PRO")
    expect(html).toContain("/app/conta?offer=BUMP_KIT")
    expect(html).not.toContain("<article")
  }
})

it("separa os módulos pagos do acesso gratuito e do upgrade Pro", async () => {
  expect(await render("modulo-01", false, "FREE")).not.toContain("<video")
  expect(await render("modulo-04", false, "PRO")).not.toContain("?upgrade=GUIDE")
})

it("lê o progresso por usuário, sem contar itens do Kit ou repetidos", async () => {
  vi.stubGlobal("localStorage", { getItem: (key: string) => key === "guide:v1:A"
    ? JSON.stringify(["modulo-01", "modulo-01", "kit-bump-carne-leao"]) : "inválido" })
  expect(await render()).toContain("1 de 6 concluídos")
  expect(await render("", false, "LITE", "B")).toContain("0 de 6 concluídos")
})
