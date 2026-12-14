import { Hono } from "hono";
import { createAuth } from "./auth";
import type { Env } from "./env";
import { createCspMiddleware } from "./middleware/csp";
import {
  type AppBindings,
  type AuthMiddlewareDeps,
  createAuthMiddlewares,
} from "./middleware/require-auth";
import {
  type AdminAnnounceRouteDeps,
  createAdminAnnounceRoutes,
} from "./routes/admin-announce";
import { createBillingRoutes } from "./routes/billing";
import {
  type BillingManageRouteDeps,
  createBillingManageRoutes,
} from "./routes/billing-manage";
import {
  type CheckoutRouteDeps,
  createCheckoutRoutes,
} from "./routes/checkout";
import {
  createPublicIpcaRoutes,
  type IpcaRepository,
  runIpcaCronJob,
} from "./routes/cron-ipca";
import {
  createEmailUnsubscribeRoutes,
  runLifecycleCron,
} from "./routes/cron-lifecycle";
import {
  createRenewalCancelRoutes,
  runRenewalsCron,
} from "./routes/cron-renewals";
import {
  createExpressRoutes,
  type ExpressRouteDeps,
} from "./routes/express";
import { createLedgerRoutes } from "./routes/ledger";
import { createMeRoutes } from "./routes/me";
import { createGeoArticleRoutes } from "./pages/geo-articles";
import { createLlmsTxtRoutes } from "./pages/llms-txt";
import { renderLpFunilA } from "./pages/lp-funil-a";
import { createLpFunilBRoutes } from "./pages/lp-funil-b";
import { createSitemapRoutes } from "./pages/sitemap";
import { createContentRoutes } from "./routes/content";
import { createCspReportRoutes } from "./routes/csp-report";
import { createMediaRoutes } from "./routes/media";
import { createPortfolioRoutes } from "./routes/portfolio";
import { createQuizRoutes, type QuizRouteDeps } from "./routes/quiz";
import { createRefundRoutes, type RefundRouteDeps } from "./routes/refunds";
import {
  createWebhookRoutes,
  type WebhookRouteDeps,
} from "./routes/webhooks";

export interface CreateAppOptions {
  authMiddlewareDeps?: AuthMiddlewareDeps;
  getIpcaRepo?: (env: Env) => IpcaRepository;
  quizDeps?: QuizRouteDeps;
  expressDeps?: ExpressRouteDeps;
  checkoutDeps?: CheckoutRouteDeps;
  webhookDeps?: WebhookRouteDeps;
  refundDeps?: RefundRouteDeps;
  adminAnnounceDeps?: AdminAnnounceRouteDeps;
  billingManageDeps?: BillingManageRouteDeps;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = new Hono<AppBindings>();
  const { requireAuth, requireTier } = createAuthMiddlewares(
    options.authMiddlewareDeps
  );

  // CSP Report-Only (ou Enforce com CSP_ENFORCE=true) em todas as respostas HTML
  app.use("*", createCspMiddleware());

  app.get("/api/health", (c) => {
    return c.json({ ok: true });
  });

  // Coleta de violações CSP sem PII (application/csp-report e application/reports+json)
  app.route("/", createCspReportRoutes());

  // Better Auth (Magic Link + Google OAuth)
  app.on(["GET", "POST"], "/api/auth/*", (c) => {
    const auth = createAuth(c.env);
    return auth.handler(c.req.raw);
  });

  // Rota pública IPCA mais recente (cache 12h)
  app.route("/", createPublicIpcaRoutes(options.getIpcaRepo));

  // Quiz Funil A Web2App DR sem login (IB-021)
  app.route("/", createQuizRoutes(options.quizDeps));

  // Calculadora Express Funil B (IB-026)
  app.route("/", createExpressRoutes(options.expressDeps));

  // Descadastro de e-mails de ciclo via token assinado HMAC (IB-023)
  app.route("/", createEmailUnsubscribeRoutes());

  // Identidade e entitlement efetivo (IB-014)
  app.route("/", createMeRoutes(requireAuth));

  // CRUD de imóveis do portfólio (IB-014 — exige tier >= LITE; limite 4 no LITE)
  app.route("/", createPortfolioRoutes(requireAuth, requireTier));

  // Ledger mensal / importação CSV Airbnb (IB-016 — exige PRO, Doc 00 §3)
  app.route("/", createLedgerRoutes(requireAuth, requireTier));

