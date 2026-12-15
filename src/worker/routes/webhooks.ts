import { and, eq, ne, or } from "drizzle-orm";
import { Hono } from "hono";
import { createDb, emailLogs, orders, subscriptions, webhookEvents } from "../db";
import { hmacSha256Base64, timingSafeEqual } from "../lib/crypto";
import { renderPixAutoChargeFailedEmail } from "../lib/email-templates";
import { type FetchLike, sendEmail } from "../lib/millionsend";
import { provisionAfterPaidOrder } from "../lib/provisioning";
import { runInWaitUntil, sendMetaCapiEvent } from "../lib/tracking-capi";
import {
  resolveGooglePurchaseEventName,
  sendGoogleConversionOnce,
} from "../lib/tracking-google";
import { getWooviPublicKeys, verifyWooviSignature } from "../lib/woovi";
import type { AppBindings } from "../middleware/require-auth";
import { PIX_AUTO_PLANS, type PixAutoPlanKey } from "./checkout";
import { applyOrderRefundEffects } from "./refunds";

export interface WebhookRouteDeps {
  fetchImpl?: FetchLike;
  now?: () => number;
}

function pickNonNegativeInteger(...values: unknown[]): number | null {
  for (const val of values) {
    if (typeof val === "number" && Number.isInteger(val) && val >= 0) {
      return val;
    }
  }
  return null;
}

/**
 * Extrai `providerChargeId`, `orderId` (externalId/metadata.orderId) e, quando
 * presente, o valor bruto cobrado em centavos (`grossAmountCents`) do payload do
 * webhook da AbacatePay v2.
 *
 * Payload documentado (docs.abacatepay.com/pages/webhooks/events/transparent e
 * .../events/checkout): `{ id, event, apiVersion: 2, devMode, data: { transparent | checkout: { id, externalId, amount, paidAmount, customerFee, platformFee, metadata, ... }, customer, payerInformation } }`.
 * - Valores são inteiros em **centavos** (mesma unidade de `orders.amount_cents`).
 * - `amount` é o valor **bruto** pago pelo cliente; inclui `customerFee` quando há
 *   repasse de taxa (`passFeesToCustomer`), por isso `amount - customerFee` também
 *   é aceito como valor do pedido.
 * - `platformFee` é a taxa da AbacatePay (não altera o valor cobrado) e
 *   `paidAmount` não tem semântica documentada (é `null` em `transparent.*`):
 *   ambos são **ignorados** para não marcar compras legítimas como divergentes.
 * - Também aceita `data.billing` / campos no próprio `data` e `eventId` / `type`
 *   como aliases defensivos.
 * - Se `amount` não vier no payload, `grossAmountCents` é `null` e o
 *   processamento mantém o comportamento padrão (aceita sem bloquear).
 */
function extractAbacateOrderRefs(payload: Record<string, unknown>): {
  eventId: string;
  eventType: string;
  providerChargeId: string | null;
  orderId: string | null;
  grossAmountCents: number | null;
  customerFeeCents: number;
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
    (data.checkout as Record<string, unknown> | undefined) ??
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

  const grossAmountCents = pickNonNegativeInteger(nested.amount, data.amount);
  const customerFeeCents =
    pickNonNegativeInteger(nested.customerFee, data.customerFee) ?? 0;

  return {
    eventId,
    eventType,
    providerChargeId,
    orderId,
    grossAmountCents,
    customerFeeCents,
  };
}

function resolveWooviPlanMeta(sub: {
  planKey: string | null;
  cycle: string;
}): { orderKind: string; funnel: string; contentId: string } {
  if (sub.planKey && sub.planKey in PIX_AUTO_PLANS) {
    const cfg = PIX_AUTO_PLANS[sub.planKey as PixAutoPlanKey];
    return {
      orderKind: cfg.orderKind,
      funnel: cfg.funnel,
      contentId: cfg.contentId,
    };
  }
  if (sub.cycle === "MONTHLY") {
    return {
      orderKind: "DOWNSELL_PRO_MONTHLY",
      funnel: "FUNNEL_A",
      contentId: "pro_monthly",
    };
  }
  if (sub.cycle === "SEMIANNUALLY") {
    return {
      orderKind: "DOWNSELL_PRO_SEMI",
      funnel: "FUNNEL_A",
      contentId: "pro_semi",
    };
  }
  return {
    orderKind: "OTO_PRO_ANNUAL",
    funnel: "FUNNEL_A",
    contentId: "pro_annual",
  };
}

