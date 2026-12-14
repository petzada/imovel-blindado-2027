import { run } from "@mdx-js/mdx"
import * as runtime from "react/jsx-runtime"
import { guideComponents } from "@/components/mdx/GuideComponents"

export async function loadGuide(slug: string) {
  const response = await fetch("/api/content/" + encodeURIComponent(slug), {
    credentials: "same-origin", cache: "no-store", redirect: "error",
  })
  if (response.status === 403) return null
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/javascript")) {
    throw new Error("Falha ao carregar o texto (" + response.status + ")")
  }
  const { default: Content } = await run(await response.text(), {
    ...runtime, useMDXComponents: () => guideComponents,
  })
  return Content
}
