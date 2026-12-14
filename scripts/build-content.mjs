import { mkdir, readFile, writeFile } from "node:fs/promises"
import { compile } from "@mdx-js/mdx"
import catalog from "../src/shared/guides.json" with { type: "json" }

await mkdir("dist/content", { recursive: true })
const manifest = []
for (const [group, entries] of Object.entries(catalog)) {
  const prefix = group === "kit" ? "kits" : "content"
  for (const { slug } of entries) {
    const source = await readFile(`src/web/content/mdx/${slug}.mdx`, "utf8")
    const code = await compile(source, {
      outputFormat: "function-body",
      providerImportSource: "@mdx-js/react",
    })
    await writeFile(`dist/content/${slug}.js`, String(code))
    manifest.push({ slug, key: `guides/${prefix}/${slug}.js` })
  }
}
await writeFile("dist/content/manifest.json", JSON.stringify(manifest, null, 2) + "\n")
