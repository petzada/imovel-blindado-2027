import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { maskCpf, PixAutoAddressForm, validCpf } from "./PixAutoAddressForm"

it("aplica a máscara progressiva e verifica os dois dígitos do CPF", () => {
  expect(maskCpf("52998")).toBe("529.98")
  expect(maskCpf("52998224725")).toBe("529.982.247-25")
  expect(validCpf("529.982.247-25")).toBe(true)
  for (const cpf of ["", "123", "11111111111", "52998224715", "52998224726"]) expect(validCpf(cpf)).toBe(false)
})

it("permite preencher o endereço inteiro manualmente e identifica a consulta de CEP", () => {
  const html = renderToStaticMarkup(<PixAutoAddressForm busy={false} onSubmit={vi.fn()}>{null}</PixAutoAddressForm>)
  for (const field of ["name", "email", "taxId", "zipcode", "street", "number", "complement", "city", "neighborhood", "state"])
    expect(html).toContain('name="' + field + '"')
  expect(html).not.toContain('name="phone"')
  expect(html.match(/<input[^>]*name="zipcode"[^>]*>/)?.[0]).toMatch(/aria-describedby="[^"]+lookup"/)
})
