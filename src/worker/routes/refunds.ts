import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  type Database,
  createDb,
  emailLogs,
  entitlements,
  orders,
  subscriptions,
  user,
} from "../db";
import type { Env } from "../env";
import {
  type AbacatePayClient,
  createAbacatePayClient,
} from "../lib/abacatepay";
import { timingSafeEqual } from "../lib/crypto";
import { recomputeEntitlementsForUser } from "../lib/entitlements";
import { renderRefundConfirmationEmail } from "../lib/email-templates";
import { type FetchLike, sendEmail } from "../lib/millionsend";
import type { AppBindings } from "../middleware/require-auth";

export const REFUND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface RefundRouteDeps {
  createAbacatePay?: (env: Env) => AbacatePayClient;
  fetchImpl?: FetchLike;
  now?: () => number;
}

type OrderRow = typeof orders.$inferSelect;

export interface RefundEffectResult {
  newTier: "FREE" | "LITE" | "PRO";
  liteLifetime: boolean;
  hasBumpKit: boolean;
  proExpiresAt: number | null;
  emailSent: boolean;
}

/**
 * Aplica os efeitos de reembolso no banco (compartilhado entre `POST /api/admin/refunds`
 * e webhooks de estorno):
 * - Marca `orders.refund_status = 'REFUNDED'` e `refunded_at`.
 * - Rebaixa `entitlements`:
 *   - Estorno do Front (`FRONT_LITE` / `FRONT_PLUS_BUMP`): zera `lite_lifetime`,
 *     `has_bump_kit` (se aplicável), `pro_expires_at`, define `tier = 'FREE'` e
 *     desliga `subscriptions.auto_renew = 0`.
 *   - Estorno apenas do OTO / Downsell (`OTO_PRO_*` / `DOWNSELL_PRO_*` / `SAAS_DIRECT`):
 *     zera `pro_expires_at`, preserva `lite_lifetime` (mantém `LITE` se `lite_lifetime = 1`,
 *     senão `FREE`) e `has_bump_kit`, e desliga `subscriptions.auto_renew = 0`.
 *   - Estorno `BUMP_ONLY`: zera `has_bump_kit`.
 * - Envia e-mail de confirmação via MillionSend com dedup em `email_logs`.
 */
