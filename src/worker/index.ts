import { Hono } from "hono";
import { createAuth } from "./auth";
import type { Env } from "./env";
import {
  type AppBindings,
  type AuthMiddlewareDeps,
  createAuthMiddlewares,
} from "./middleware/require-auth";
import {
  createPublicIpcaRoutes,
  type IpcaRepository,
  runIpcaCronJob,
} from "./routes/cron-ipca";

export interface CreateAppOptions {
  authMiddlewareDeps?: AuthMiddlewareDeps;
  getIpcaRepo?: (env: Env) => IpcaRepository;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = new Hono<AppBindings>();
  const { requireAuth, requireTier } = createAuthMiddlewares(
    options.authMiddlewareDeps
  );

  app.get("/api/health", (c) => {
    return c.json({ ok: true });
  });

  // Better Auth (Magic Link + Google OAuth)
  app.on(["GET", "POST"], "/api/auth/*", (c) => {
    const auth = createAuth(c.env);
    return auth.handler(c.req.raw);
  });

  // Rota pública IPCA mais recente (cache 12h)
  app.route("/", createPublicIpcaRoutes(options.getIpcaRepo));

  // Rotas de prova dos middlewares (IB-003; substituídas no IB-014). Só
  // retornam o tier do próprio usuário — nenhum dado pessoal.
  app.get("/api/portfolio/ping", requireAuth, (c) => {
    return c.json({ ok: true, tier: c.var.entitlement.tier });
  });

  app.get("/api/pro/ping", requireAuth, requireTier("PRO"), (c) => {
    return c.json({ ok: true, tier: c.var.entitlement.tier });
  });

  // Rotas /api/* desconhecidas não podem cair no fallback SPA (index.html com 200).
  app.all("/api/*", (c) => {
    return c.json({ ok: false, error: "not_found" }, 404);
  });

  app.all("*", (c) => {
    return c.env.ASSETS.fetch(c.req.raw);
  });

  return app;
}

const app = createApp();

const scheduled: ExportedHandlerScheduledHandler<Env> = async (
  controller,
  env,
  ctx
) => {
  switch (controller.cron) {
    case "0 12 12 * *":
      // Sync IPCA BCB SGS 433 + alertas de gatilho E7 (IB-008)
      ctx.waitUntil(
        runIpcaCronJob(env)
          .then((result) => {
            console.log("[cron] 0 12 12 * * — sync IPCA concluído", result);
          })
          .catch((error) => {
            console.error("[cron] 0 12 12 * * — erro no sync IPCA", error);
          })
      );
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
