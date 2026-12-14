import { run } from "@mdx-js/mdx"
import * as runtime from "react/jsx-runtime"
import { guideComponents } from "@/components/mdx/GuideComponents"

const RELOAD_FLAG = "ib:guide-csp-reload"

// A CSP vale para o documento inteiro. Só /app e /app/* recebem 'unsafe-eval';
// quando o usuário chega ao guia por navegação client-side (ex.: checkout -> /app),
// o documento ainda tem a CSP da rota de entrada e o run() do MDX é bloqueado.
// Nesse caso recarrega uma vez para obter a CSP de /app.
function reloadForAppCsp(error: unknown): boolean {
  if (!(error instanceof EvalError) && !/unsafe-eval|content security policy/i.test(String(error))) return false
  try {
    if (sessionStorage.getItem(RELOAD_FLAG)) return false
    sessionStorage.setItem(RELOAD_FLAG, "1")
  } catch { return false }
  window.location.reload()
  return true
}

export async function loadGuide(slug: string) {
  const response = await fetch("/api/content/" + encodeURIComponent(slug), {
    credentials: "same-origin", cache: "no-store", redirect: "error",
  })
  if (response.status === 403) return null
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/javascript")) {
    throw new Error("Falha ao carregar o texto (" + response.status + ")")
  }
  const code = await response.text()
  try {
    const { default: Content } = await run(code, {
      ...runtime, useMDXComponents: () => guideComponents,
    })
    try { sessionStorage.removeItem(RELOAD_FLAG) } catch { /* sem storage */ }
    return Content
  } catch (error) {
    if (reloadForAppCsp(error)) return new Promise<never>(() => {})
    throw error
  }
}