function resolveWooviPlanLabel(sub: {
  planKey: string | null;
  cycle: string;
}): string {
  if (sub.planKey && sub.planKey in PIX_AUTO_PLANS) {
    return PIX_AUTO_PLANS[sub.planKey as PixAutoPlanKey].description;
  }
  if (sub.cycle === "MONTHLY") return "ImóvelBlindado 2027 — SaaS Pro Mensal";
  if (sub.cycle === "SEMIANNUALLY") return "ImóvelBlindado 2027 — SaaS Pro Semestral";
  return "ImóvelBlindado 2027 — SaaS Pro Anual";
}

function pickNonEmptyString(...values: unknown[]): string | null {
  for (const val of values) {
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function extractWooviWebhookRefs(payload: Record<string, unknown>): {
  eventId: string;
  eventType: string;
  subscriptionCorrelationId: string | null;
  providerSubId: string | null;
  chargeId: string | null;
} {
  const eventType = (
    pickNonEmptyString(payload.event, payload.type) ?? ""
  ).toUpperCase();

  const subscriptionObj =
    payload.subscription &&
    typeof payload.subscription === "object" &&
    !Array.isArray(payload.subscription)
      ? (payload.subscription as Record<string, unknown>)
      : {};
  const chargeObj =
    payload.charge &&
    typeof payload.charge === "object" &&
    !Array.isArray(payload.charge)
      ? (payload.charge as Record<string, unknown>)
      : {};
  const pixObj =
    payload.pix &&
    typeof payload.pix === "object" &&
    !Array.isArray(payload.pix)
      ? (payload.pix as Record<string, unknown>)
      : {};

  const subscriptionCorrelationId = pickNonEmptyString(
    subscriptionObj.correlationID,
    payload.subscriptionCorrelationID,
    chargeObj.subscriptionCorrelationID,
    payload.correlationID,
  );
  const providerSubId = pickNonEmptyString(
    subscriptionObj.globalID,
    subscriptionObj.id,
    chargeObj.subscriptionID,
    chargeObj.subscriptionId,
    payload.subscriptionId,
  );
  const chargeId = pickNonEmptyString(
    chargeObj.transactionID,
    chargeObj.globalID,
    chargeObj.identifier,
    chargeObj.correlationID,
    pixObj.transactionID,
    pixObj.endToEndId,
    payload.transactionID,
  );

  const explicitEventId = pickNonEmptyString(payload.eventId, payload.id);
  const eventId =
    explicitEventId ||
    (eventType && (chargeId || providerSubId || subscriptionCorrelationId)
      ? `${eventType}:${chargeId ?? providerSubId ?? subscriptionCorrelationId}`
      : "");

  return {
    eventId,
    eventType,
    subscriptionCorrelationId,
    providerSubId,
    chargeId,
  };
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

    const {
      eventId,
      eventType,
      providerChargeId,
      orderId,
      grossAmountCents,
      customerFeeCents,
    } = extractAbacateOrderRefs(payload);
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
        // Confere o valor bruto cobrado (`amount`, em centavos) antes de liberar o
        // pedido. Aceita `amount` igual ao pedido ou `amount - customerFee` (repasse
        // de taxa). Sem `amount` no payload, mantém o comportamento padrão. Pedido já
        // PAID (cartão síncrono) não é reavaliado: o evento só reconfirma o pagamento.
        if (
          order.status !== "PAID" &&
          grossAmountCents !== null &&
          grossAmountCents !== order.amountCents &&
          grossAmountCents - customerFeeCents !== order.amountCents
        ) {
          console.warn(
            "[webhooks:abacatepay] divergência de valor pago",
            JSON.stringify({
              eventId,
              eventType,
              orderId: order.id,
              expectedAmountCents: order.amountCents,
              receivedAmountCents: grossAmountCents,
              customerFeeCents,
            }),
          );
          return c.json({
            ok: true,
            processed: false,
            reason: "amount_mismatch",
            eventId,
            eventType,
            orderId: order.id,
          });
        }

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

        if (transitioned.length > 0) {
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

          if (order.gclid) {
            runInWaitUntil(
              c,
              sendGoogleConversionOnce(
                db,
                c.env,
                {
                  eventName: resolveGooglePurchaseEventName(order.orderKind),
                  claimKey: `order:${order.id}`,
                  gclid: order.gclid,
                  conversionTimeMs: nowMs,
                  conversionValue: order.amountCents / 100,
                  orderId: order.id,
                  userData: {
                    email: order.customerEmail ?? provisioned.email,
                    phone: order.customerPhone,
                  },
                },
                fetchImpl,
                nowMs,
              ),
            );
          }
        }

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

  // -------------------------------------------------------------------------
  // POST /api/webhooks/woovi (IB-024 — RSA-SHA256 + PAYMENT_ON_APPROVAL)
  // -------------------------------------------------------------------------
  routes.post("/api/webhooks/woovi", async (c) => {
    // IMPORTANTE (Doc 02 §3.3): ler SEMPRE rawBody antes de qualquer JSON.parse!
    const rawBody = await c.req.text();
    const signature = c.req.header("x-webhook-signature")?.trim() ?? "";

    if (!signature) {
      return c.json({ code: "INVALID_WEBHOOK_SIGNATURE" }, 401);
    }

    const db = createDb(c.env.DB);
    let publicKeys: string[];
    try {
      publicKeys = await getWooviPublicKeys(c.env, db, { fetchImpl, now });
    } catch (error) {
      console.error(
        "[webhooks:woovi] falha ao obter chaves públicas RSA",
        error instanceof Error ? error.message : String(error),
      );
      return c.json({ code: "WEBHOOK_KEYS_UNAVAILABLE" }, 503);
    }

    const signatureValid = await verifyWooviSignature(
      rawBody,
      signature,
      publicKeys,
    );
    if (!signatureValid) {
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

    // Ping de cadastro da Woovi ({ evento: "teste_webhook" }): assinatura já
    // validada acima; responde 200 sem efeitos para o painel aceitar a URL.
    if (payload.evento === "teste_webhook") {
      return c.json({ ok: true, test: true }, 200);
    }

    const {
      eventId,
      eventType,
      subscriptionCorrelationId,
      providerSubId,
      chargeId,
    } = extractWooviWebhookRefs(payload);

    if (!eventId || !eventType) {
      return c.json({ code: "INVALID_PAYLOAD" }, 400);
    }

    const nowMs = now();

    // Idempotência via PK (provider='WOOVI', event_id) em webhook_events
    try {
      await db.insert(webhookEvents).values({
        provider: "WOOVI",
        eventId,
        eventType,
        payloadJson: rawBody,
        processedAt: nowMs,
      });
    } catch (insertError) {
      // Só é duplicata se o evento já estiver registrado; erro de banco => 500
      // (a Woovi reenvia) em vez de "engolir" o evento como duplicado.
      const already = (
        await db
          .select({ eventId: webhookEvents.eventId })
          .from(webhookEvents)
          .where(
            and(
              eq(webhookEvents.provider, "WOOVI"),
              eq(webhookEvents.eventId, eventId),
            ),
          )
          .limit(1)
      )[0];
      if (already) {
        return c.json({ ok: true, duplicate: true }, 200);
      }
      console.error(
        "[webhooks:woovi] falha ao registrar evento (dedup)",
        insertError instanceof Error ? insertError.message : String(insertError),
      );
      return c.json({ code: "PROCESSING_FAILED" }, 500);
    }

    try {
      return await processWooviEvent();
    } catch (error) {
      await db
        .delete(webhookEvents)
        .where(
          and(
            eq(webhookEvents.provider, "WOOVI"),
            eq(webhookEvents.eventId, eventId),
          ),
        );
      console.error(
        "[webhooks:woovi] falha ao processar evento",
        JSON.stringify({
          eventId,
          eventType,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json({ code: "PROCESSING_FAILED" }, 500);
    }

    async function processWooviEvent() {
      const conditions = [];
      if (subscriptionCorrelationId) {
        conditions.push(eq(subscriptions.id, subscriptionCorrelationId));
        conditions.push(eq(subscriptions.providerSubId, subscriptionCorrelationId));
      }
      if (providerSubId) {
        conditions.push(eq(subscriptions.providerSubId, providerSubId));
      }

      if (conditions.length === 0) {
        return c.json({
          ok: true,
          processed: false,
          reason: "subscription_reference_missing",
          eventId,
          eventType,
        });
      }

      const sub = (
        await db
          .select()
          .from(subscriptions)
          .where(conditions.length === 1 ? conditions[0]! : or(...conditions))
          .limit(1)
      )[0];

      if (!sub) {
        return c.json({
          ok: true,
          processed: false,
          reason: "subscription_not_found",
          eventId,
          eventType,
        });
      }

      // 1) Cobrança efetivamente paga (estende pro_expires_at via pedido PAID)
      if (
        eventType === "PIX_AUTOMATIC_COBR_COMPLETED" ||
        eventType === "OPENPIX:CHARGE_COMPLETED"
      ) {
        const effectiveChargeId = chargeId ?? eventId;
        const providerChargeId = `woovi:${effectiveChargeId}`;
        const orderIdempotencyKey = `woovi_charge:${effectiveChargeId}`;

        const existingOrder = (
          await db
            .select()
            .from(orders)
            .where(eq(orders.providerChargeId, providerChargeId))
            .limit(1)
        )[0];

        let orderId: string;
        let trackingEventId: string;
        let orderCreated = false;
        const planMeta = resolveWooviPlanMeta(sub);

        if (existingOrder) {
          orderId = existingOrder.id;
          trackingEventId = existingOrder.trackingEventId;
        } else {
          orderId = crypto.randomUUID();
          const isFirstCharge = sub.currentPeriodEnd === 0;
          trackingEventId =
            isFirstCharge && sub.trackingEventId
              ? sub.trackingEventId
              : crypto.randomUUID();

          await db.insert(orders).values({
            id: orderId,
            userId: sub.userId,
            quizSessionId: null,
            funnel: planMeta.funnel,
            orderKind: planMeta.orderKind,
            provider: "WOOVI",
            providerChargeId,
            paymentMethod: "PIX_AUTO",
            installments: 1,
            amountCents: sub.amountCents,
            status: "PAID",
            refundStatus: "NONE",
            refundedAt: null,
            trackingEventId,
            idempotencyKey: orderIdempotencyKey,
            customerName: sub.customerName,
            customerEmail: sub.customerEmail,
            customerPhone: sub.customerPhone,
            utmSource: sub.utmSource,
            utmMedium: sub.utmMedium,
            utmCampaign: sub.utmCampaign,
            utmContent: sub.utmContent,
            utmTerm: sub.utmTerm,
            fbp: sub.fbp,
            fbc: sub.fbc,
            gclid: sub.gclid,
            clientIpAddress: sub.clientIpAddress,
            clientUserAgent: sub.clientUserAgent,
            eventSourceUrl: sub.eventSourceUrl,
            createdAt: nowMs,
            paidAt: nowMs,
          });
          orderCreated = true;
        }

        const provisioned = await provisionAfterPaidOrder(db, c.env, orderId, {
          now,
        });

        await db
          .update(subscriptions)
          .set({
            userId: provisioned.userId,
            currentPeriodEnd: provisioned.proExpiresAt ?? sub.currentPeriodEnd,
            renewalAttempts: 0,
            nextRetryAt: null,
            // Se estava PAST_DUE e auto_renew ativo, restaura ACTIVE.
            // Não liga auto_renew aqui — isso pertence exclusivamente a PIX_AUTOMATIC_APPROVED.
            ...(sub.status === "PAST_DUE" && sub.autoRenew === 1
              ? { status: "ACTIVE" }
              : {}),
            updatedAt: nowMs,
          })
          .where(eq(subscriptions.id, sub.id));

        if (orderCreated) {
          runInWaitUntil(
            c,
            sendMetaCapiEvent(
              c.env,
              {
                eventName: "Purchase",
                eventId: trackingEventId,
                eventSourceUrl: sub.eventSourceUrl,
                userData: {
                  email: sub.customerEmail ?? provisioned.email,
                  phone: sub.customerPhone,
                  name: sub.customerName,
                  clientIpAddress: sub.clientIpAddress,
                  clientUserAgent: sub.clientUserAgent,
                  fbp: sub.fbp,
                  fbc: sub.fbc,
                },
                customData: {
                  currency: "BRL",
                  value: sub.amountCents / 100,
                  contentIds: [planMeta.contentId],
                },
              },
              fetchImpl,
            ),
          );

          if (sub.gclid) {
            runInWaitUntil(
              c,
              sendGoogleConversionOnce(
                db,
                c.env,
                {
                  eventName: "Purchase_Pro",
                  claimKey: `order:${orderId}`,
                  gclid: sub.gclid,
                  conversionTimeMs: nowMs,
                  conversionValue: sub.amountCents / 100,
                  orderId,
                  userData: {
                    email: sub.customerEmail ?? provisioned.email,
                    phone: sub.customerPhone,
                  },
                },
                fetchImpl,
                nowMs,
              ),
            );
          }
        }

        return c.json({
          ok: true,
          processed: true,
          eventId,
          eventType,
          subscriptionId: sub.id,
          orderId,
          proExpiresAt: provisioned.proExpiresAt,
        });
      }

      // 2) Mandato de Pix Automático aprovado -> ativa renovação automática
      if (
        eventType === "PIX_AUTOMATIC_APPROVED" ||
        eventType === "OPENPIX:SUBSCRIPTION_AUTHORIZED"
      ) {
        await db
          .update(subscriptions)
          .set({
            autoRenew: 1,
            status: "ACTIVE",
            updatedAt: nowMs,
          })
          .where(eq(subscriptions.id, sub.id));

        return c.json({
          ok: true,
          processed: true,
          eventId,
          eventType,
          subscriptionId: sub.id,
        });
      }

      // 3) Mandato rejeitado ou cancelado -> desliga auto_renew SEM revogar período já pago
      if (
        eventType === "PIX_AUTOMATIC_REJECTED" ||
        eventType === "PIX_AUTOMATIC_CANCELLED" ||
        eventType === "OPENPIX:SUBSCRIPTION_CANCELLED"
      ) {
        const nextStatus =
          eventType === "PIX_AUTOMATIC_REJECTED" ? "REJECTED" : "CANCELLED";
        await db
          .update(subscriptions)
          .set({
            autoRenew: 0,
            status: nextStatus,
            nextRetryAt: null,
            updatedAt: nowMs,
          })
          .where(eq(subscriptions.id, sub.id));

        return c.json({
          ok: true,
          processed: true,
          eventId,
          eventType,
          subscriptionId: sub.id,
        });
      }

      // 4) Falha na cobrança recorrente -> PAST_DUE sem revogar período já pago
      if (eventType === "PIX_AUTOMATIC_COBR_REJECTED") {
        // Mandato já encerrado/recusado: não "ressuscita" a assinatura como PAST_DUE.
        if (
          sub.status === "CANCELLED" ||
          sub.status === "REJECTED" ||
          sub.status === "EXPIRED"
        ) {
          return c.json({
            ok: true,
            processed: false,
            reason: "subscription_not_active",
            eventId,
            eventType,
            subscriptionId: sub.id,
          });
        }

        await db
          .update(subscriptions)
          .set({
            status: "PAST_DUE",
            updatedAt: nowMs,
          })
          .where(eq(subscriptions.id, sub.id));

        // Doc 02 §3.3: grace period de 5 dias + e-mail de regularização (dedup por cobrança)
        const recipient = sub.customerEmail?.trim();
        if (recipient) {
          const templateKey = `PIX_AUTO_COBR_REJECTED:${sub.id}:${chargeId ?? eventId}`;
          let claimedEmail = false;
          try {
            await db.insert(emailLogs).values({
              recipientKey: sub.userId ?? recipient,
              templateKey,
              millionsendId: null,
              sentAt: nowMs,
            });
            claimedEmail = true;
          } catch {
            claimedEmail = false;
          }
          if (claimedEmail) {
            const baseUrl = (
              c.env.BETTER_AUTH_URL?.trim() || "http://localhost:8787"
            ).replace(/\/$/, "");
            const rendered = renderPixAutoChargeFailedEmail({
              recipientName: sub.customerName,
              planLabel: resolveWooviPlanLabel(sub),
              amountCents: sub.amountCents,
              gracePeriodDays: 5,
              billingUrl: `${baseUrl}/app/conta`,
            });
            runInWaitUntil(
              c,
              sendEmail(
                c.env,
                {
                  to: recipient,
                  subject: rendered.subject,
                  html: rendered.html,
                  text: rendered.text,
                  idempotencyKey: templateKey,
                },
                fetchImpl,
              ).catch((error) => {
                console.error(
                  "[webhooks:woovi] falha ao enviar e-mail de regularização",
                  error instanceof Error ? error.message : String(error),
                );
              }),
            );
          }
        }

        return c.json({
          ok: true,
          processed: true,
          eventId,
          eventType,
          subscriptionId: sub.id,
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
