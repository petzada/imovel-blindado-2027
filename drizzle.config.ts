import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/worker/db/schema.ts",
  out: "./src/worker/db/migrations",
  dialect: "sqlite",
  strict: true,
  verbose: true,
});
