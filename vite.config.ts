import path from "node:path";
import { fileURLToPath } from "node:url";
import mdx from "@mdx-js/rollup";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    { enforce: "pre", ...mdx() },
    react(),
    tailwindcss(),
    nodePolyfills({
      include: ["buffer"],
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src/web"),
      "@tax-engine": path.resolve(__dirname, "packages/tax-engine/src"),
    },
  },
  build: {
    outDir: "dist/web",
    emptyOutDir: true,
  },
});