  // Mídia HLS autenticada no R2 com suporte a Range (IB-018 — exige tier >= LITE)
  app.route("/", createContentRoutes(requireAuth));
  app.route("/", createMediaRoutes(requireAuth, requireTier));

  // Billing, assinatura e desligamento de auto-renew (IB-020 / IB-025 — exige auth)
  app.route("/", createBillingRoutes(requireAuth));
  app.route("/", createBillingManageRoutes(requireAuth, options.billingManageDeps));

  // Cancelamento 1-clique de renovação via link assinado HMAC do aviso prévio 7d (IB-025)
  app.route("/", createRenewalCancelRoutes(options.billingManageDeps));

  // Checkout Front/Bump + Status Pix + OTO 1-Click (IB-010 / IB-020)
  app.route("/", createCheckoutRoutes(requireAuth, options.checkoutDeps));

  // Webhooks AbacatePay v2 HMAC + idempotência (IB-011)
  app.route("/", createWebhookRoutes(options.webhookDeps));

  // Estorno administrativo 7 dias (IB-012)
  app.route("/", createRefundRoutes(options.refundDeps));

  // Anúncio administrativo 1x das aulas em vídeo HLS (IB-030)
  app.route("/", createAdminAnnounceRoutes(options.adminAnnounceDeps));

  // Rotas /api/* desconhecidas não podem cair no fallback SPA (index.html com 200).
  app.all("/api/*", (c) => {
    return c.json({ ok: false, error: "not_found" }, 404);
  });

  // LP Funil A SSR (IB-021): HTML completo sem JS para SEO/GEO e anúncios.
  app.get("/", (c) => {
    // HTML com nonce CSP por requisição: não pode ser reaproveitado por caches compartilhados.
    c.header("Cache-Control", "private, no-cache");
    return c.html(
      renderLpFunilA({
        origin: new URL(c.req.url).origin,
        metaPixelId: c.env.META_PIXEL_ID,
        nonce: c.get("cspNonce"),
      })
    );
  });

  // Quiz (SPA) com o ID do Pixel injetado no <head>. Só dígitos passam, então
  // não há como fechar o atributo nem injetar HTML pela variável de ambiente.
  app.get("/quiz", async (c) => {
    const res = await c.env.ASSETS.fetch(c.req.raw);
    const pixelId = c.env.META_PIXEL_ID?.trim();
    if (
      !pixelId ||
      !/^\d{1,32}$/.test(pixelId) ||
      !res.headers.get("content-type")?.includes("text/html")
    ) {
      return res;
    }
    return new HTMLRewriter()
      .on("head", {
        element(head) {
          head.append(`<meta name="meta-pixel-id" content="${pixelId}">`, {
            html: true,
          });
        },
      })
      .transform(res);
  });

  // Motor GEO: /llms.txt, /sitemap.xml e 4 artigos técnicos SSR (IB-028)
  app.route("/", createLlmsTxtRoutes());
  app.route("/", createSitemapRoutes());
  app.route("/", createGeoArticleRoutes());

  // LP Funil B SSR (/saas — IB-026)
  app.route("/", createLpFunilBRoutes());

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
    case "0 * * * *":
      // Recuperação horária de abandono Quiz/Checkout (+1h E2 / +24h E3 — IB-023)
      ctx.waitUntil(
        runLifecycleCron(env, Date.now(), { onlyAbandonment: true })
          .then((result) => {
            console.log("[cron] 0 * * * * — lifecycle abandono concluído", result);
          })
          .catch((error) => {
            console.error("[cron] 0 * * * * — erro no lifecycle abandono", error);
          })
      );
      break;
    case "0 14 * * *":
      // E-mails de ciclo R1 (E2/E3 abandono + E5/E6 upgrade Lite — IB-023) + renovação diária cardToken (IB-025)
      ctx.waitUntil(
        Promise.allSettled([
          runLifecycleCron(env).then((result) => {
            console.log("[cron] 0 14 * * * — lifecycle diário concluído", result);
          }),
          runRenewalsCron(env).then((result) => {
            console.log("[cron] 0 14 * * * — renovações cardToken concluídas", result);
          }),
        ]).then((outcomes) => {
          for (const outcome of outcomes) {
            if (outcome.status === "rejected") {
              console.error("[cron] 0 14 * * * — erro em tarefa diária", outcome.reason);
            }
          }
        })
      );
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
