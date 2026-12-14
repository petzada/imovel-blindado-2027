import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom"
import Art487Tool, { Contract } from "./Art487Tool"

it("exibe o caso residencial 3 do Doc 01, de outubro de 2024 a outubro de 2028", () => {
  const html = renderToStaticMarkup(<Contract />).replaceAll("\u00a0", " ")
  for (const value of ["2024-10-10", "2028-10-10", "5.000,00", "22 meses", "R$ 4.015,00", "R$ 3.012,11", "R$ 1.002,89", "bg-danger-soft"])
    expect(html).toContain(value)
})

it("limita a conta Lite à prévia fictícia e à oferta do Pro", () => {
  const html = renderToStaticMarkup(<MemoryRouter>
    <Routes><Route element={<Outlet context={{ entitlement: { isProActive: false } }} />}>
      <Route index element={<Art487Tool />} />
    </Route></Routes>
  </MemoryRouter>)
  expect(html).toContain("Exemplo fictício")
  expect(html).toContain("Conhecer o plano Pro")
  expect(html).not.toContain("Aluguel mensal")
})
