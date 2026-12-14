import mdx from "@mdx-js/rollup";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [{ enforce: "pre", ...mdx() }],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src/web"),
      "@tax-engine": path.resolve(__dirname, "packages/tax-engine/src"),
    },
  },
  test: {
    include: [
      "packages/**/tests/**/*.test.ts",
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
    ],
  },
});
