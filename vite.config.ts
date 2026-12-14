import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Build em 2 passos (`vite build && vite build -c vite.express.config.ts`): este config gera a SPA
// com o chunk de entrada inalterado; `vite.express.config.ts` gera o bundle autocontido da
// Calculadora Express (`/assets/express-[hash].js`) usado pela LP SSR `/saas`.
export default defineConfig({
  plugins: [
    {
      name: "exclude-paid-mdx",
      enforce: "pre",
      load(id) {
        if (/\.mdx(?:\?|$)|\/dist\/content\//i.test(id)) this.error("Use /api/content para carregar MDX");
      },
    },
    react(),
    tailwindcss(),
    nodePolyfills({
      include: ["buffer"],
    }),
  ],
  server: {
    fs: {
      deny: [
        ".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", "**/.git/**",
        ".dev.vars*", "**/.wrangler/**", "**/*.mdx", "**/dist/content/**",
      ],
    },
  },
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
