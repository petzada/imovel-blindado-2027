import { afterEach, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { MemoryRouter } from "react-router-dom"
import CheckoutFront from "@/routes/CheckoutFront"
import OtoOffer from "@/routes/OtoOffer"
import DownsellOffer from "@/routes/DownsellOffer"
import CheckEmail from "@/routes/CheckEmail"

afterEach(() => vi.unstubAllGlobals())

it("pré-preenche o contato do quiz e oferece o kit desmarcado", () => {
  const state = { name: "Ana", email: "ana@example.org" }
  const html = renderToStaticMarkup(<MemoryRouter initialEntries={[{ pathname: "/checkout", state }]}><CheckoutFront /></MemoryRouter>)
  expect(html).toContain('value="ana@example.org"')
  expect(html).toContain('value="Ana"')
  expect(html).toContain("Cartão (até 12x)")
  expect(html).toContain("R$ 47")
  expect(html).not.toMatch(/<input[^>]*type="checkbox"[^>]*checked/)
  expect(html).not.toContain("Pix Automático")
  expect(html).toContain("Garantia de 7 dias")
  expect(html).not.toContain("Aviso legal")
  expect(html).toContain('name="taxId"')
  expect(html).not.toContain('name="cellphone"')
  expect(html).toContain("Pagamento seguro via Pix e cartão de crédito")
  expect(html).toContain("Mastercard")
  expect(html).toContain("Visa")
})

it("oferece 1 clique e até 12 parcelas no anual e 6 no semestral após cartão", () => {
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => key === "ib:method" ? "CARD" : null })
  const annual = renderToStaticMarkup(<MemoryRouter><OtoOffer /></MemoryRouter>)
  const semi = renderToStaticMarkup(<MemoryRouter><DownsellOffer /></MemoryRouter>)
  expect(annual).toContain("Cartão salvo · 1 clique")
  expect(annual).toContain("até 12x")
  expect(semi).toContain("Pix Automático (renova sozinho)")
  expect(annual).toContain("Pix Automático (renova sozinho)")
  expect(semi).toContain("até 6x")
  expect(semi).not.toContain("até 7x")
  expect(semi).toContain("R$ 39,00/mês")
})

it("após Pix oferece cartão novo e Pix avulso e separa o acesso por e-mail", () => {
  const annual = renderToStaticMarkup(<MemoryRouter><OtoOffer /></MemoryRouter>)
  expect(annual).toContain("Cartão novo")
  expect(annual).toContain("Pix avulso")
  expect(annual).not.toContain("Cartão salvo")
  const email = renderToStaticMarkup(<CheckEmail />)
  expect(email).toContain("link de acesso")
  expect(email).not.toContain("ATUALIZAR")
})
