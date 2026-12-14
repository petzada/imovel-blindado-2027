import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"

const target = process.argv[2]
if (!["--local", "--remote"].includes(target)) throw new Error("Informe --local ou --remote")
const wrangler = "node_modules/wrangler/bin/wrangler.js"
const manifest = JSON.parse(await readFile("dist/content/manifest.json", "utf8"))
for (const { slug, key } of manifest) {
  execFileSync(process.execPath, [wrangler, "r2", "object", "put",
    "imovelblindado-media/" + key, "--file", "dist/content/" + slug + ".js",
    "--content-type", "text/javascript; charset=utf-8", target], { stdio: "inherit" })
}
