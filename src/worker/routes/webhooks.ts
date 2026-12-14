import { and, eq, ne } from "drizzle-orm";
import { Hono } from "hono";
import { createDb, orders, webhookEvents } from "../db";
import { hmacSha256Base64, timingSafeEqual } from "../lib/crypto";
import type { FetchLike } from "../lib/millionsend";
import { provisionAfterPaidOrder } from "../lib/provisioning";
import { runInWaitUntil, sendMetaCapiEvent } from "../lib/tracking-capi";
import type { AppBindings } from "../middleware/require-auth";
import { applyOrderRefundEffects } from "./refunds";

export interface WebhookRouteDeps {
  fetchImpl?: FetchLike;
  now?: () => number;
}

/**
 * Extrai `providerChargeId` e `orderId` (externalId/metadata.orderId) do
 * payload do webhook da AbacatePay v2.
 *
 * Suposições de payload documentadas:
 * - Eventos chegam no formato `{ id, event, data: { id?, externalId?, metadata?: { orderId? }, transparent?: { id?, externalId?, metadata?: { orderId? } }, billing?: { id?, externalId?, metadata?: { orderId? } } } }`.
 * - Também aceita `eventId` / `type` como aliases defensivos de `id` / `event`.
 */
function extractAbacateOrderRefs(payload: Record<string, unknown>): {
  eventId: string;
  eventType: string;
  providerChargeId: string | null;
  orderId: string | null;
} {
  const eventId =
    typeof payload.id === "string"
      ? payload.id.trim()
      : typeof payload.eventId === "string"
        ? payload.eventId.trim()
        : "";
  const eventType =
    typeof payload.event === "string"
      ? payload.event.trim()
      : typeof payload.type === "string"
        ? payload.type.trim()
        : "";

  const data = (payload.data ?? {}) as Record<string, unknown>;
  const nested =
    (data.transparent as Record<string, unknown> | undefined) ??
    (data.billing as Record<string, unknown> | undefined) ??
    data;

  const metadata =
    (nested.metadata as Record<string, unknown> | undefined) ??
    (data.metadata as Record<string, unknown> | undefined) ??
    {};

  const providerChargeId =
    typeof nested.id === "string" && nested.id.trim()
      ? nested.id.trim()
      : typeof data.id === "string" && data.id.trim()
        ? data.id.trim()
        : null;

  const orderId =
    typeof nested.externalId === "string" && nested.externalId.trim()
      ? nested.externalId.trim()
      : typeof data.externalId === "string" && data.externalId.trim()
        ? data.externalId.trim()
        : typeof metadata.orderId === "string" && metadata.orderId.trim()
          ? metadata.orderId.trim()
          : null;

  return { eventId, eventType, providerChargeId, orderId };
}

