import { and, desc, eq, ne } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import {
  account,
  createDb,
  orders,
  paymentMethods,
  subscriptions,
} from "../db";
import { toEffectiveEntitlement } from "../lib/entitlements";
import type { AppBindings } from "../middleware/require-auth";

type BillingPlan = "PRO_ANNUAL_297" | "PRO_SEMI_197" | "PRO_MONTHLY_39";
type BillingProduct = "FRONT" | "BUMP" | BillingPlan;
type BillingMethodDTO = "CARD_TOKEN_CRON" | "WOOVI_PIX_AUTO" | "MANUAL";

function mapCycleToPlan(cycle: string): BillingPlan {
  switch (cycle) {
    case "SEMIANNUALLY":
      return "PRO_SEMI_197";
    case "MONTHLY":
      return "PRO_MONTHLY_39";
    default:
      return "PRO_ANNUAL_297";
  }
}

function mapBillingMethod(raw: string): BillingMethodDTO {
  if (raw === "CARD_TOKEN_CRON") return "CARD_TOKEN_CRON";
  if (raw === "PIX_AUTO" || raw === "WOOVI_PIX_AUTO") return "WOOVI_PIX_AUTO";
  return "MANUAL";
}

function mapOrderKindToProduct(orderKind: string): BillingProduct {
  switch (orderKind) {
    case "FRONT_LITE":
    case "FRONT_PLUS_BUMP":
      return "FRONT";
    case "BUMP_ONLY":
      return "BUMP";
    case "DOWNSELL_PRO_SEMI":
      return "PRO_SEMI_197";
    case "DOWNSELL_PRO_MONTHLY":
      return "PRO_MONTHLY_39";
    case "OTO_PRO_ANNUAL":
    case "SAAS_DIRECT":
    default:
      return "PRO_ANNUAL_297";
  }
}

function toSubscriptionDTO(row: typeof subscriptions.$inferSelect) {
  return {
    id: row.id,
    plan: mapCycleToPlan(row.cycle),
    provider: (row.provider === "WOOVI" ? "WOOVI" : "ABACATEPAY") as
      | "ABACATEPAY"
      | "WOOVI",
    billingMethod: mapBillingMethod(row.billingMethod),
    autoRenew: row.autoRenew === 1,
    status: row.status,
    currentPeriodEnd: row.currentPeriodEnd ?? null,
  };
}

export function createBillingRoutes(
  requireAuth: MiddlewareHandler<AppBindings>
) {
  const routes = new Hono<AppBindings>();

  // -------------------------------------------------------------------------
  // GET /api/billing
  // -------------------------------------------------------------------------
  routes.get("/api/billing", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const userId = c.var.user.id;
    const nowMs = c.var.now ? c.var.now() : Date.now();

    const [pmRows, subRows, orderRows, accountRows] = await Promise.all([
      db
        .select({
          brand: paymentMethods.brand,
          last4: paymentMethods.last4,
        })
        .from(paymentMethods)
        .where(eq(paymentMethods.userId, userId))
        .orderBy(desc(paymentMethods.createdAt))
        .limit(1),
      db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.userId, userId))
        .orderBy(desc(subscriptions.createdAt)),
      db
        .select()
        .from(orders)
        .where(eq(orders.userId, userId))
        .orderBy(desc(orders.createdAt)),
      db
        .select({ providerId: account.providerId })
        .from(account)
        .where(
          and(eq(account.userId, userId), ne(account.providerId, "credential"))
        ),
    ]);

    const latestPm = pmRows[0];
    const savedCard = latestPm
      ? { brand: latestPm.brand ?? null, last4: latestPm.last4 ?? null }
      : null;

    // Prefere assinatura ativa mais recente; senão, a mais recente de qualquer status
    const selectedSub =
      subRows.find((s) => s.status === "ACTIVE") ?? subRows[0] ?? null;

    const linkedProviders = Array.from(
      new Set(accountRows.map((a) => a.providerId).filter(Boolean))
    ).sort();

    return c.json({
      entitlement: toEffectiveEntitlement(c.var.entitlement, nowMs),
      savedCard,
      subscription: selectedSub ? toSubscriptionDTO(selectedSub) : null,
      orders: orderRows.map((o) => ({
        id: o.id,
        product: mapOrderKindToProduct(o.orderKind),
        amountCents: o.amountCents,
        status: o.status,
        paidAt: o.paidAt ?? null,
        refundStatus: o.refundStatus === "NONE" ? null : o.refundStatus,
      })),
      linkedProviders,
    });
  });

  // -------------------------------------------------------------------------
  // POST /api/billing/auto-renew { enabled: false }
  // Só desliga renovação automática; nunca revoga período já pago.
  // -------------------------------------------------------------------------
  routes.post("/api/billing/auto-renew", requireAuth, async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
        400
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      (body as Record<string, unknown>).enabled !== false
    ) {
      return c.json(
        {
          code: "VALIDATION_ERROR",
          issues: ["enabled deve ser false (esta rota apenas desliga renovação automática)"],
        },
        400
      );
    }

    const db = createDb(c.env.DB);
    const userId = c.var.user.id;
    const nowMs = c.var.now ? c.var.now() : Date.now();

    const subRows = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId))
      .orderBy(desc(subscriptions.createdAt));

    const target =
      subRows.find((s) => s.status === "ACTIVE") ?? subRows[0] ?? null;

    if (!target) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    // Desliga auto_renew em todas as assinaturas do usuário sem alterar currentPeriodEnd nem entitlements
    await db
      .update(subscriptions)
      .set({
        autoRenew: 0,
        updatedAt: nowMs,
      })
      .where(eq(subscriptions.userId, userId));

    const updated = (
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, target.id))
        .limit(1)
    )[0]!;

    return c.json({
      subscription: toSubscriptionDTO(updated),
    });
  });

  return routes;
}
