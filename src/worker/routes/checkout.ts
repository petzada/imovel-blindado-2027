import { and, desc, eq } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { createSessionForUser, resolveAuthSecret } from "../auth";
import {
  createDb,
  type Database,
  orders,
  paymentMethods,
  quizSessions,
  subscriptions,
  user,
} from "../db";
import type { Env } from "../env";
import {
  type AbacatePayClient,
  createAbacatePayClient,
} from "../lib/abacatepay";
import {
  decryptCardToken,
  encryptCardToken,
  hmacSha256Base64,
  resolveEncryptionKey,
  timingSafeEqual,
} from "../lib/crypto";
import type { FetchLike } from "../lib/millionsend";
import { provisionAfterPaidOrder } from "../lib/provisioning";
import { runInWaitUntil, sendMetaCapiEvent } from "../lib/tracking-capi";
import { verifyTurnstileToken } from "../lib/turnstile";
import { createIpRateLimitMiddleware } from "../middleware/rate-limit";
import type { AppBindings } from "../middleware/require-auth";

export const FRONT_PRICE_CENTS = 9700; // R$ 97,00
export const BUMP_PRICE_CENTS = 4700; // R$ 47,00
export const ORDER_OWNERSHIP_COOKIE = "ib_order";

const OTO_PLANS = {
  PRO_ANNUAL_297: {
    amountCents: 29700,
    orderKind: "OTO_PRO_ANNUAL",
    cycle: "ANNUALLY",
    maxInstallments: 12,
    contentId: "pro_annual",
    description: "ImóvelBlindado 2027 — SaaS Pro Anual",
  },
  PRO_SEMI_197: {
    amountCents: 19700,
    orderKind: "DOWNSELL_PRO_SEMI",
    cycle: "SEMIANNUALLY",
    maxInstallments: 6,
    contentId: "pro_semi",
    description: "ImóvelBlindado 2027 — SaaS Pro Semestral",
  },
  PRO_MONTHLY_39: {
    amountCents: 3900,
    orderKind: "DOWNSELL_PRO_MONTHLY",
    cycle: "MONTHLY",
    maxInstallments: 1,
    contentId: "pro_monthly",
    description: "ImóvelBlindado 2027 — SaaS Pro Mensal",
  },
} as const;

export type OtoPlanKey = keyof typeof OTO_PLANS;

export interface CheckoutRouteDeps {
  createAbacatePay?: (env: Env) => AbacatePayClient;
  fetchImpl?: FetchLike;
  now?: () => number;
}

function parseCookieMap(cookieHeader: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        map.set(key, decodeURIComponent(val));
      } catch {
        map.set(key, val);
      }
    }
  }
  return map;
}

