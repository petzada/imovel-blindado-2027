import { and, desc, eq } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { createDb, subscriptions } from "../db";
import type { Env } from "../env";
import type { FetchLike } from "../lib/millionsend";
import { createWooviClient, type WooviClient } from "../lib/woovi";
import type { AppBindings } from "../middleware/require-auth";

export interface BillingManageRouteDeps {
  createWoovi?: (env: Env) => WooviClient;
  fetchImpl?: FetchLike;
  now?: () => number;
}

function mapBillingMethod(raw: string): "CARD_TOKEN_CRON" | "WOOVI_PIX_AUTO" | "MANUAL" {
  if (raw === "CARD_TOKEN_CRON") return "CARD_TOKEN_CRON";
  if (raw === "PIX_AUTO" || raw === "WOOVI_PIX_AUTO") return "WOOVI_PIX_AUTO";
  return "MANUAL";
}

// Mesmo contrato de `GET /api/billing` (Plan = PRO_*): o front usa `plans[plan]`.
function mapPlan(
  row: typeof subscriptions.$inferSelect,
): "PRO_ANNUAL_297" | "PRO_SEMI_197" | "PRO_MONTHLY_39" {
  if (row.cycle === "SEMIANNUALLY") return "PRO_SEMI_197";
  if (row.cycle === "MONTHLY") return "PRO_MONTHLY_39";
  return "PRO_ANNUAL_297";
}

/**
 * Rota self-service de cancelamento de assinatura (IB-025):
 * `POST /api/billing/cancel` (requireAuth) desliga `auto_renew = 0` e, quando
 * `provider === 'WOOVI'`, cancela também o mandato na API Woovi (mock em dev local).
 * Nunca revoga o período já pago (`pro_expires_at`).
 */
export function createBillingManageRoutes(
  requireAuth: MiddlewareHandler<AppBindings>,
  deps: BillingManageRouteDeps = {},
) {
  const routes = new Hono<AppBindings>();
  const makeWoovi =
    deps.createWoovi ?? ((env: Env) => createWooviClient(env, deps.fetchImpl));
  const now = deps.now ?? Date.now;

  routes.post("/api/billing/cancel", requireAuth, async (c) => {
    let requestedSubId: string | undefined;
    const contentType = c.req.header("content-type") ?? "";
    if (contentType.includes("application/json")) {
      try {
        const parsed = await c.req.json();
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const idVal = (parsed as Record<string, unknown>).subscriptionId;
          if (typeof idVal === "string" && idVal.trim()) {
            requestedSubId = idVal.trim();
          }
        }
      } catch {
        return c.json(
          { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
          400,
        );
      }
    }

    const db = createDb(c.env.DB);
    const userId = c.var.user.id;
    const nowMs = c.var.now ? c.var.now() : now();

    let target: typeof subscriptions.$inferSelect | undefined;
    if (requestedSubId) {
      target = (
        await db
          .select()
          .from(subscriptions)
          .where(
            and(
              eq(subscriptions.id, requestedSubId),
              eq(subscriptions.userId, userId),
            ),
          )
          .limit(1)
      )[0];
    } else {
      const subRows = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.userId, userId))
        .orderBy(desc(subscriptions.createdAt));
      target =
        subRows.find((s) => s.autoRenew === 1) ??
        subRows.find((s) => s.status === "ACTIVE") ??
        subRows[0];
    }

    if (!target) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    let wooviCancelled = false;
    if (target.provider === "WOOVI" && target.status !== "CANCELLED") {
      const woovi = makeWoovi(c.env);
      await woovi.cancelSubscription(target.providerSubId);
      wooviCancelled = true;
    }

    await db
      .update(subscriptions)
      .set({
        autoRenew: 0,
        nextRetryAt: null,
        ...(target.provider === "WOOVI" ? { status: "CANCELLED" } : {}),
        updatedAt: nowMs,
      })
      .where(eq(subscriptions.id, target.id));

    const updated = (
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, target.id))
        .limit(1)
    )[0]!;

    return c.json({
      ok: true,
      wooviCancelled,
      subscription: {
        id: updated.id,
        plan: mapPlan(updated),
        provider: updated.provider === "WOOVI" ? "WOOVI" : "ABACATEPAY",
        billingMethod: mapBillingMethod(updated.billingMethod),
        autoRenew: updated.autoRenew === 1,
        status: updated.status,
        currentPeriodEnd: updated.currentPeriodEnd > 0 ? updated.currentPeriodEnd : null,
      },
    });
  });

  return routes;
}
