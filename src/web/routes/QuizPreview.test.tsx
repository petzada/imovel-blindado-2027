import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { Preview } from "./QuizFlow"

it("exibe o diagnóstico sem inserir as cifras reais antes do e-mail", () => {
  const html = renderToStaticMarkup(<Preview answers={{ propertyRange: "4_6", annualRevenueRange: "260K_TO_400K" }} />)
  expect(html).toContain("Gatilho atingido")
  expect(html.match(/blur-sm/g)).toHaveLength(4)
  expect(html).not.toMatch(/R\$\s*\d|336000|21168/)
  expect(renderToStaticMarkup(<Preview answers={{ propertyRange: "1_2", annualRevenueRange: "UP_TO_150K" }} />))
    .toContain("Baixo risco")
})
