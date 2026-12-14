import { expect, it, vi } from "vitest"
import { captureVisit } from "./QuizFlow"

it("gera _fbp no acesso direto ao quiz e preserva o identificador da visita", () => {
  let cookie = ""
  const write = vi.fn((value: string) => { cookie = value.split(";")[0]! })
  vi.stubGlobal("location", new URL("https://example.org/quiz"))
  vi.stubGlobal("document", { get cookie() { return cookie }, set cookie(value: string) { write(value) }, querySelector: () => null })
  try {
    captureVisit()
    captureVisit()
    expect(cookie).toMatch(/^_fbp=fb\.1\.\d+\.\d+$/)
    expect(write).toHaveBeenCalledOnce()
  } finally { vi.unstubAllGlobals() }
})