export function createWebhookRoutes(deps: WebhookRouteDeps = {}) {
  const routes = new Hono<AppBindings>();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  routes.post("/api/webhooks/abacatepay", async (c) => {
    // IMPORTANTE (Doc 02 §3.3): ler SEMPRE rawBody antes de qualquer JSON.parse!
    const rawBody = await c.req.text();

    const expectedSecret = c.env.ABACATE_WEBHOOK_SECRET?.trim() ?? "";
    const expectedPublicKey = c.env.ABACATE_WEBHOOK_PUBLIC_KEY?.trim() ?? "";

    const providedSecret =
      c.req.query("webhookSecret")?.trim() ||
      c.req.header("x-webhook-secret")?.trim() ||
      "";
    const providedSignature = c.req.header("x-webhook-signature")?.trim() ?? "";

    if (
      !expectedSecret ||
      !expectedPublicKey ||
      !providedSecret ||
      !providedSignature ||
      !timingSafeEqual(providedSecret, expectedSecret)
    ) {
      return c.json({ code: "INVALID_WEBHOOK_SIGNATURE" }, 401);
    }

    const computedSignature = await hmacSha256Base64(
      rawBody,
      expectedPublicKey,
    );
    if (!timingSafeEqual(providedSignature, computedSignature)) {
      return c.json({ code: "INVALID_WEBHOOK_SIGNATURE" }, 401);
    }

    let payload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json({ code: "INVALID_PAYLOAD" }, 400);
      }
      payload = parsed as Record<string, unknown>;
    } catch {
      return c.json({ code: "INVALID_PAYLOAD" }, 400);
    }

    const { eventId, eventType, providerChargeId, orderId } =
      extractAbacateOrderRefs(payload);
    if (!eventId || !eventType) {
      return c.json({ code: "INVALID_PAYLOAD" }, 400);
    }

    const db = createDb(c.env.DB);
    const nowMs = now();

    // Idempotência via PK (provider, event_id) em webhook_events
    try {
      await db.insert(webhookEvents).values({
        provider: "ABACATEPAY",
        eventId,
        eventType,
        payloadJson: rawBody,
        processedAt: nowMs,
      });
    } catch {
      return c.json({ ok: true, duplicate: true }, 200);
    }

    try {
      return await processAbacateEvent();
    } catch (error) {
      // Libera o registro de idempotência para que a retentativa do provedor
      // reprocesse o evento (senão ele seria descartado como duplicata).
      await db
        .delete(webhookEvents)
        .where(
          and(
            eq(webhookEvents.provider, "ABACATEPAY"),
            eq(webhookEvents.eventId, eventId),
          ),
        );
      console.error(
        "[webhooks:abacatepay] falha ao processar evento",
        JSON.stringify({
          eventId,
          eventType,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ code: "PROCESSING_FAILED" }, 500);
    }

    async function processAbacateEvent() {
      // Localiza o pedido correspondente
      let order =
        orderId !== null
          ? (
              await db
                .select()
                .from(orders)
                .where(eq(orders.id, orderId))
                .limit(1)
            )[0]
          : undefined;

      if (!order && providerChargeId) {
        order = (
          await db
            .select()
            .from(orders)
            .where(eq(orders.providerChargeId, providerChargeId))
            .limit(1)
        )[0];
      }

      if (!order) {
        return c.json({
          ok: true,
          processed: false,
          reason: "order_not_found",
          eventId,
          eventType,
        });
      }

      if (
        eventType === "transparent.completed" ||
        eventType === "checkout.completed"
      ) {
        // Transição atômica PENDING/FAILED -> PAID: só quem efetivamente marca o
        // pedido como pago dispara CAPI (cartão já pago no checkout síncrono não
        // reenviará Purchase).
        const transitioned =
          order.status === "PAID"
            ? []
            : await db
                .update(orders)
                .set({
                  status: "PAID",
                  paidAt: nowMs,
                  ...(providerChargeId && !order.providerChargeId
                    ? { providerChargeId }
                    : {}),
                })
                .where(and(eq(orders.id, order.id), ne(orders.status, "PAID")))
                .returning({ id: orders.id });

        const provisioned = await provisionAfterPaidOrder(db, c.env, order.id, {
          now,
        });

        if (transitioned.length > 0)
          runInWaitUntil(
            c,
            sendMetaCapiEvent(
              c.env,
              {
                eventName: "Purchase",
                eventId: order.trackingEventId,
                eventSourceUrl: order.eventSourceUrl,
                userData: {
                  email: order.customerEmail ?? provisioned.email,
                  phone: order.customerPhone,
                  name: order.customerName,
                  clientIpAddress: order.clientIpAddress,
                  clientUserAgent: order.clientUserAgent,
                  fbp: order.fbp,
                  fbc: order.fbc,
                },
                customData: {
                  currency: "BRL",
                  value: order.amountCents / 100,
                  contentIds: [order.orderKind.toLowerCase()],
                },
              },
              fetchImpl,
            ),
          );

        return c.json({
          ok: true,
          processed: true,
          eventId,
          eventType,
          orderId: order.id,
        });
      }

      if (
        eventType === "transparent.refunded" ||
        eventType === "checkout.refunded"
      ) {
        if (order.refundStatus !== "REFUNDED") {
          await applyOrderRefundEffects(db, c.env, order, nowMs, fetchImpl);
        }
        return c.json({
          ok: true,
          processed: true,
          eventId,
          eventType,
          orderId: order.id,
        });
      }

      return c.json({
        ok: true,
        processed: false,
        reason: "unhandled_event_type",
        eventId,
        eventType,
      });
    }
  });

  return routes;
}