export async function applyOrderRefundEffects(
  db: Database,
  env: Env,
  order: OrderRow,
  nowMs: number,
  fetchImpl: FetchLike = fetch
): Promise<RefundEffectResult> {
  await db
    .update(orders)
    .set({
      refundStatus: "REFUNDED",
      refundedAt: nowMs,
    })
    .where(eq(orders.id, order.id));

  let newTier: "FREE" | "LITE" | "PRO" = "FREE";
  let liteLifetime = false;
  let hasBumpKit = false;
  let proExpiresAt: number | null = null;

  if (order.userId) {
    const existing = (
      await db
        .select()
        .from(entitlements)
        .where(eq(entitlements.userId, order.userId))
        .limit(1)
    )[0];

    const isFrontOrder =
      order.orderKind === "FRONT_LITE" ||
      order.orderKind === "FRONT_PLUS_BUMP";
    const isOtoOrder =
      order.orderKind === "OTO_PRO_ANNUAL" ||
      order.orderKind === "DOWNSELL_PRO_SEMI" ||
      order.orderKind === "DOWNSELL_PRO_MONTHLY" ||
      order.orderKind === "SAAS_DIRECT" ||
      order.orderKind === "SAAS_ANNUAL" ||
      order.orderKind === "SAAS_ANNUAL_PLUS_BUMP" ||
      order.orderKind === "SAAS_MONTHLY" ||
      order.orderKind === "SAAS_MONTHLY_PLUS_BUMP";
    const isSaasWithBump =
      order.orderKind === "SAAS_ANNUAL_PLUS_BUMP" ||
      order.orderKind === "SAAS_MONTHLY_PLUS_BUMP";
    const isBumpOnly = order.orderKind === "BUMP_ONLY";

    // Recalcula a partir de todos os pedidos PAGOS e NÃO ESTORNADOS remanescentes
    const recomputed = await recomputeEntitlementsForUser(
      db,
      order.userId,
      nowMs
    );

    if (isFrontOrder) {
      // Estorno do Front remove lite_lifetime e has_bump_kit (se o bump veio
      // neste pedido e não há outro pedido de bump válido), mas NÃO revoga PRO
      // pago e não estornado.
      liteLifetime = recomputed.liteLifetime;
      hasBumpKit =
        order.orderKind === "FRONT_PLUS_BUMP"
          ? recomputed.hasBumpKit
          : recomputed.hasBumpKit || existing?.hasBumpKit === 1;
      proExpiresAt = recomputed.proExpiresAt;
    } else if (isOtoOrder) {
      liteLifetime = recomputed.liteLifetime || existing?.liteLifetime === 1;
      hasBumpKit = isSaasWithBump
        ? recomputed.hasBumpKit
        : recomputed.hasBumpKit || existing?.hasBumpKit === 1;
      proExpiresAt = recomputed.proExpiresAt;
    } else if (isBumpOnly) {
      liteLifetime = recomputed.liteLifetime || existing?.liteLifetime === 1;
      hasBumpKit = recomputed.hasBumpKit;
      proExpiresAt = recomputed.proExpiresAt;
    } else {
      liteLifetime = recomputed.liteLifetime;
      hasBumpKit = recomputed.hasBumpKit;
      proExpiresAt = recomputed.proExpiresAt;
    }

    const proStillActive = proExpiresAt !== null && proExpiresAt > nowMs;
    newTier = proStillActive ? "PRO" : liteLifetime ? "LITE" : "FREE";

    // Só cancela assinaturas se o usuário não tem mais PRO pago remanescente
    // (ou se o pedido estornado era PRO e não restou período ativo).
    if (isOtoOrder && !proStillActive) {
      await db
        .update(subscriptions)
        .set({
          autoRenew: 0,
          status: "CANCELLED",
          updatedAt: nowMs,
        })
        .where(eq(subscriptions.userId, order.userId));
    } else if (isOtoOrder && proStillActive && proExpiresAt !== null) {
      // Atualiza current_period_end da assinatura ativa para refletir o recálculo
      await db
        .update(subscriptions)
        .set({
          currentPeriodEnd: proExpiresAt,
          updatedAt: nowMs,
        })
        .where(
          and(
            eq(subscriptions.userId, order.userId),
            eq(subscriptions.status, "ACTIVE")
          )
        );
    }

    if (existing) {
      await db
        .update(entitlements)
        .set({
          tier: newTier,
          liteLifetime: liteLifetime ? 1 : 0,
          hasBumpKit: hasBumpKit ? 1 : 0,
          proExpiresAt,
          updatedAt: nowMs,
        })
        .where(eq(entitlements.userId, order.userId));
    }
  }

  // E-mail de confirmação de estorno (dedup em email_logs)
  let recipientEmail = order.customerEmail?.trim() || "";
  if (!recipientEmail && order.userId) {
    const u = (
      await db
        .select({ email: user.email })
        .from(user)
        .where(eq(user.id, order.userId))
        .limit(1)
    )[0];
    recipientEmail = u?.email ?? "";
  }

  let emailSent = false;
  if (recipientEmail) {
    const recipientKey = order.userId ?? order.id;
    const templateKey = `REFUND_${order.id}`;
    const alreadySent = (
      await db
        .select({ recipientKey: emailLogs.recipientKey })
        .from(emailLogs)
        .where(
          and(
            eq(emailLogs.recipientKey, recipientKey),
            eq(emailLogs.templateKey, templateKey)
          )
        )
        .limit(1)
    )[0];

    if (!alreadySent) {
      const rendered = renderRefundConfirmationEmail({
        orderId: order.id,
        amountCents: order.amountCents,
      });
      try {
        const res = await sendEmail(
          env,
          {
            to: recipientEmail,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
            idempotencyKey: `refund:${order.id}`,
          },
          fetchImpl
        );
        await db
          .insert(emailLogs)
          .values({
            recipientKey,
            templateKey,
            millionsendId: res.id,
            sentAt: nowMs,
          })
          .onConflictDoNothing();
        emailSent = true;
      } catch (err) {
        console.error(
          "[refunds] erro ao enviar e-mail de confirmação",
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  return {
    newTier,
    liteLifetime,
    hasBumpKit,
    proExpiresAt,
    emailSent,
  };
}

export function createRefundRoutes(deps: RefundRouteDeps = {}) {
  const routes = new Hono<AppBindings>();
  const makeAbacatePay =
    deps.createAbacatePay ??
    ((env: Env) => createAbacatePayClient(env, deps.fetchImpl));
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  routes.post("/api/admin/refunds", async (c) => {
    const adminSecret = c.env.ADMIN_API_SECRET?.trim() ?? "";
    const authHeader = c.req.header("authorization") ?? "";
    const bearerPrefix = "Bearer ";

    if (
      !adminSecret ||
      !authHeader.startsWith(bearerPrefix) ||
      !timingSafeEqual(authHeader.slice(bearerPrefix.length).trim(), adminSecret)
    ) {
      return c.json({ code: "UNAUTHORIZED" }, 401);
    }

    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json(
          { code: "VALIDATION_ERROR", issues: ["Corpo JSON inválido"] },
          400
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
        400
      );
    }

    const orderId =
      typeof body.orderId === "string" ? body.orderId.trim() : "";
    if (!orderId) {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["orderId é obrigatório"] },
        400
      );
    }

    const db = createDb(c.env.DB);
    const order = (
      await db.select().from(orders).where(eq(orders.id, orderId)).limit(1)
    )[0];

    if (!order) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    if (order.status !== "PAID") {
      return c.json({ code: "ORDER_NOT_PAID" }, 400);
    }

    if (order.refundStatus === "REFUNDED") {
      return c.json({
        ok: true,
        alreadyRefunded: true,
        orderId: order.id,
      });
    }

    const nowMs = now();
    const paidAt = order.paidAt ?? order.createdAt;
    if (nowMs - paidAt > REFUND_WINDOW_MS) {
      return c.json(
        {
          code: "REFUND_WINDOW_EXPIRED",
          maxDays: 7,
        },
        400
      );
    }

    if (order.providerChargeId) {
      const abacatePay = makeAbacatePay(c.env);
      await abacatePay.refundCharge(order.providerChargeId, order.amountCents);
    }

    const effect = await applyOrderRefundEffects(
      db,
      c.env,
      order,
      nowMs,
      fetchImpl
    );

    return c.json({
      ok: true,
      orderId: order.id,
      refundStatus: "REFUNDED",
      entitlement: {
        tier: effect.newTier,
        liteLifetime: effect.liteLifetime,
        hasBumpKit: effect.hasBumpKit,
        proExpiresAt: effect.proExpiresAt,
      },
      emailSent: effect.emailSent,
    });
  });

  return routes;
}
