import { and, desc, eq, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { Hono } from "hono";
import {
  createDb,
  emailLogs,
  orders,
  paymentMethods,
  subscriptions,
  user,
} from "../db";
import type { Env } from "../env";
import {
  type AbacatePayClient,
  createAbacatePayClient,
} from "../lib/abacatepay";
import { decryptCardToken, resolveEncryptionKey } from "../lib/crypto";
import {
  buildRenewalCancelUrl,
  escapeHtml,
  renderRenewalFailedEmail,
  renderRenewalNotice7dEmail,
  verifyRenewalCancelToken,
} from "../lib/email-templates";
import { type FetchLike, sendEmail } from "../lib/millionsend";
import { provisionAfterPaidOrder } from "../lib/provisioning";
import { createWooviClient, type WooviClient } from "../lib/woovi";
import type { AppBindings } from "../middleware/require-auth";
import { PIX_AUTO_PLANS, type PixAutoPlanKey } from "./checkout";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Aviso prévio obrigatório enviado 7 dias antes de `current_period_end`. */
export const RENEWAL_NOTICE_WINDOW_MS = 7 * DAY_MS;

/**
 * Período de carência (*grace period*) de 5 dias após o vencimento:
 * - Tentativa 1 (D+0): falha -> `PAST_DUE`, `next_retry_at = +1d` (D+1)
 * - Tentativa 2 (D+1): falha -> `next_retry_at = +2d` (D+3)
 * - Tentativa 3 (D+3): falha -> `next_retry_at = +2d` (D+5)
 * - Tentativa 4 (D+5): falha -> esgotou retentativas -> `auto_renew = 0`, `EXPIRED` + e-mail de falha.
 */
export const RENEWAL_GRACE_PERIOD_DAYS = 5;
export const RENEWAL_MAX_RETRY_ATTEMPTS = 3; // D+1, D+3, D+5 após D+0 (4 cobranças totais)

/** Claim PENDING mais antigo que isto é considerado travado (execução abortada). */
export const RENEWAL_CLAIM_STALE_MS = 6 * 60 * 60 * 1000;

export interface RenewalsCronOptions {
  fetchImpl?: FetchLike;
  createAbacatePay?: (env: Env) => AbacatePayClient;
}

export interface RenewalsCronResult {
  noticesSent: number;
  renewed: number;
  retried: number;
  exhausted: number;
  skippedNoNotice: number;
  skippedClaimed: number;
  failed: number;
}

function formatDatePtBr(epochMs: number): string {
  const date = new Date(epochMs);
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = date.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function resolvePlanDisplayAndKind(sub: {
  planKey: string | null;
  cycle: string;
}): { label: string; orderKind: string; funnel: string } {
  if (sub.planKey && sub.planKey in PIX_AUTO_PLANS) {
    const cfg = PIX_AUTO_PLANS[sub.planKey as PixAutoPlanKey];
    return {
      label: cfg.description,
      orderKind: cfg.orderKind,
      funnel: cfg.funnel,
    };
  }
  if (sub.cycle === "SEMIANNUALLY") {
    return {
      label: "ImóvelBlindado 2027 — SaaS Pro Semestral",
      orderKind: "DOWNSELL_PRO_SEMI",
      funnel: "FUNNEL_A",
    };
  }
  if (sub.cycle === "MONTHLY") {
    return {
      label: "ImóvelBlindado 2027 — SaaS Pro Mensal",
      orderKind: "DOWNSELL_PRO_MONTHLY",
      funnel: "FUNNEL_A",
    };
  }
  return {
    label: "ImóvelBlindado 2027 — SaaS Pro Anual",
    orderKind: "OTO_PRO_ANNUAL",
    funnel: "FUNNEL_A",
  };
}

/**
 * Cron diário (`0 14 * * *`) de renovação de assinaturas `CARD_TOKEN_CRON` (IB-025):
 * 1. 7 dias antes de `current_period_end`, envia aviso prévio via MillionSend com
 *    link assinado HMAC de cancelamento em 1 clique e grava `renewal_notice_sent_at`.
 * 2. No vencimento (e retentativas D+1/D+3/D+5), cobra `cardToken` salvo via AbacatePay
 *    SOMENTE se `auto_renew = 1`, `billing_method = 'CARD_TOKEN_CRON'` E
 *    `renewal_notice_sent_at` não nulo (enviado em execução anterior).
 */
export async function runRenewalsCron(
  env: Env,
  nowMs: number = Date.now(),
  options: RenewalsCronOptions = {},
): Promise<RenewalsCronResult> {
  const db = createDb(env.DB);
  const fetchImpl = options.fetchImpl ?? fetch;
  const makeAbacatePay =
    options.createAbacatePay ??
    ((e: Env) => createAbacatePayClient(e, fetchImpl));
  const baseUrl = (env.BETTER_AUTH_URL?.trim() || "http://localhost:8787").replace(
    /\/$/,
    "",
  );
  const billingUrl = `${baseUrl}/app/conta`;

  const result: RenewalsCronResult = {
    noticesSent: 0,
    renewed: 0,
    retried: 0,
    exhausted: 0,
    skippedNoNotice: 0,
    skippedClaimed: 0,
    failed: 0,
  };

  const notifiedInThisRun = new Set<string>();

  // -------------------------------------------------------------------------
  // Fase 1: Envio de aviso prévio (7 dias antes de current_period_end)
  // -------------------------------------------------------------------------
  const noticeCandidates = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.autoRenew, 1),
        eq(subscriptions.billingMethod, "CARD_TOKEN_CRON"),
        eq(subscriptions.status, "ACTIVE"),
        isNull(subscriptions.renewalNoticeSentAt),
        isNotNull(subscriptions.userId),
        lte(subscriptions.currentPeriodEnd, nowMs + RENEWAL_NOTICE_WINDOW_MS),
      ),
    );

  for (const sub of noticeCandidates) {
    if (!sub.userId || sub.currentPeriodEnd <= 0) continue;

    const owner = (
      await db
        .select({ id: user.id, name: user.name, email: user.email })
        .from(user)
        .where(eq(user.id, sub.userId))
        .limit(1)
    )[0];
    if (!owner?.email) continue;

    const planMeta = resolvePlanDisplayAndKind(sub);
    try {
      const cancelUrl = await buildRenewalCancelUrl(env, sub.id);
      const rendered = renderRenewalNotice7dEmail({
        recipientName: owner.name,
        planLabel: planMeta.label,
        amountCents: sub.amountCents,
        renewalDateLabel: formatDatePtBr(sub.currentPeriodEnd),
        cancelUrl,
        billingUrl,
      });

      await sendEmail(
        env,
        {
          to: owner.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          idempotencyKey: `renewal-notice:${sub.id}:${sub.currentPeriodEnd}`,
        },
        fetchImpl,
      );

      await db
        .update(subscriptions)
        .set({
          renewalNoticeSentAt: nowMs,
          updatedAt: nowMs,
        })
        .where(eq(subscriptions.id, sub.id));

      notifiedInThisRun.add(sub.id);
      result.noticesSent += 1;
    } catch (error) {
      result.failed += 1;
      console.error(
        "[cron-renewals] falha ao enviar aviso prévio 7d",
        JSON.stringify({
          subscriptionId: sub.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  // -------------------------------------------------------------------------
  // Fase 2: Cobrança no vencimento e retentativas D+1 / D+3 / D+5
  // REGRA DE ACEITE: NUNCA cobra sem `renewal_notice_sent_at` preenchido antes.
  // -------------------------------------------------------------------------
  const chargeCandidates = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.autoRenew, 1),
        eq(subscriptions.billingMethod, "CARD_TOKEN_CRON"),
        inArray(subscriptions.status, ["ACTIVE", "PAST_DUE"]),
        isNotNull(subscriptions.userId),
      ),
    );

  const abacatePay = makeAbacatePay(env);

  for (const sub of chargeCandidates) {
    if (!sub.userId || sub.currentPeriodEnd <= 0) continue;

    const isDue =
      sub.renewalAttempts === 0
        ? sub.currentPeriodEnd <= nowMs
        : sub.nextRetryAt !== null && sub.nextRetryAt <= nowMs;

    if (!isDue) continue;

    // Garantia explícita: nunca cobra sem aviso prévio já enviado em momento anterior
    if (
      sub.renewalNoticeSentAt === null ||
      sub.renewalNoticeSentAt >= nowMs ||
      notifiedInThisRun.has(sub.id)
    ) {
      result.skippedNoNotice += 1;
      continue;
    }

    const periodIdempotencyKey = `renewal:${sub.id}:${sub.currentPeriodEnd}`;

    // Idempotência por período: se já existe pedido PAID para este ciclo, apenas sincroniza
    const existingPaidOrder = (
      await db
        .select()
        .from(orders)
        .where(eq(orders.idempotencyKey, periodIdempotencyKey))
        .limit(1)
    )[0];

    if (existingPaidOrder && existingPaidOrder.status === "PAID") {
      const provisioned = await provisionAfterPaidOrder(
        db,
        env,
        existingPaidOrder.id,
        { now: () => nowMs },
      );
      await db
        .update(subscriptions)
        .set({
          status: "ACTIVE",
          currentPeriodEnd: provisioned.proExpiresAt ?? sub.currentPeriodEnd,
          renewalNoticeSentAt: null,
          renewalAttempts: 0,
          nextRetryAt: null,
          updatedAt: nowMs,
        })
        .where(eq(subscriptions.id, sub.id));
      result.renewed += 1;
      continue;
    }

    const owner = (
      await db
        .select({ id: user.id, name: user.name, email: user.email })
        .from(user)
        .where(eq(user.id, sub.userId))
        .limit(1)
    )[0];
    if (!owner) {
      result.failed += 1;
      continue;
    }

    // Busca payment_method vinculado ou mais recente do usuário na AbacatePay
    let pm = sub.paymentMethodId
      ? (
          await db
            .select()
            .from(paymentMethods)
            .where(eq(paymentMethods.id, sub.paymentMethodId))
            .limit(1)
        )[0]
      : undefined;
    if (!pm) {
      pm = (
        await db
          .select()
          .from(paymentMethods)
          .where(
            and(
              eq(paymentMethods.userId, sub.userId),
              eq(paymentMethods.provider, "ABACATEPAY"),
            ),
          )
          .orderBy(desc(paymentMethods.createdAt))
          .limit(1)
      )[0];
    }

    const planMeta = resolvePlanDisplayAndKind(sub);
    let chargeApproved = false;
    let providerChargeId: string | null = null;

    // CLAIM ATÔMICO por (assinatura, período, tentativa): insere um pedido PENDING
    // com `idempotency_key` única ANTES de cobrar. Execuções concorrentes/repetidas
    // do cron colidem no índice único e não cobram de novo.
    const attemptNo = sub.renewalAttempts + 1;
    const claimKey = `${periodIdempotencyKey}:a${attemptNo}`;
    const claimOrderId = crypto.randomUUID();
    let claimed = false;
    try {
      await db.insert(orders).values({
        id: claimOrderId,
        userId: sub.userId,
        quizSessionId: null,
        funnel: planMeta.funnel,
        orderKind: planMeta.orderKind,
        provider: "ABACATEPAY",
        providerChargeId: null,
        paymentMethod: "CARD",
        installments: 1,
        amountCents: sub.amountCents,
        status: "PENDING",
        refundStatus: "NONE",
        refundedAt: null,
        trackingEventId: crypto.randomUUID(),
        idempotencyKey: claimKey,
        customerName: owner.name || null,
        customerEmail: owner.email,
        customerPhone: null,
        createdAt: nowMs,
        paidAt: null,
      });
      claimed = true;
    } catch {
      const existingClaim = (
        await db
          .select()
          .from(orders)
          .where(eq(orders.idempotencyKey, claimKey))
          .limit(1)
      )[0];
      const isStalePending =
        existingClaim?.status === "PENDING" &&
        existingClaim.createdAt < nowMs - RENEWAL_CLAIM_STALE_MS;
      if (existingClaim && (existingClaim.status === "FAILED" || isStalePending)) {
        // Tentativa anterior terminou (ou travou) sem atualizar a assinatura:
        // NÃO cobra de novo; contabiliza como tentativa falha e reagenda.
        if (isStalePending) {
          await db
            .update(orders)
            .set({ status: "FAILED" })
            .where(eq(orders.id, existingClaim.id));
        }
      } else {
        // Outra execução está cobrando esta mesma tentativa agora.
        result.skippedClaimed += 1;
        continue;
      }
    }

    if (claimed && pm) {
      try {
        const encKey = resolveEncryptionKey(env);
        const plainCardToken = await decryptCardToken(
          pm.encryptedCardToken,
          encKey,
        );
        const attemptExternalId = `${sub.id}:${sub.currentPeriodEnd}:a${sub.renewalAttempts + 1}`;
        const charge = await abacatePay.createCardCharge({
          amountCents: sub.amountCents,
          cardToken: plainCardToken,
          installmentCount: 1,
          passFeesToCustomer: false,
          customer: {
            name: owner.name || owner.email,
            email: owner.email,
          },
          description: `${planMeta.label} (Renovação)`,
          externalId: attemptExternalId,
          metadata: {
            subscriptionId: sub.id,
            periodEnd: String(sub.currentPeriodEnd),
            attempt: String(sub.renewalAttempts + 1),
          },
        });
        providerChargeId = charge.id || null;
        chargeApproved =
          charge.status === "APPROVED" || charge.status === "PAID";
      } catch (error) {
        console.error(
          "[cron-renewals] erro ao cobrar cardToken na AbacatePay",
          JSON.stringify({
            subscriptionId: sub.id,
            attempt: sub.renewalAttempts + 1,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        chargeApproved = false;
      }
    }

    if (claimed && !chargeApproved) {
      await db
        .update(orders)
        .set({ status: "FAILED" })
        .where(eq(orders.id, claimOrderId));
    }

    if (chargeApproved) {
      const orderId = claimOrderId;
      // Promove o claim a pedido PAID do período (chave por período => idempotência)
      await db
        .update(orders)
        .set({
          status: "PAID",
          providerChargeId,
          idempotencyKey: periodIdempotencyKey,
          paidAt: nowMs,
        })
        .where(eq(orders.id, orderId));

      const provisioned = await provisionAfterPaidOrder(db, env, orderId, {
        now: () => nowMs,
      });

      await db
        .update(subscriptions)
        .set({
          status: "ACTIVE",
          currentPeriodEnd: provisioned.proExpiresAt ?? sub.currentPeriodEnd,
          renewalNoticeSentAt: null,
          renewalAttempts: 0,
          nextRetryAt: null,
          updatedAt: nowMs,
        })
        .where(eq(subscriptions.id, sub.id));

      result.renewed += 1;
      continue;
    }

    // Falha na cobrança -> agenda D+1 / D+3 / D+5 ou encerra após esgotar
    const nextAttemptCount = sub.renewalAttempts + 1;
    if (nextAttemptCount <= RENEWAL_MAX_RETRY_ATTEMPTS) {
      // Attempt 1 (D+0) -> +1d (D+1); Attempt 2 (D+1) -> +2d (D+3); Attempt 3 (D+3) -> +2d (D+5)
      const waitDays = nextAttemptCount === 1 ? 1 : 2;
      await db
        .update(subscriptions)
        .set({
          status: "PAST_DUE",
          renewalAttempts: nextAttemptCount,
          nextRetryAt: nowMs + waitDays * DAY_MS,
          updatedAt: nowMs,
        })
        .where(eq(subscriptions.id, sub.id));
      result.retried += 1;
    } else {
      await db
        .update(subscriptions)
        .set({
          autoRenew: 0,
          status: "EXPIRED",
          renewalAttempts: nextAttemptCount,
          nextRetryAt: null,
          updatedAt: nowMs,
        })
        .where(eq(subscriptions.id, sub.id));

      // Dispara e-mail de falha definitiva (dedup por ciclo em email_logs)
      const templateKey = `RENEWAL_FAILED:${sub.id}:${sub.currentPeriodEnd}`;
      let claimed = false;
      try {
        await db.insert(emailLogs).values({
          recipientKey: sub.userId,
          templateKey,
          millionsendId: null,
          sentAt: nowMs,
        });
        claimed = true;
      } catch {
        claimed = false;
      }

      if (claimed) {
        try {
          const rendered = renderRenewalFailedEmail({
            recipientName: owner.name,
            planLabel: planMeta.label,
            amountCents: sub.amountCents,
            gracePeriodDays: RENEWAL_GRACE_PERIOD_DAYS,
            billingUrl,
          });
          const sent = await sendEmail(
            env,
            {
              to: owner.email,
              subject: rendered.subject,
              html: rendered.html,
              text: rendered.text,
              idempotencyKey: `renewal-failed:${sub.id}:${sub.currentPeriodEnd}`,
            },
            fetchImpl,
          );
          await db
            .update(emailLogs)
            .set({ millionsendId: sent.id })
            .where(
              and(
                eq(emailLogs.recipientKey, sub.userId),
                eq(emailLogs.templateKey, templateKey),
              ),
            );
        } catch (error) {
          console.error(
            "[cron-renewals] falha ao enviar e-mail de esgotamento de renovação",
            error instanceof Error ? error.message : String(error),
          );
        }
      }

      result.exhausted += 1;
    }
  }

  return result;
}

/**
 * Rota de cancelamento 1-clique via link assinado HMAC do aviso prévio de 7 dias
 * (`/api/billing/cancel-renewal?token=...`):
 * - `GET` exibe página de confirmação (evita cancelamento por antivírus/link scanners).
 * - `POST` desliga `auto_renew = 0` (e cancela na Woovi se `provider === 'WOOVI'`)
 *   SEM revogar o período já pago.
 */
export function createRenewalCancelRoutes(
  deps: {
    now?: () => number;
    createWoovi?: (env: Env) => WooviClient;
    fetchImpl?: FetchLike;
  } = {},
) {
  const routes = new Hono<AppBindings>();
  const now = deps.now ?? Date.now;
  const makeWoovi =
    deps.createWoovi ?? ((env: Env) => createWooviClient(env, deps.fetchImpl));

  routes.on(["GET", "POST"], "/api/billing/cancel-renewal", async (c) => {
    const token = c.req.query("token")?.trim() ?? "";
    if (!token) {
      return c.json(
        { code: "INVALID_CANCEL_TOKEN", message: "Token ausente" },
        400,
      );
    }

    const subscriptionId = await verifyRenewalCancelToken(c.env, token);
    if (!subscriptionId) {
      return c.json(
        { code: "INVALID_CANCEL_TOKEN", message: "Token inválido" },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const sub = (
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId))
        .limit(1)
    )[0];

    if (!sub) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    if (c.req.method === "GET") {
      const actionUrl = `/api/billing/cancel-renewal?token=${encodeURIComponent(token)}`;
      const confirmHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /><meta name="robots" content="noindex" /><title>Cancelar renovação — ImóvelBlindado 2027</title></head>
<body style="margin:0;padding:32px 16px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:28px;">
    <h1 style="margin:0 0 12px 0;font-size:20px;">Cancelar renovação automática</h1>
    <p style="margin:0 0 16px 0;font-size:15px;line-height:22px;color:#334155;">Confirme para desativar a renovação automática da sua assinatura. Seu acesso PRO já pago continuará ativo até o fim do período atual.</p>
    <form method="post" action="${escapeHtml(actionUrl)}">
      <button type="submit" style="padding:12px 20px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-weight:600;font-size:15px;cursor:pointer;">Confirmar cancelamento da renovação</button>
    </form>
  </div>
</body>
</html>`;
      return c.html(confirmHtml, 200);
    }

    let wooviCancelled = false;
    if (sub.provider === "WOOVI" && sub.status !== "CANCELLED") {
      const woovi = makeWoovi(c.env);
      await woovi.cancelSubscription(sub.providerSubId);
      wooviCancelled = true;
    }

    const nowMs = now();
    await db
      .update(subscriptions)
      .set({
        autoRenew: 0,
        nextRetryAt: null,
        ...(sub.provider === "WOOVI" ? { status: "CANCELLED" } : {}),
        updatedAt: nowMs,
      })
      .where(eq(subscriptions.id, sub.id));

    const accept = c.req.header("accept") ?? "";
    if (accept.includes("application/json")) {
      return c.json({
        ok: true,
        subscriptionId: sub.id,
        autoRenew: false,
        wooviCancelled,
      });
    }

    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /><title>Renovação cancelada — ImóvelBlindado 2027</title></head>
<body style="margin:0;padding:32px 16px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:28px;">
    <h1 style="margin:0 0 12px 0;font-size:20px;">Renovação automática cancelada</h1>
    <p style="margin:0 0 12px 0;font-size:15px;line-height:22px;color:#334155;">Sua renovação automática foi desativada com sucesso. Nenhuma cobrança futura será realizada.</p>
    <p style="margin:0;font-size:13px;color:#64748b;">Seu acesso já pago permanece ativo normalmente até o término do período vigente.</p>
  </div>
</body>
</html>`;
    return c.html(html, 200);
  });

  return routes;
}
