import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Bundle autocontido da Calculadora Express para a LP SSR `/saas` (sem router/App da SPA).
// Roda depois do build da SPA, no mesmo `dist/web`, sem apagá-lo (mesmo modo/env `production`).
export default mergeConfig(
  base,
  defineConfig({
    build: {
      outDir: "dist/web",
      emptyOutDir: false,
      manifest: "express-manifest.json",
      copyPublicDir: false,
      rollupOptions: {
        input: path.resolve(__dirname, "src/web/entries/express.tsx"),
        output: {
          entryFileNames: "assets/express-[hash].js",
          chunkFileNames: "assets/express-[name]-[hash].js",
          assetFileNames: "assets/express-[name]-[hash][extname]",
          inlineDynamicImports: true,
        },
      },
    },
  }),
);
