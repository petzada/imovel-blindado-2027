import { afterEach, expect, it, vi } from "vitest"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

it("renderiza widgets isolados sem ready e ignora callbacks após desmontar", async () => {
  const render = vi.fn((_node: HTMLElement, _options: Record<string, (token?: string) => void>) => crypto.randomUUID())
  const remove = vi.fn()
  vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "site-test")
  vi.stubGlobal("window", { turnstile: { render, remove } })
  const { mountVerification } = await import("./turnstile")
  const first = new AbortController(), second = new AbortController()
  const token = vi.fn(), fail = vi.fn()
  await mountVerification({} as HTMLElement, first.signal, token, fail)
  await mountVerification({} as HTMLElement, second.signal, token, fail)
  expect(render).toHaveBeenCalledTimes(2)
  first.abort()
  expect(remove).toHaveBeenCalledWith(render.mock.results[0]!.value)
  render.mock.calls[0]![1].callback!("antigo")
  render.mock.calls[1]![1].callback!("válido")
  render.mock.calls[1]![1]["expired-callback"]!()
  expect(token.mock.calls).toEqual([["válido"], [""]])
  second.abort()
  expect(remove).toHaveBeenCalledTimes(2)
})
