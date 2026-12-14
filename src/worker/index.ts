import { Hono } from "hono";
import type { Env } from "./env";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => {
  return c.json({ ok: true });
});

// Rotas /api/* desconhecidas não podem cair no fallback SPA (index.html com 200).
app.all("/api/*", (c) => {
  return c.json({ ok: false, error: "not_found" }, 404);
});

app.all("*", (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

const scheduled: ExportedHandlerScheduledHandler<Env> = async (
  controller,
  _env,
  _ctx
) => {
  switch (controller.cron) {
    case "0 12 12 * *":
      // Sync IPCA BCB SGS 433 + alertas de gatilho (IB-008)
      console.log("[cron] 0 12 12 * * — sync IPCA stub");
      break;
    case "0 12 1 * *":
      // Lembrete mensal de upload do CSV Airbnb
      console.log("[cron] 0 12 1 * * — lembrete mensal CSV stub");
      break;
    case "0 14 * * *":
      // Avisos prévios de renovação (7 dias) + cobrança recorrente cardToken
      console.log("[cron] 0 14 * * * — renovação diária stub");
      break;
    default:
      console.log(`[cron] Expressão não mapeada: ${controller.cron}`);
      break;
  }
};

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<Env>;
