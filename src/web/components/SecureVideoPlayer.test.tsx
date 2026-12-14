import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { VideoComingSoon } from "./SecureVideoPlayer"

it("mostra o aviso de vídeo em breve apenas para o manifest ausente", () => {
  const html = renderToStaticMarkup(<VideoComingSoon status={404} />)
  expect(html).toContain("Vídeo em breve")
  expect(html).toContain('role="status"')
  for (const status of [200, 401, 403, 500]) {
    expect(renderToStaticMarkup(<VideoComingSoon status={status} />)).toBe("")
  }
})