async function buildSignedOrderCookie(
  env: Env,
  orderId: string,
): Promise<string> {
  const secret = resolveAuthSecret(env);
  const sig = await hmacSha256Base64(`ib_order:${orderId}`, secret);
  const value = encodeURIComponent(`${orderId}.${sig}`);
  const isHttps = (env.BETTER_AUTH_URL ?? "").startsWith("https://");
  const attrs = [
    `${ORDER_OWNERSHIP_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=86400",
    ...(isHttps ? ["Secure"] : []),
  ];
  return attrs.join("; ");
}

async function verifySignedOrderCookie(
  env: Env,
  cookieHeader: string | null,
  expectedOrderId: string,
): Promise<boolean> {
  const cookies = parseCookieMap(cookieHeader);
  const raw = cookies.get(ORDER_OWNERSHIP_COOKIE);
  if (!raw) return false;
  const dotIdx = raw.indexOf(".");
  if (dotIdx <= 0) return false;
  const cookieOrderId = raw.slice(0, dotIdx);
  const providedSig = raw.slice(dotIdx + 1);
  if (cookieOrderId !== expectedOrderId || !providedSig) return false;

  const secret = resolveAuthSecret(env);
  const expectedSig = await hmacSha256Base64(
    `ib_order:${expectedOrderId}`,
    secret,
  );
  return timingSafeEqual(providedSig, expectedSig);
}

function getClientIp(headers: Headers): string | undefined {
  return (
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    undefined
  );
}

/**
 * Auto-login pós-compra (cookie de sessão sem Magic Link) só é seguro quando a
 * conta foi CRIADA por este pedido. Se o e-mail já pertencia a uma conta
 * existente, quem paga não prova posse do e-mail: emitir sessão permitiria
 * account takeover (pagar R$ 97 com o e-mail da vítima). Nesse caso o acesso
 * segue exclusivamente pelo Magic Link E1 enviado pelo provisionamento.
 */
async function orderOwnsFreshAccount(
  db: Database,
  order: { userId: string | null; createdAt: number },
): Promise<boolean> {
  if (!order.userId) return false;
  const row = (
    await db
      .select({ createdAt: user.createdAt })
      .from(user)
      .where(eq(user.id, order.userId))
      .limit(1)
  )[0];
  if (!row) return false;
  return row.createdAt.getTime() >= order.createdAt;
}

export function createCheckoutRoutes(
  requireAuth: MiddlewareHandler<AppBindings>,
  deps: CheckoutRouteDeps = {},
) {
  const routes = new Hono<AppBindings>();
  const makeAbacatePay =
    deps.createAbacatePay ??
    ((env: Env) => createAbacatePayClient(env, deps.fetchImpl));
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  // Rate limiting por IP em todas as rotas POST /api/checkout/* (no-op se binding ausente)
  const checkoutRateLimit = createIpRateLimitMiddleware(
    (env) => env.CHECKOUT_RATE_LIMITER,
    "checkout",
  );
  routes.use("/api/checkout/*", async (c, next) => {
    if (c.req.method === "POST") {
      return checkoutRateLimit(c, next);
    }
    await next();
  });

  // -------------------------------------------------------------------------
  // POST /api/checkout/front
  // -------------------------------------------------------------------------
  routes.post("/api/checkout/front", async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json(
          { code: "VALIDATION_ERROR", issues: ["Corpo JSON inválido"] },
          400,
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
        400,
      );
    }

    const clientIp = getClientIp(c.req.raw.headers);
    const userAgent = c.req.header("user-agent") ?? undefined;
    const turnstileToken =
      typeof body.turnstileToken === "string"
        ? body.turnstileToken
        : c.req.header("cf-turnstile-response");

    const turnstile = await verifyTurnstileToken(
      turnstileToken,
      clientIp,
      c.env.TURNSTILE_SECRET_KEY,
      c.env,
      fetchImpl,
    );
    if (!turnstile.ok) {
      return c.json(
        {
          code: "TURNSTILE_FAILED",
          errorCodes: turnstile.errorCodes ?? ["verification-failed"],
        },
        400,
      );
    }

    const issues: string[] = [];
    const paymentMethod = body.paymentMethod;
    if (paymentMethod !== "CARD" && paymentMethod !== "PIX") {
      issues.push("paymentMethod deve ser CARD ou PIX");
    }

    const includeBump = Boolean(body.includeBump);
    const installmentsRaw =
      body.installments === undefined ? 1 : body.installments;
    const installments = paymentMethod === "PIX" ? 1 : Number(installmentsRaw);
    if (
      !Number.isInteger(installments) ||
      installments < 1 ||
      installments > 12
    ) {
      issues.push("installments deve ser inteiro entre 1 e 12");
    }

    const customerRaw = body.customer as Record<string, unknown> | undefined;
    const customerName =
      typeof customerRaw?.name === "string" ? customerRaw.name.trim() : "";
    const customerEmail =
      typeof customerRaw?.email === "string"
        ? customerRaw.email.trim().toLowerCase()
        : "";
    const customerPhone =
      typeof customerRaw?.phone === "string"
        ? customerRaw.phone.trim()
        : undefined;
    const customerTaxId =
      typeof customerRaw?.taxId === "string"
        ? customerRaw.taxId.trim()
        : undefined;

    if (!customerName) {
      issues.push("customer.name é obrigatório");
    }
    if (!customerEmail || !customerEmail.includes("@")) {
      issues.push("customer.email inválido");
    }

    const cardSingleUseToken =
      typeof body.cardSingleUseToken === "string"
        ? body.cardSingleUseToken.trim()
        : "";
    if (paymentMethod === "CARD" && !cardSingleUseToken) {
      issues.push("cardSingleUseToken é obrigatório para pagamento CARD");
    }

    if (issues.length > 0) {
      return c.json({ code: "VALIDATION_ERROR", issues }, 400);
    }

    const validPaymentMethod: "CARD" | "PIX" =
      paymentMethod === "CARD" ? "CARD" : "PIX";

    const db = createDb(c.env.DB);
    const nowMs = now();
    const idempotencyKey =
      c.req.header("idempotency-key")?.trim() ||
      (typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()) ||
      crypto.randomUUID();

    // Idempotência: se já existe pedido com essa chave, evita cobrança duplicada
    const existingOrder = (
      await db
        .select()
        .from(orders)
        .where(eq(orders.idempotencyKey, idempotencyKey))
        .limit(1)
    )[0];

    if (existingOrder) {
      // Replay só devolve sessão ao navegador dono do pedido (cookie ib_order
      // assinado) e apenas para conta criada por este pedido.
      const ownsOrder = await verifySignedOrderCookie(
        c.env,
        c.req.raw.headers.get("cookie"),
        existingOrder.id,
      );
      if (!ownsOrder) {
        return c.json({ code: "IDEMPOTENCY_KEY_CONFLICT" }, 409);
      }
      if (existingOrder.status === "PAID" && existingOrder.userId) {
        const autoLogin = await orderOwnsFreshAccount(db, existingOrder);
        if (autoLogin) {
          const createdSession = await createSessionForUser(
            c.env,
            existingOrder.userId,
            { ipAddress: clientIp, userAgent },
          );
          c.header("Set-Cookie", createdSession.setCookie, { append: true });
        }
        return c.json({
          orderId: existingOrder.id,
          status: "PAID",
          nextStep: autoLogin ? "OTO" : "CHECK_EMAIL",
          autoLogin,
          trackingEventId: existingOrder.trackingEventId,
        });
      }
      return c.json({
        orderId: existingOrder.id,
        status: existingOrder.status,
        trackingEventId: existingOrder.trackingEventId,
      });
    }

    // Cálculo estritamente server-side (nunca confia em valor vindo do cliente)
    const amountCents =
      FRONT_PRICE_CENTS + (includeBump ? BUMP_PRICE_CENTS : 0);
    const orderKind = includeBump ? "FRONT_PLUS_BUMP" : "FRONT_LITE";
    const orderId = crypto.randomUUID();
    const trackingEventId = crypto.randomUUID();

    const cookies = parseCookieMap(c.req.raw.headers.get("cookie"));
    const bodyQuizSessionId =
      (typeof body.quizSessionId === "string" && body.quizSessionId.trim()) ||
      null;
    const quizSessionId =
      bodyQuizSessionId || cookies.get("ib_quiz")?.trim() || null;

    let quizRow: typeof quizSessions.$inferSelect | undefined;
    if (quizSessionId) {
      quizRow = (
        await db
          .select()
          .from(quizSessions)
          .where(eq(quizSessions.id, quizSessionId))
          .limit(1)
      )[0];
      // Fallback via cookie (navegador compartilhado): só vincula o quiz se
      // ele não tiver e-mail ou for do mesmo comprador — evita importar o quiz
      // de outra pessoa e marcar o lead dela como convertido (sem E2/E3).
      if (
        quizRow &&
        !bodyQuizSessionId &&
        quizRow.email &&
        quizRow.email.trim().toLowerCase() !== customerEmail
      ) {
        quizRow = undefined;
      }
    }

    const fbp =
      (typeof body.fbp === "string" ? body.fbp.trim() : null) ||
      quizRow?.fbp ||
      cookies.get("_fbp") ||
      null;
    const fbc =
      (typeof body.fbc === "string" ? body.fbc.trim() : null) ||
      quizRow?.fbc ||
      cookies.get("_fbc") ||
      null;
    const eventSourceUrl =
      (typeof body.eventSourceUrl === "string"
        ? body.eventSourceUrl.trim()
        : null) ||
      c.req.header("referer") ||
      null;

    await db.insert(orders).values({
      id: orderId,
      userId: null,
      quizSessionId: quizRow ? quizRow.id : null,
      funnel: "FUNNEL_A",
      orderKind,
      provider: "ABACATEPAY",
      providerChargeId: null,
      paymentMethod: validPaymentMethod,
      installments,
      amountCents,
      status: "PENDING",
      refundStatus: "NONE",
      refundedAt: null,
      trackingEventId,
      idempotencyKey,
      customerName,
      customerEmail,
      customerPhone: customerPhone ?? null,
      utmSource: quizRow?.utmSource ?? null,
      utmMedium: quizRow?.utmMedium ?? null,
      utmCampaign: quizRow?.utmCampaign ?? null,
      utmContent: quizRow?.utmContent ?? null,
      utmTerm: quizRow?.utmTerm ?? null,
      fbp,
      fbc,
      gclid: quizRow?.gclid ?? null,
      clientIpAddress: clientIp ?? null,
      clientUserAgent: userAgent ?? null,
      eventSourceUrl,
      createdAt: nowMs,
      paidAt: null,
    });

    const abacatePay = makeAbacatePay(c.env);
    const description = includeBump
      ? "ImóvelBlindado 2027 — Guia + Lite + Kit Blindagem"
      : "ImóvelBlindado 2027 — Guia + Web App Lite";

    // Cookie assinado de posse do pedido (polling Pix e replay idempotente).
    c.header("Set-Cookie", await buildSignedOrderCookie(c.env, orderId), {
      append: true,
    });

    if (paymentMethod === "CARD") {
      // Fail-closed ANTES de cobrar: sem ENCRYPTION_KEY em produção não há
      // como guardar o cardToken do 1-Click, então nem debita o cliente.
      const frontEncKey = resolveEncryptionKey(c.env);
      const charge = await abacatePay.createCardCharge({
        amountCents,
        token: cardSingleUseToken,
        installmentCount: installments,
        passFeesToCustomer: installments > 1,
        customer: {
          name: customerName,
          email: customerEmail,
          ...(customerTaxId ? { taxId: customerTaxId } : {}),
          ...(customerPhone ? { cellphone: customerPhone } : {}),
        },
        description,
        externalId: orderId,
        metadata: {
          orderId,
          orderKind,
          ...(quizRow ? { quizSessionId: quizRow.id } : {}),
        },
      });

      if (charge.status === "APPROVED" || charge.status === "PAID") {
        await db
          .update(orders)
          .set({
            status: "PAID",
            paidAt: nowMs,
            providerChargeId: charge.id,
          })
          .where(eq(orders.id, orderId));

        const provisioned = await provisionAfterPaidOrder(db, c.env, orderId, {
          now,
        });

        if (charge.cardToken) {
          const encrypted = await encryptCardToken(
            charge.cardToken,
            frontEncKey,
          );
          await db.insert(paymentMethods).values({
            id: crypto.randomUUID(),
            userId: provisioned.userId,
            provider: "ABACATEPAY",
            encryptedCardToken: encrypted,
            brand: charge.brand ?? null,
            last4: charge.last4 ?? null,
            createdAt: nowMs,
          });
        }

        runInWaitUntil(
          c,
          sendMetaCapiEvent(
            c.env,
            {
              eventName: "Purchase",
              eventId: trackingEventId,
              eventSourceUrl,
              userData: {
                email: customerEmail,
                phone: customerPhone,
                name: customerName,
                clientIpAddress: clientIp,
                clientUserAgent: userAgent,
                fbp,
                fbc,
              },
              customData: {
                currency: "BRL",
                value: amountCents / 100,
                contentIds: [orderKind.toLowerCase()],
              },
            },
            fetchImpl,
          ),
        );

        const autoLogin = provisioned.userCreated;
        if (autoLogin) {
          const createdSession = await createSessionForUser(
            c.env,
            provisioned.userId,
            { ipAddress: clientIp, userAgent },
          );
          c.header("Set-Cookie", createdSession.setCookie, { append: true });
        }

        return c.json({
          orderId,
          status: "PAID",
          nextStep: autoLogin ? "OTO" : "CHECK_EMAIL",
          autoLogin,
          trackingEventId,
        });
      }

      await db
        .update(orders)
        .set({
          status: charge.status === "FAILED" ? "FAILED" : "PENDING",
          providerChargeId: charge.id,
        })
        .where(eq(orders.id, orderId));

      return c.json(
        {
          code: "PAYMENT_NOT_APPROVED",
          orderId,
          status: charge.status,
          trackingEventId,
        },
        402,
      );
    }

    // PIX
    const pix = await abacatePay.createPixCharge({
      amountCents,
      description,
      expiresInSeconds: 900,
      externalId: orderId,
      customer: {
        name: customerName,
        email: customerEmail,
        ...(customerTaxId ? { taxId: customerTaxId } : {}),
        ...(customerPhone ? { cellphone: customerPhone } : {}),
      },
      metadata: {
        orderId,
        orderKind,
        ...(quizRow ? { quizSessionId: quizRow.id } : {}),
      },
    });

    await db
      .update(orders)
      .set({ providerChargeId: pix.id })
      .where(eq(orders.id, orderId));

    return c.json({
      orderId,
      status: "PENDING",
      brCode: pix.brCode,
      brCodeBase64: pix.brCodeBase64,
      expiresAt: pix.expiresAt,
      trackingEventId,
    });
  });

  // -------------------------------------------------------------------------
  // GET /api/orders/:id/status (Polling Pix + Auto-login ao confirmar PAID)
  // -------------------------------------------------------------------------
  routes.get("/api/orders/:id/status", async (c) => {
    const orderId = c.req.param("id");
    const db = createDb(c.env.DB);
    const order = (
      await db.select().from(orders).where(eq(orders.id, orderId)).limit(1)
    )[0];

    if (!order) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    const hasValidOrderCookie = await verifySignedOrderCookie(
      c.env,
      c.req.raw.headers.get("cookie"),
      orderId,
    );

    if (!hasValidOrderCookie) {
      return c.json({ code: "FORBIDDEN" }, 403);
    }

    const autoLogin =
      order.status === "PAID" &&
      order.refundStatus !== "REFUNDED" &&
      (await orderOwnsFreshAccount(db, order));
    if (autoLogin && order.userId) {
      const createdSession = await createSessionForUser(c.env, order.userId, {
        ipAddress: getClientIp(c.req.raw.headers),
        userAgent: c.req.header("user-agent") ?? undefined,
      });
      c.header("Set-Cookie", createdSession.setCookie, { append: true });
    }

    return c.json({
      orderId: order.id,
      status: order.status,
      nextStep:
        order.status === "PAID" ? (autoLogin ? "OTO" : "CHECK_EMAIL") : null,
      autoLogin,
      trackingEventId: order.trackingEventId,
    });
  });

  // -------------------------------------------------------------------------
  // POST /api/checkout/oto (requireAuth; 1-Click SAVED_CARD / NEW_CARD / PIX)
  // -------------------------------------------------------------------------
  routes.post("/api/checkout/oto", requireAuth, async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json(
          { code: "VALIDATION_ERROR", issues: ["Corpo JSON inválido"] },
          400,
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
        400,
      );
    }

    const issues: string[] = [];
    const planKey = body.plan as OtoPlanKey;
    if (typeof planKey !== "string" || !(planKey in OTO_PLANS)) {
      issues.push(
        "plan deve ser PRO_ANNUAL_297, PRO_SEMI_197 ou PRO_MONTHLY_39",
      );
    }

    const paymentMethod = body.paymentMethod;
    if (
      paymentMethod !== "SAVED_CARD" &&
      paymentMethod !== "NEW_CARD" &&
      paymentMethod !== "PIX"
    ) {
      issues.push("paymentMethod deve ser SAVED_CARD, NEW_CARD ou PIX");
    }

    const planConfig = OTO_PLANS[planKey];
    const installmentsRaw =
      body.installments === undefined ? 1 : body.installments;
    const installments = paymentMethod === "PIX" ? 1 : Number(installmentsRaw);

    if (planConfig) {
      if (
        !Number.isInteger(installments) ||
        installments < 1 ||
        installments > planConfig.maxInstallments
      ) {
        issues.push(
          planKey === "PRO_ANNUAL_297"
            ? "installments deve ser inteiro entre 1 e 12 no plano anual"
            : `Parcelamento máximo para ${planKey} é ${planConfig.maxInstallments}x (12x disponível apenas no plano anual)`,
        );
      }
    }

    const cardSingleUseToken =
      typeof body.cardSingleUseToken === "string"
        ? body.cardSingleUseToken.trim()
        : "";
    if (paymentMethod === "NEW_CARD" && !cardSingleUseToken) {
      issues.push("cardSingleUseToken é obrigatório para NEW_CARD");
    }

    if (issues.length > 0) {
      return c.json({ code: "VALIDATION_ERROR", issues }, 400);
    }

    const db = createDb(c.env.DB);
    const nowMs = now();
    const authUser = c.var.user;
    const clientIp = getClientIp(c.req.raw.headers);
    const userAgent = c.req.header("user-agent") ?? undefined;

    // Doc 02 §3.3: toda rota POST /api/checkout/* exige Turnstile (anti card testing).
    const otoTurnstile = await verifyTurnstileToken(
      typeof body.turnstileToken === "string"
        ? body.turnstileToken
        : c.req.header("cf-turnstile-response"),
      clientIp,
      c.env.TURNSTILE_SECRET_KEY,
      c.env,
      fetchImpl,
    );
    if (!otoTurnstile.ok) {
      return c.json(
        {
          code: "TURNSTILE_FAILED",
          errorCodes: otoTurnstile.errorCodes ?? ["verification-failed"],
        },
        400,
      );
    }

    const idempotencyKey =
      c.req.header("idempotency-key")?.trim() ||
      (typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()) ||
      crypto.randomUUID();
    const existingOtoOrder = (
      await db
        .select()
        .from(orders)
        .where(eq(orders.idempotencyKey, idempotencyKey))
        .limit(1)
    )[0];
    if (existingOtoOrder) {
      if (existingOtoOrder.userId !== authUser.id) {
        return c.json({ code: "IDEMPOTENCY_KEY_CONFLICT" }, 409);
      }
      return c.json({
        orderId: existingOtoOrder.id,
        status: existingOtoOrder.status,
        duplicate: true,
        trackingEventId: existingOtoOrder.trackingEventId,
      });
    }

    const cookies = parseCookieMap(c.req.raw.headers.get("cookie"));
    const fbp =
      (typeof body.fbp === "string" ? body.fbp.trim() : null) ||
      cookies.get("_fbp") ||
      null;
    const fbc =
      (typeof body.fbc === "string" ? body.fbc.trim() : null) ||
      cookies.get("_fbc") ||
      null;
    const eventSourceUrl =
      (typeof body.eventSourceUrl === "string"
        ? body.eventSourceUrl.trim()
        : null) ||
      c.req.header("referer") ||
      null;

    // Se SAVED_CARD, valida existência do cartão antes de criar o pedido
    let savedPm: typeof paymentMethods.$inferSelect | undefined;
    if (paymentMethod === "SAVED_CARD") {
      savedPm = (
        await db
          .select()
          .from(paymentMethods)
          .where(
            and(
              eq(paymentMethods.userId, authUser.id),
              eq(paymentMethods.provider, "ABACATEPAY"),
            ),
          )
          .orderBy(desc(paymentMethods.createdAt))
          .limit(1)
      )[0];

      if (!savedPm) {
        return c.json({ code: "NO_SAVED_CARD" }, 400);
      }
    }

    const orderId = crypto.randomUUID();
    const trackingEventId = crypto.randomUUID();

    await db.insert(orders).values({
      id: orderId,
      userId: authUser.id,
      quizSessionId: null,
      funnel: "FUNNEL_A",
      orderKind: planConfig.orderKind,
      provider: "ABACATEPAY",
      providerChargeId: null,
      paymentMethod: paymentMethod === "PIX" ? "PIX" : "CARD",
      installments,
      amountCents: planConfig.amountCents,
      status: "PENDING",
      refundStatus: "NONE",
      refundedAt: null,
      trackingEventId,
      idempotencyKey,
      customerName: authUser.name || null,
      customerEmail: authUser.email,
      customerPhone: null,
      fbp,
      fbc,
      clientIpAddress: clientIp ?? null,
      clientUserAgent: userAgent ?? null,
      eventSourceUrl,
      createdAt: nowMs,
      paidAt: null,
    });

    const abacatePay = makeAbacatePay(c.env);

    if (paymentMethod === "PIX") {
      const pix = await abacatePay.createPixCharge({
        amountCents: planConfig.amountCents,
        description: planConfig.description,
        expiresInSeconds: 900,
        externalId: orderId,
        customer: {
          name: authUser.name || authUser.email,
          email: authUser.email,
        },
        metadata: {
          orderId,
          orderKind: planConfig.orderKind,
          userId: authUser.id,
        },
      });

      await db
        .update(orders)
        .set({ providerChargeId: pix.id })
        .where(eq(orders.id, orderId));

      const orderCookie = await buildSignedOrderCookie(c.env, orderId);
      c.header("Set-Cookie", orderCookie, { append: true });

      return c.json({
        orderId,
        status: "PENDING",
        plan: planKey,
        brCode: pix.brCode,
        brCodeBase64: pix.brCodeBase64,
        expiresAt: pix.expiresAt,
        trackingEventId,
      });
    }

    // SAVED_CARD (1-Click) ou NEW_CARD
    const encKey = resolveEncryptionKey(c.env);
    let charge;
    let usedPaymentMethodId: string | null = savedPm?.id ?? null;

    if (paymentMethod === "SAVED_CARD" && savedPm) {
      const plainCardToken = await decryptCardToken(
        savedPm.encryptedCardToken,
        encKey,
      );
      charge = await abacatePay.createCardCharge({
        amountCents: planConfig.amountCents,
        cardToken: plainCardToken,
        installmentCount: installments,
        passFeesToCustomer: installments > 1,
        customer: {
          name: authUser.name || authUser.email,
          email: authUser.email,
        },
        description: planConfig.description,
        externalId: orderId,
        metadata: {
          orderId,
          orderKind: planConfig.orderKind,
          userId: authUser.id,
        },
      });
    } else {
      charge = await abacatePay.createCardCharge({
        amountCents: planConfig.amountCents,
        token: cardSingleUseToken,
        installmentCount: installments,
        passFeesToCustomer: installments > 1,
        customer: {
          name: authUser.name || authUser.email,
          email: authUser.email,
        },
        description: planConfig.description,
        externalId: orderId,
        metadata: {
          orderId,
          orderKind: planConfig.orderKind,
          userId: authUser.id,
        },
      });
    }

    if (charge.status !== "APPROVED" && charge.status !== "PAID") {
      await db
        .update(orders)
        .set({
          status: charge.status === "FAILED" ? "FAILED" : "PENDING",
          providerChargeId: charge.id,
        })
        .where(eq(orders.id, orderId));

      return c.json(
        {
          code: "PAYMENT_NOT_APPROVED",
          orderId,
          status: charge.status,
          trackingEventId,
        },
        402,
      );
    }

    await db
      .update(orders)
      .set({
        status: "PAID",
        paidAt: nowMs,
        providerChargeId: charge.id,
      })
      .where(eq(orders.id, orderId));

    if (paymentMethod === "NEW_CARD" && charge.cardToken) {
      const newPmId = crypto.randomUUID();
      const encrypted = await encryptCardToken(charge.cardToken, encKey);
      await db.insert(paymentMethods).values({
        id: newPmId,
        userId: authUser.id,
        provider: "ABACATEPAY",
        encryptedCardToken: encrypted,
        brand: charge.brand ?? null,
        last4: charge.last4 ?? null,
        createdAt: nowMs,
      });
      usedPaymentMethodId = newPmId;
    }

    const provisioned = await provisionAfterPaidOrder(db, c.env, orderId, {
      now,
    });

    const subscriptionId = crypto.randomUUID();
    await db.insert(subscriptions).values({
      id: subscriptionId,
      userId: authUser.id,
      provider: "ABACATEPAY",
      providerSubId: `cardtoken:${subscriptionId}`,
      paymentMethodId: usedPaymentMethodId,
      billingMethod: "CARD_TOKEN_CRON",
      cycle: planConfig.cycle,
      status: "ACTIVE",
      autoRenew: 1,
      amountCents: planConfig.amountCents,
      renewalNoticeSentAt: null,
      currentPeriodEnd: provisioned.proExpiresAt!,
      createdAt: nowMs,
      updatedAt: nowMs,
    });

    runInWaitUntil(
      c,
      sendMetaCapiEvent(
        c.env,
        {
          eventName: "Purchase",
          eventId: trackingEventId,
          eventSourceUrl,
          userData: {
            email: authUser.email,
            name: authUser.name,
            clientIpAddress: clientIp,
            clientUserAgent: userAgent,
            fbp,
            fbc,
          },
          customData: {
            currency: "BRL",
            value: planConfig.amountCents / 100,
            contentIds: [planConfig.contentId],
          },
        },
        fetchImpl,
      ),
    );

    return c.json({
      orderId,
      status: "PAID",
      plan: planKey,
      proExpiresAt: provisioned.proExpiresAt,
      trackingEventId,
    });
  });

  // -------------------------------------------------------------------------
  // POST /api/checkout/bump (Kit Blindagem R$ 47 in-app; requireAuth; SAVED_CARD | PIX)
  // -------------------------------------------------------------------------
  routes.post("/api/checkout/bump", requireAuth, async (c) => {
    let body: Record<string, unknown>;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json(
          { code: "VALIDATION_ERROR", issues: ["Corpo JSON inválido"] },
          400,
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
        400,
      );
    }

    const paymentMethod = body.paymentMethod;
    if (paymentMethod !== "SAVED_CARD" && paymentMethod !== "PIX") {
      return c.json(
        {
          code: "VALIDATION_ERROR",
          issues: ["paymentMethod deve ser SAVED_CARD ou PIX"],
        },
        400,
      );
    }

    const db = createDb(c.env.DB);
    const nowMs = now();
    const authUser = c.var.user;
    const clientIp = getClientIp(c.req.raw.headers);
    const userAgent = c.req.header("user-agent") ?? undefined;

    const turnstile = await verifyTurnstileToken(
      typeof body.turnstileToken === "string"
        ? body.turnstileToken
        : c.req.header("cf-turnstile-response"),
      clientIp,
      c.env.TURNSTILE_SECRET_KEY,
      c.env,
      fetchImpl,
    );
    if (!turnstile.ok) {
      return c.json(
        {
          code: "TURNSTILE_FAILED",
          errorCodes: turnstile.errorCodes ?? ["verification-failed"],
        },
        400,
      );
    }

    const idempotencyKey =
      c.req.header("idempotency-key")?.trim() ||
      (typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()) ||
      crypto.randomUUID();

    const existingBumpOrder = (
      await db
        .select()
        .from(orders)
        .where(eq(orders.idempotencyKey, idempotencyKey))
        .limit(1)
    )[0];

    if (existingBumpOrder) {
      if (existingBumpOrder.userId !== authUser.id) {
        return c.json({ code: "IDEMPOTENCY_KEY_CONFLICT" }, 409);
      }
      return c.json({
        orderId: existingBumpOrder.id,
        status: existingBumpOrder.status,
        duplicate: true,
        trackingEventId: existingBumpOrder.trackingEventId,
      });
    }

    // 409 se o usuário já possui o Kit Blindagem
    if (c.var.entitlement.hasBumpKit) {
      return c.json({ code: "BUMP_ALREADY_OWNED" }, 409);
    }

    let savedPm: typeof paymentMethods.$inferSelect | undefined;
    if (paymentMethod === "SAVED_CARD") {
      savedPm = (
        await db
          .select()
          .from(paymentMethods)
          .where(
            and(
              eq(paymentMethods.userId, authUser.id),
              eq(paymentMethods.provider, "ABACATEPAY"),
            ),
          )
          .orderBy(desc(paymentMethods.createdAt))
          .limit(1)
      )[0];

      if (!savedPm) {
        return c.json({ code: "NO_SAVED_CARD" }, 400);
      }
    }

    const cookies = parseCookieMap(c.req.raw.headers.get("cookie"));
    const fbp =
      (typeof body.fbp === "string" ? body.fbp.trim() : null) ||
      cookies.get("_fbp") ||
      null;
    const fbc =
      (typeof body.fbc === "string" ? body.fbc.trim() : null) ||
      cookies.get("_fbc") ||
      null;
    const eventSourceUrl =
      (typeof body.eventSourceUrl === "string"
        ? body.eventSourceUrl.trim()
        : null) ||
      c.req.header("referer") ||
      null;

    const orderId = crypto.randomUUID();
    const trackingEventId = crypto.randomUUID();
    const description = "ImóvelBlindado 2027 — Kit Blindagem (Order Bump)";

    await db.insert(orders).values({
      id: orderId,
      userId: authUser.id,
      quizSessionId: null,
      funnel: "IN_APP_UPGRADE",
      orderKind: "BUMP_ONLY",
      provider: "ABACATEPAY",
      providerChargeId: null,
      paymentMethod: paymentMethod === "PIX" ? "PIX" : "CARD",
      installments: 1,
      amountCents: BUMP_PRICE_CENTS,
      status: "PENDING",
      refundStatus: "NONE",
      refundedAt: null,
      trackingEventId,
      idempotencyKey,
      customerName: authUser.name || null,
      customerEmail: authUser.email,
      customerPhone: null,
      fbp,
      fbc,
      clientIpAddress: clientIp ?? null,
      clientUserAgent: userAgent ?? null,
      eventSourceUrl,
      createdAt: nowMs,
      paidAt: null,
    });

    const abacatePay = makeAbacatePay(c.env);

    if (paymentMethod === "PIX") {
      const pix = await abacatePay.createPixCharge({
        amountCents: BUMP_PRICE_CENTS,
        description,
        expiresInSeconds: 900,
        externalId: orderId,
        customer: {
          name: authUser.name || authUser.email,
          email: authUser.email,
        },
        metadata: {
          orderId,
          orderKind: "BUMP_ONLY",
          userId: authUser.id,
        },
      });

      await db
        .update(orders)
        .set({ providerChargeId: pix.id })
        .where(eq(orders.id, orderId));

      const orderCookie = await buildSignedOrderCookie(c.env, orderId);
      c.header("Set-Cookie", orderCookie, { append: true });

      return c.json({
        orderId,
        brCode: pix.brCode,
        brCodeBase64: pix.brCodeBase64,
        expiresAt: pix.expiresAt,
        trackingEventId,
      });
    }

    // SAVED_CARD (1-Click R$ 47)
    const encKey = resolveEncryptionKey(c.env);
    const plainCardToken = await decryptCardToken(
      savedPm!.encryptedCardToken,
      encKey,
    );
    const charge = await abacatePay.createCardCharge({
      amountCents: BUMP_PRICE_CENTS,
      cardToken: plainCardToken,
      installmentCount: 1,
      passFeesToCustomer: false,
      customer: {
        name: authUser.name || authUser.email,
        email: authUser.email,
      },
      description,
      externalId: orderId,
      metadata: {
        orderId,
        orderKind: "BUMP_ONLY",
        userId: authUser.id,
      },
    });

    if (charge.status !== "APPROVED" && charge.status !== "PAID") {
      await db
        .update(orders)
        .set({
          status: charge.status === "FAILED" ? "FAILED" : "PENDING",
          providerChargeId: charge.id,
        })
        .where(eq(orders.id, orderId));

      return c.json(
        {
          code: "PAYMENT_NOT_APPROVED",
          orderId,
          status: charge.status,
          trackingEventId,
        },
        402,
      );
    }

    await db
      .update(orders)
      .set({
        status: "PAID",
        paidAt: nowMs,
        providerChargeId: charge.id,
      })
      .where(eq(orders.id, orderId));

    await provisionAfterPaidOrder(db, c.env, orderId, { now });

    runInWaitUntil(
      c,
      sendMetaCapiEvent(
        c.env,
        {
          eventName: "Purchase",
          eventId: trackingEventId,
          eventSourceUrl,
          userData: {
            email: authUser.email,
            name: authUser.name,
            clientIpAddress: clientIp,
            clientUserAgent: userAgent,
            fbp,
            fbc,
          },
          customData: {
            currency: "BRL",
            value: BUMP_PRICE_CENTS / 100,
            contentIds: ["bump_only"],
          },
        },
        fetchImpl,
      ),
    );

    return c.json({
      orderId,
      status: "PAID",
    });
  });

  return routes;
}
