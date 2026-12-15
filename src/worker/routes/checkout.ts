import { and, desc, eq } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { createAuth, createSessionForUser, resolveAuthSecret } from "../auth";
import {
  createDb,
  type Database,
  entitlements,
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
import {
  isValidCpf,
  isValidFullName,
  normalizeCpf,
} from "../../shared/customer-validation";
import {
  buildInstallmentTable,
  computeAnnualEffectiveRatePct,
  MAX_CARD_INSTALLMENTS,
  MIN_INSTALLMENT_CENTS,
  resolveCardChargeTotalCents,
  resolveCardInstallmentMonthlyRatePct,
} from "../lib/installments";
import type { FetchLike } from "../lib/millionsend";
import { provisionAfterPaidOrder } from "../lib/provisioning";
import { runInWaitUntil, sendMetaCapiEvent } from "../lib/tracking-capi";
import {
  resolveGooglePurchaseEventName,
  sendGoogleConversionOnce,
} from "../lib/tracking-google";
import { verifyTurnstileToken } from "../lib/turnstile";
import {
  createWooviClient,
  type WooviClient,
  type WooviFrequency,
} from "../lib/woovi";
import { createIpRateLimitMiddleware } from "../middleware/rate-limit";
import type { AppBindings } from "../middleware/require-auth";

/**
 * Política de parcelamento no cartão (juros embutidos — tabela Price):
 * - 1x = à vista sem juros (`totalCents = baseAmountCents`).
 * - 2x..10x = fórmula Price com taxa mensal configurável via env
 *   `CARD_INSTALLMENT_MONTHLY_RATE_PCT` (default `2.99` % ao mês), arredondando
 *   cada parcela para cima ao centavo; `totalCents = parcela × n`.
 * - O cliente nunca informa o valor: `GET /api/checkout/installments?product=...&bump=0|1`
 *   e os POSTs de checkout sempre recomputam `totalCents` a partir do catálogo server-side
 *   e cobram `totalCents` com `passFeesToCustomer: false`.
 */
export const FRONT_PRICE_CENTS = 9700; // R$ 97,00
export const BUMP_PRICE_CENTS = 4700; // R$ 47,00
export const ORDER_OWNERSHIP_COOKIE = "ib_order";
export const SUBSCRIPTION_OWNERSHIP_COOKIE = "ib_sub";

export const PIX_AUTO_PLANS = {
  PRO_ANNUAL_297: {
    amountCents: 29700,
    orderKind: "OTO_PRO_ANNUAL",
    cycle: "ANNUALLY" as WooviFrequency,
    funnel: "FUNNEL_A",
    contentId: "pro_annual",
    description: "ImóvelBlindado 2027 — SaaS Pro Anual",
  },
  PRO_SEMI_197: {
    amountCents: 19700,
    orderKind: "DOWNSELL_PRO_SEMI",
    cycle: "SEMIANNUALLY" as WooviFrequency,
    funnel: "FUNNEL_A",
    contentId: "pro_semi",
    description: "ImóvelBlindado 2027 — SaaS Pro Semestral",
  },
  PRO_MONTHLY_39: {
    amountCents: 3900,
    orderKind: "DOWNSELL_PRO_MONTHLY",
    cycle: "MONTHLY" as WooviFrequency,
    funnel: "FUNNEL_A",
    contentId: "pro_monthly",
    description: "ImóvelBlindado 2027 — SaaS Pro Mensal",
  },
  SAAS_ANNUAL_397: {
    amountCents: 39700,
    orderKind: "SAAS_DIRECT",
    cycle: "ANNUALLY" as WooviFrequency,
    funnel: "FUNNEL_B",
    contentId: "saas_annual",
    description: "ImóvelBlindado 2027 — Plano Pro Anual",
  },
  SAAS_MONTHLY_49: {
    amountCents: 4900,
    orderKind: "SAAS_MONTHLY",
    cycle: "MONTHLY" as WooviFrequency,
    funnel: "FUNNEL_B",
    contentId: "saas_monthly",
    description: "ImóvelBlindado 2027 — Plano Pro Mensal",
  },
} as const;

export type PixAutoPlanKey = keyof typeof PIX_AUTO_PLANS;

const OTO_PLANS = {
  PRO_ANNUAL_297: {
    amountCents: 29700,
    orderKind: "OTO_PRO_ANNUAL",
    cycle: "ANNUALLY",
    maxInstallments: MAX_CARD_INSTALLMENTS,
    contentId: "pro_annual",
    description: "ImóvelBlindado 2027 — SaaS Pro Anual",
  },
  PRO_SEMI_197: {
    amountCents: 19700,
    orderKind: "DOWNSELL_PRO_SEMI",
    cycle: "SEMIANNUALLY",
    maxInstallments: MAX_CARD_INSTALLMENTS,
    contentId: "pro_semi",
    description: "ImóvelBlindado 2027 — SaaS Pro Semestral",
  },
  PRO_MONTHLY_39: {
    amountCents: 3900,
    orderKind: "DOWNSELL_PRO_MONTHLY",
    cycle: "MONTHLY",
    maxInstallments: MAX_CARD_INSTALLMENTS,
    contentId: "pro_monthly",
    description: "ImóvelBlindado 2027 — SaaS Pro Mensal",
  },
} as const;

export type OtoPlanKey = keyof typeof OTO_PLANS;

export const SAAS_PLANS = {
  SAAS_ANNUAL_397: {
    amountCents: 39700,
    orderKind: "SAAS_DIRECT",
    orderKindWithBump: "SAAS_ANNUAL_PLUS_BUMP",
    cycle: "ANNUALLY" as const,
    maxInstallments: MAX_CARD_INSTALLMENTS,
    allowsPix: true,
    contentId: "saas_annual",
    description: "ImóvelBlindado 2027 — Plano Pro Anual",
    descriptionWithBump: "ImóvelBlindado 2027 — Plano Pro Anual + Kit Blindagem",
  },
  SAAS_MONTHLY_49: {
    amountCents: 4900,
    orderKind: "SAAS_MONTHLY",
    orderKindWithBump: "SAAS_MONTHLY_PLUS_BUMP",
    cycle: "MONTHLY" as const,
    maxInstallments: MAX_CARD_INSTALLMENTS,
    allowsPix: false,
    contentId: "saas_monthly",
    description: "ImóvelBlindado 2027 — Plano Pro Mensal",
    descriptionWithBump: "ImóvelBlindado 2027 — Plano Pro Mensal + Kit Blindagem",
  },
} as const;

export type SaasPlanKey = keyof typeof SAAS_PLANS;

/**
 * Catálogo server-side de produtos/planos elegíveis para consulta de parcelamento
 * em `GET /api/checkout/installments?product=<chave>&bump=0|1`.
 */
export const CHECKOUT_INSTALLMENT_CATALOG = {
  FRONT: {
    baseAmountCents: FRONT_PRICE_CENTS,
    allowsBump: true,
    maxInstallments: MAX_CARD_INSTALLMENTS,
  },
  FRONT_LITE: {
    baseAmountCents: FRONT_PRICE_CENTS,
    allowsBump: true,
    maxInstallments: MAX_CARD_INSTALLMENTS,
  },
  PRO_ANNUAL_297: {
    baseAmountCents: OTO_PLANS.PRO_ANNUAL_297.amountCents,
    allowsBump: false,
    maxInstallments: OTO_PLANS.PRO_ANNUAL_297.maxInstallments,
  },
  PRO_SEMI_197: {
    baseAmountCents: OTO_PLANS.PRO_SEMI_197.amountCents,
    allowsBump: false,
    maxInstallments: OTO_PLANS.PRO_SEMI_197.maxInstallments,
  },
  PRO_MONTHLY_39: {
    baseAmountCents: OTO_PLANS.PRO_MONTHLY_39.amountCents,
    allowsBump: false,
    maxInstallments: OTO_PLANS.PRO_MONTHLY_39.maxInstallments,
  },
  SAAS_ANNUAL_397: {
    baseAmountCents: SAAS_PLANS.SAAS_ANNUAL_397.amountCents,
    allowsBump: true,
    maxInstallments: SAAS_PLANS.SAAS_ANNUAL_397.maxInstallments,
  },
  SAAS_MONTHLY_49: {
    baseAmountCents: SAAS_PLANS.SAAS_MONTHLY_49.amountCents,
    allowsBump: true,
    maxInstallments: SAAS_PLANS.SAAS_MONTHLY_49.maxInstallments,
  },
  BUMP: {
    baseAmountCents: BUMP_PRICE_CENTS,
    allowsBump: false,
    maxInstallments: 1,
  },
  BUMP_ONLY: {
    baseAmountCents: BUMP_PRICE_CENTS,
    allowsBump: false,
    maxInstallments: 1,
  },
} as const;

export type CheckoutInstallmentProductKey =
  keyof typeof CHECKOUT_INSTALLMENT_CATALOG;

export interface CheckoutRouteDeps {
  createAbacatePay?: (env: Env) => AbacatePayClient;
  createWoovi?: (env: Env) => WooviClient;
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

async function buildSignedSubCookie(
  env: Env,
  subscriptionId: string,
): Promise<string> {
  const secret = resolveAuthSecret(env);
  const sig = await hmacSha256Base64(`ib_sub:${subscriptionId}`, secret);
  const value = encodeURIComponent(`${subscriptionId}.${sig}`);
  const isHttps = (env.BETTER_AUTH_URL ?? "").startsWith("https://");
  const attrs = [
    `${SUBSCRIPTION_OWNERSHIP_COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=86400",
    ...(isHttps ? ["Secure"] : []),
  ];
  return attrs.join("; ");
}

async function verifySignedSubCookie(
  env: Env,
  cookieHeader: string | null,
  expectedSubscriptionId: string,
): Promise<boolean> {
  const cookies = parseCookieMap(cookieHeader);
  const raw = cookies.get(SUBSCRIPTION_OWNERSHIP_COOKIE);
  if (!raw) return false;
  const dotIdx = raw.indexOf(".");
  if (dotIdx <= 0) return false;
  const cookieSubId = raw.slice(0, dotIdx);
  const providedSig = raw.slice(dotIdx + 1);
  if (cookieSubId !== expectedSubscriptionId || !providedSig) return false;

  const secret = resolveAuthSecret(env);
  const expectedSig = await hmacSha256Base64(
    `ib_sub:${expectedSubscriptionId}`,
    secret,
  );
  return timingSafeEqual(providedSig, expectedSig);
}

async function resolveOptionalSessionUser(
  env: Env,
  headers: Headers,
): Promise<{ id: string; email: string; name: string } | null> {
  const cookieHeader = headers.get("cookie");
  if (!cookieHeader) return null;
  try {
    const auth = createAuth(env);
    const result = await auth.api.getSession({ headers });
    if (result?.user?.id) {
      return {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
      };
    }
  } catch {
    // Sessão ausente ou inválida -> segue fluxo anônimo
  }
  return null;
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
  const makeWoovi =
    deps.createWoovi ?? ((env: Env) => createWooviClient(env, deps.fetchImpl));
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
  // GET /api/checkout/installments?product=<chave>&bump=0|1
  // -------------------------------------------------------------------------
  routes.get("/api/checkout/installments", (c) => {
    const productParam = c.req.query("product")?.trim().toUpperCase() ?? "";
    const bumpParam = c.req.query("bump")?.trim().toLowerCase();

    const issues: string[] = [];
    if (!productParam || !(productParam in CHECKOUT_INSTALLMENT_CATALOG)) {
      issues.push(
        `product deve ser um de: ${Object.keys(CHECKOUT_INSTALLMENT_CATALOG).join(", ")}`,
      );
    }

    let includeBump = false;
    if (bumpParam !== undefined && bumpParam !== "") {
      if (bumpParam === "1" || bumpParam === "true") {
        includeBump = true;
      } else if (bumpParam === "0" || bumpParam === "false") {
        includeBump = false;
      } else {
        issues.push("bump deve ser 0 ou 1");
      }
    }

    if (issues.length > 0) {
      return c.json({ code: "VALIDATION_ERROR", issues }, 400);
    }

    const productKey = productParam as CheckoutInstallmentProductKey;
    const item = CHECKOUT_INSTALLMENT_CATALOG[productKey];
    if (includeBump && !item.allowsBump) {
      return c.json(
        {
          code: "VALIDATION_ERROR",
          issues: [`product ${productKey} não aceita bump=1`],
        },
        400,
      );
    }

    const baseAmountCents =
      item.baseAmountCents + (includeBump ? BUMP_PRICE_CENTS : 0);
    const monthlyRatePct = resolveCardInstallmentMonthlyRatePct(c.env);
    const annualRatePct = computeAnnualEffectiveRatePct(monthlyRatePct);
    const options = buildInstallmentTable(
      baseAmountCents,
      item.maxInstallments,
      monthlyRatePct,
    );
    const effectiveMaxInstallments =
      options.length > 0 ? options[options.length - 1]!.installments : 1;

    return c.json({
      product: productKey,
      bump: includeBump,
      baseAmountCents,
      maxInstallments: effectiveMaxInstallments,
      monthlyRatePct,
      annualRatePct,
      options,
    });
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
      installments > MAX_CARD_INSTALLMENTS
    ) {
      issues.push(
        `installments deve ser inteiro entre 1 e ${MAX_CARD_INSTALLMENTS}`,
      );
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
    const customerTaxIdRaw =
      typeof customerRaw?.taxId === "string" ? customerRaw.taxId.trim() : "";
    const customerTaxId = normalizeCpf(customerTaxIdRaw);

    if (!customerName) {
      issues.push("customer.name é obrigatório");
    } else if (!isValidFullName(customerName)) {
      issues.push("customer.name deve conter nome completo (nome e sobrenome)");
    }
    if (!customerEmail || !customerEmail.includes("@")) {
      issues.push("customer.email inválido");
    }
    if (!customerTaxIdRaw || !isValidCpf(customerTaxId)) {
      issues.push("customer.taxId deve ser um CPF válido");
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
    const baseAmountCents =
      FRONT_PRICE_CENTS + (includeBump ? BUMP_PRICE_CENTS : 0);
    const monthlyRatePct = resolveCardInstallmentMonthlyRatePct(c.env);
    const cardTotalCents =
      validPaymentMethod === "CARD"
        ? resolveCardChargeTotalCents(baseAmountCents, installments, monthlyRatePct)
        : baseAmountCents;
    if (cardTotalCents === null) {
      return c.json(
        {
          code: "VALIDATION_ERROR",
          issues: [
            `installments: parcela mínima de R$ ${MIN_INSTALLMENT_CENTS / 100},00 por parcela`,
          ],
        },
        400,
      );
    }
    const amountCents = cardTotalCents;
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
    const gclid =
      (typeof body.gclid === "string" ? body.gclid.trim() : null) ||
      quizRow?.gclid ||
      cookies.get("ib_gclid") ||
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
      gclid,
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
        passFeesToCustomer: false,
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

        if (gclid) {
          runInWaitUntil(
            c,
            sendGoogleConversionOnce(
              db,
              c.env,
              {
                eventName: resolveGooglePurchaseEventName(orderKind),
                claimKey: `order:${orderId}`,
                gclid,
                conversionTimeMs: nowMs,
                conversionValue: amountCents / 100,
                orderId,
                userData: {
                  email: customerEmail,
                  phone: customerPhone,
                },
              },
              fetchImpl,
              nowMs,
            ),
          );
        }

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

    const paidNextStep =
      order.funnel === "FUNNEL_B"
        ? autoLogin
          ? "APP"
          : "CHECK_EMAIL"
        : autoLogin
          ? "OTO"
          : "CHECK_EMAIL";

    return c.json({
      orderId: order.id,
      status: order.status,
      nextStep: order.status === "PAID" ? paidNextStep : null,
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
          `installments deve ser inteiro entre 1 e ${planConfig.maxInstallments}`,
        );
      }
    }

    const otoCustomerRaw =
      body.customer &&
      typeof body.customer === "object" &&
      !Array.isArray(body.customer)
        ? (body.customer as Record<string, unknown>)
        : undefined;
    const otoCustomerName =
      typeof otoCustomerRaw?.name === "string"
        ? otoCustomerRaw.name.trim()
        : "";
    const otoCustomerTaxIdRaw =
      typeof otoCustomerRaw?.taxId === "string"
        ? otoCustomerRaw.taxId.trim()
        : "";
    const otoCustomerTaxId = otoCustomerTaxIdRaw
      ? normalizeCpf(otoCustomerTaxIdRaw)
      : undefined;

    // Quando o OTO recebe dados de cliente (criação/atualização de pagador na AbacatePay),
    // exige nome completo (mín. 2 palavras) e CPF válido com dígitos verificadores.
    if (otoCustomerRaw) {
      if (!otoCustomerName) {
        issues.push("customer.name é obrigatório");
      } else if (!isValidFullName(otoCustomerName)) {
        issues.push("customer.name deve conter nome completo (nome e sobrenome)");
      }
      if (!otoCustomerTaxIdRaw || !isValidCpf(otoCustomerTaxIdRaw)) {
        issues.push("customer.taxId deve ser um CPF válido");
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
    const gclid =
      (typeof body.gclid === "string" ? body.gclid.trim() : null) ||
      cookies.get("ib_gclid") ||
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
    const monthlyRatePct = resolveCardInstallmentMonthlyRatePct(c.env);
    const resolvedChargeCents =
      paymentMethod === "PIX"
        ? planConfig.amountCents
        : resolveCardChargeTotalCents(
            planConfig.amountCents,
            installments,
            monthlyRatePct,
          );
    if (resolvedChargeCents === null) {
      return c.json(
        {
          code: "VALIDATION_ERROR",
          issues: [
            `installments: parcela mínima de R$ ${MIN_INSTALLMENT_CENTS / 100},00 por parcela`,
          ],
        },
        400,
      );
    }
    const chargedAmountCents = resolvedChargeCents;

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
      amountCents: chargedAmountCents,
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
      gclid,
      clientIpAddress: clientIp ?? null,
      clientUserAgent: userAgent ?? null,
      eventSourceUrl,
      createdAt: nowMs,
      paidAt: null,
    });

    const abacatePay = makeAbacatePay(c.env);

    const otoPayerName = otoCustomerName || authUser.name || authUser.email;

    if (paymentMethod === "PIX") {
      const pix = await abacatePay.createPixCharge({
        amountCents: planConfig.amountCents,
        description: planConfig.description,
        expiresInSeconds: 900,
        externalId: orderId,
        customer: {
          name: otoPayerName,
          email: authUser.email,
          ...(otoCustomerTaxId ? { taxId: otoCustomerTaxId } : {}),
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
        amountCents: chargedAmountCents,
        cardToken: plainCardToken,
        installmentCount: installments,
        passFeesToCustomer: false,
        customer: {
          name: otoPayerName,
          email: authUser.email,
          ...(otoCustomerTaxId ? { taxId: otoCustomerTaxId } : {}),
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
        amountCents: chargedAmountCents,
        token: cardSingleUseToken,
        installmentCount: installments,
        passFeesToCustomer: false,
        customer: {
          name: otoPayerName,
          email: authUser.email,
          ...(otoCustomerTaxId ? { taxId: otoCustomerTaxId } : {}),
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
      const nextStatus = charge.status === "FAILED" ? "FAILED" : "PENDING";
      await db
        .update(orders)
        .set({
          status: nextStatus,
          providerChargeId: charge.id,
        })
        .where(eq(orders.id, orderId));

      if (nextStatus === "PENDING") {
        const orderCookie = await buildSignedOrderCookie(c.env, orderId);
        c.header("Set-Cookie", orderCookie, { append: true });
      }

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
            value: chargedAmountCents / 100,
            contentIds: [planConfig.contentId],
          },
        },
        fetchImpl,
      ),
    );

    if (gclid) {
      runInWaitUntil(
        c,
        sendGoogleConversionOnce(
          db,
          c.env,
          {
            eventName: "Purchase_Pro",
            claimKey: `order:${orderId}`,
            gclid,
            conversionTimeMs: nowMs,
            conversionValue: chargedAmountCents / 100,
            orderId,
            userData: {
              email: authUser.email,
            },
          },
          fetchImpl,
          nowMs,
        ),
      );
    }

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
    const gclid =
      (typeof body.gclid === "string" ? body.gclid.trim() : null) ||
      cookies.get("ib_gclid") ||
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
      gclid,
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
      const nextStatus = charge.status === "FAILED" ? "FAILED" : "PENDING";
      await db
        .update(orders)
        .set({
          status: nextStatus,
          providerChargeId: charge.id,
        })
        .where(eq(orders.id, orderId));

      if (nextStatus === "PENDING") {
        const orderCookie = await buildSignedOrderCookie(c.env, orderId);
        c.header("Set-Cookie", orderCookie, { append: true });
      }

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

  // -------------------------------------------------------------------------
  // POST /api/checkout/pix-auto (IB-024 — Woovi Pix Automático; com ou sem sessão)
  // -------------------------------------------------------------------------
  routes.post("/api/checkout/pix-auto", async (c) => {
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
    const planKey = body.plan as PixAutoPlanKey;
    if (typeof planKey !== "string" || !(planKey in PIX_AUTO_PLANS)) {
      issues.push(
        "plan deve ser PRO_ANNUAL_297, PRO_SEMI_197, PRO_MONTHLY_39, SAAS_ANNUAL_397 ou SAAS_MONTHLY_49",
      );
    }

    const customerRaw = body.customer as Record<string, unknown> | undefined;
    const customerName =
      typeof customerRaw?.name === "string" ? customerRaw.name.trim() : "";
    const customerEmail =
      typeof customerRaw?.email === "string"
        ? customerRaw.email.trim().toLowerCase()
        : "";
    const customerTaxId =
      typeof customerRaw?.taxId === "string"
        ? customerRaw.taxId.replace(/\D/g, "")
        : "";
    const customerPhone =
      typeof customerRaw?.phone === "string"
        ? customerRaw.phone.replace(/\D/g, "")
        : "";

    if (!customerName) {
      issues.push("customer.name é obrigatório");
    } else if (!isValidFullName(customerName)) {
      issues.push("customer.name deve conter nome completo (nome e sobrenome)");
    }
    if (!customerEmail || !customerEmail.includes("@")) {
      issues.push("customer.email inválido");
    }
    if (!isValidCpf(customerTaxId)) {
      issues.push("customer.taxId deve ser um CPF válido");
    }
    // Telefone opcional (padrão do checkout: nome, CPF e e-mail); se enviado, precisa ser válido.
    if (
      customerPhone.length > 0 &&
      (customerPhone.length < 10 || customerPhone.length > 13)
    ) {
      issues.push("customer.phone inválido");
    }

    const addressRaw = body.address as Record<string, unknown> | undefined;
    const zipcode =
      typeof addressRaw?.zipcode === "string"
        ? addressRaw.zipcode.replace(/\D/g, "")
        : "";
    const street =
      typeof addressRaw?.street === "string" ? addressRaw.street.trim() : "";
    const number =
      typeof addressRaw?.number === "string" ? addressRaw.number.trim() : "";
    const complement =
      typeof addressRaw?.complement === "string" && addressRaw.complement.trim()
        ? addressRaw.complement.trim()
        : undefined;
    const neighborhood =
      typeof addressRaw?.neighborhood === "string"
        ? addressRaw.neighborhood.trim()
        : "";
    const city =
      typeof addressRaw?.city === "string" ? addressRaw.city.trim() : "";
    const state =
      typeof addressRaw?.state === "string"
        ? addressRaw.state.trim().toUpperCase()
        : "";

    if (zipcode.length !== 8) issues.push("address.zipcode deve ter 8 dígitos");
    if (!street) issues.push("address.street é obrigatório");
    if (!number) issues.push("address.number é obrigatório");
    if (!neighborhood) issues.push("address.neighborhood é obrigatório");
    if (!city) issues.push("address.city é obrigatório");
    if (!/^[A-Z]{2}$/.test(state)) {
      issues.push("address.state deve ser UF de 2 letras");
    }

    if (issues.length > 0) {
      return c.json({ code: "VALIDATION_ERROR", issues }, 400);
    }

    const db = createDb(c.env.DB);
    const nowMs = now();
    const sessionUser = await resolveOptionalSessionUser(
      c.env,
      c.req.raw.headers,
    );

    const idempotencyKey =
      c.req.header("idempotency-key")?.trim() ||
      (typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()) ||
      crypto.randomUUID();

    const existingSub = (
      await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.idempotencyKey, idempotencyKey))
        .limit(1)
    )[0];

    if (existingSub) {
      const ownsByCookie = await verifySignedSubCookie(
        c.env,
        c.req.raw.headers.get("cookie"),
        existingSub.id,
      );
      const ownsBySession = Boolean(
        sessionUser && existingSub.userId && existingSub.userId === sessionUser.id,
      );
      if (!ownsByCookie && !ownsBySession) {
        return c.json({ code: "IDEMPOTENCY_KEY_CONFLICT" }, 409);
      }
      return c.json({
        subscriptionId: existingSub.id,
        status: existingSub.status,
        brCode: existingSub.brCode ?? undefined,
        qrCodeImageUrl: existingSub.qrCodeImageUrl ?? undefined,
        paymentLinkUrl: existingSub.paymentLinkUrl ?? undefined,
        trackingEventId: existingSub.trackingEventId ?? existingSub.id,
      });
    }

    const planConfig = PIX_AUTO_PLANS[planKey];
    const subscriptionId = crypto.randomUUID();
    const trackingEventId = crypto.randomUUID();

    const cookies = parseCookieMap(c.req.raw.headers.get("cookie"));
    const tracking =
      body.tracking && typeof body.tracking === "object" && !Array.isArray(body.tracking)
        ? (body.tracking as Record<string, unknown>)
        : {};
    const pickStr = (...vals: unknown[]): string | null => {
      for (const v of vals) {
        if (typeof v === "string" && v.trim()) return v.trim();
      }
      return null;
    };

    const utmSource = pickStr(tracking.utmSource, tracking.utm_source);
    const utmMedium = pickStr(tracking.utmMedium, tracking.utm_medium);
    const utmCampaign = pickStr(tracking.utmCampaign, tracking.utm_campaign);
    const utmContent = pickStr(tracking.utmContent, tracking.utm_content);
    const utmTerm = pickStr(tracking.utmTerm, tracking.utm_term);
    const fbp = pickStr(tracking.fbp, body.fbp, cookies.get("_fbp"));
    const fbc = pickStr(tracking.fbc, body.fbc, cookies.get("_fbc"));
    const gclid = pickStr(tracking.gclid, body.gclid, cookies.get("ib_gclid"));
    const eventSourceUrl = pickStr(
      tracking.eventSourceUrl,
      body.eventSourceUrl,
      c.req.header("referer"),
    );

    const woovi = makeWoovi(c.env);
    const created = await woovi.createPixAutoSubscription({
      correlationId: subscriptionId,
      amountCents: planConfig.amountCents,
      frequency: planConfig.cycle,
      comment: planConfig.description,
      customer: {
        name: customerName,
        email: customerEmail,
        taxId: customerTaxId,
        ...(customerPhone ? { phone: customerPhone } : {}),
        address: {
          zipcode,
          street,
          number,
          ...(complement ? { complement } : {}),
          neighborhood,
          city,
          state,
        },
      },
    });

    await db.insert(subscriptions).values({
      id: subscriptionId,
      userId: sessionUser?.id ?? null,
      provider: "WOOVI",
      providerSubId: created.providerSubId,
      paymentMethodId: null,
      billingMethod: "WOOVI_PIX_AUTO",
      cycle: planConfig.cycle,
      planKey,
      status: "PENDING_APPROVAL",
      autoRenew: 0,
      amountCents: planConfig.amountCents,
      renewalNoticeSentAt: null,
      renewalAttempts: 0,
      nextRetryAt: null,
      currentPeriodEnd: 0,
      idempotencyKey,
      trackingEventId,
      customerName,
      customerEmail,
      customerPhone: customerPhone || null,
      utmSource,
      utmMedium,
      utmCampaign,
      utmContent,
      utmTerm,
      fbp,
      fbc,
      gclid,
      clientIpAddress: clientIp ?? null,
      clientUserAgent: userAgent ?? null,
      eventSourceUrl,
      brCode: created.brCode ?? null,
      qrCodeImageUrl: created.qrCodeImageUrl ?? null,
      paymentLinkUrl: created.paymentLinkUrl ?? null,
      createdAt: nowMs,
      updatedAt: nowMs,
    });

    c.header("Set-Cookie", await buildSignedSubCookie(c.env, subscriptionId), {
      append: true,
    });

    return c.json({
      subscriptionId,
      status: "PENDING_APPROVAL" as const,
      brCode: created.brCode,
      qrCodeImageUrl: created.qrCodeImageUrl,
      paymentLinkUrl: created.paymentLinkUrl,
      trackingEventId,
    });
  });

  // -------------------------------------------------------------------------
  // GET /api/subscriptions/:id/status (IB-024 — Polling Pix Auto + Auto-login seguro)
  // -------------------------------------------------------------------------
  routes.get("/api/subscriptions/:id/status", async (c) => {
    const subscriptionId = c.req.param("id");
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

    const hasValidSubCookie = await verifySignedSubCookie(
      c.env,
      c.req.raw.headers.get("cookie"),
      subscriptionId,
    );
    const sessionUser = hasValidSubCookie
      ? null
      : await resolveOptionalSessionUser(c.env, c.req.raw.headers);
    const ownsBySession = Boolean(
      sessionUser && sub.userId && sessionUser.id === sub.userId,
    );

    if (!hasValidSubCookie && !ownsBySession) {
      return c.json({ code: "FORBIDDEN" }, 403);
    }

    let proExpiresAt: number | null = null;
    if (sub.userId) {
      const ent = (
        await db
          .select({ proExpiresAt: entitlements.proExpiresAt })
          .from(entitlements)
          .where(eq(entitlements.userId, sub.userId))
          .limit(1)
      )[0];
      proExpiresAt = ent?.proExpiresAt ?? null;
    }

    const nowMs = now();
    // `current_period_end > 0` só é gravado pelo webhook de cobrança paga desta
    // assinatura (COBR_COMPLETED) — evita tratar um PRO pré-existente como pago.
    const paid = sub.currentPeriodEnd > 0;
    const isPaidActive = paid && proExpiresAt !== null && proExpiresAt > nowMs;

    // Anti-takeover (mesma regra do polling Pix do front):
    // só emite sessão automática se a conta foi CRIADA por este fluxo.
    let autoLogin = false;
    if (isPaidActive && sub.userId && hasValidSubCookie) {
      const freshAccount = await orderOwnsFreshAccount(db, {
        userId: sub.userId,
        createdAt: sub.createdAt,
      });
      if (freshAccount) {
        autoLogin = true;
        const createdSession = await createSessionForUser(c.env, sub.userId, {
          ipAddress: getClientIp(c.req.raw.headers),
          userAgent: c.req.header("user-agent") ?? undefined,
        });
        c.header("Set-Cookie", createdSession.setCookie, { append: true });
      }
    }

    const normalizedStatus:
      | "PENDING_APPROVAL"
      | "ACTIVE"
      | "REJECTED"
      | "CANCELLED" =
      sub.status === "ACTIVE" ||
      sub.status === "REJECTED" ||
      sub.status === "CANCELLED"
        ? sub.status
        : sub.status === "EXPIRED"
          ? "CANCELLED"
          : "PENDING_APPROVAL";

    let latestOrderId: string | null = null;
    if (sub.userId && isPaidActive) {
      const latestOrder = (
        await db
          .select({ id: orders.id })
          .from(orders)
          .where(
            and(
              eq(orders.userId, sub.userId),
              eq(orders.provider, "WOOVI"),
              eq(orders.status, "PAID"),
            ),
          )
          .orderBy(desc(orders.paidAt), desc(orders.createdAt))
          .limit(1)
      )[0];
      latestOrderId = latestOrder?.id ?? null;
    }

    return c.json({
      subscriptionId: sub.id,
      orderId: latestOrderId,
      status: normalizedStatus,
      paid: isPaidActive,
      proExpiresAt,
      autoLogin,
    });
  });

  // -------------------------------------------------------------------------
  // POST /api/checkout/saas (IB-026 — Funil B: SAAS_ANNUAL_397 | SAAS_MONTHLY_49 + bump)
  // -------------------------------------------------------------------------
  routes.post("/api/checkout/saas", async (c) => {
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
    const planKey = body.plan as SaasPlanKey;
    if (typeof planKey !== "string" || !(planKey in SAAS_PLANS)) {
      issues.push("plan deve ser SAAS_ANNUAL_397 ou SAAS_MONTHLY_49");
    }

    const rawMethod = body.method ?? body.paymentMethod;
    if (rawMethod !== "CARD" && rawMethod !== "PIX") {
      issues.push("method deve ser CARD ou PIX");
    }

    const planConfig = planKey in SAAS_PLANS ? SAAS_PLANS[planKey] : undefined;
    if (planConfig && rawMethod === "PIX" && !planConfig.allowsPix) {
      issues.push(
        "Plano mensal não aceita Pix avulso; utilize CARD ou /api/checkout/pix-auto",
      );
    }

    const includeBump = body.bump === true || body.includeBump === true;
    const cardObj =
      body.card && typeof body.card === "object" && !Array.isArray(body.card)
        ? (body.card as Record<string, unknown>)
        : undefined;

    const installmentsRaw =
      cardObj?.installments ?? body.installments ?? 1;
    const installments = rawMethod === "PIX" ? 1 : Number(installmentsRaw);
    if (planConfig) {
      if (
        !Number.isInteger(installments) ||
        installments < 1 ||
        installments > planConfig.maxInstallments
      ) {
        issues.push(
          `installments deve ser inteiro entre 1 e ${planConfig.maxInstallments}`,
        );
      }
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
    const customerTaxIdRaw =
      typeof customerRaw?.taxId === "string" ? customerRaw.taxId.trim() : "";
    const customerTaxId = normalizeCpf(customerTaxIdRaw);

    if (!customerName) {
      issues.push("customer.name é obrigatório");
    } else if (!isValidFullName(customerName)) {
      issues.push("customer.name deve conter nome completo (nome e sobrenome)");
    }
    if (!customerEmail || !customerEmail.includes("@")) {
      issues.push("customer.email inválido");
    }
    if (!customerTaxIdRaw || !isValidCpf(customerTaxId)) {
      issues.push("customer.taxId deve ser um CPF válido");
    }

    const cardSingleUseToken = (
      (typeof cardObj?.cardToken === "string" ? cardObj.cardToken : "") ||
      (typeof cardObj?.token === "string" ? cardObj.token : "") ||
      (typeof body.cardSingleUseToken === "string"
        ? body.cardSingleUseToken
        : "")
    ).trim();

    if (rawMethod === "CARD" && !cardSingleUseToken) {
      issues.push("card.cardToken (ou cardSingleUseToken) é obrigatório para CARD");
    }

    if (issues.length > 0 || !planConfig) {
      return c.json({ code: "VALIDATION_ERROR", issues }, 400);
    }

    const validPaymentMethod: "CARD" | "PIX" =
      rawMethod === "CARD" ? "CARD" : "PIX";

    const db = createDb(c.env.DB);
    const nowMs = now();
    const idempotencyKey =
      c.req.header("idempotency-key")?.trim() ||
      (typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()) ||
      crypto.randomUUID();

    // Idempotência (mesma regra anti-takeover do checkout Front)
    const existingOrder = (
      await db
        .select()
        .from(orders)
        .where(eq(orders.idempotencyKey, idempotencyKey))
        .limit(1)
    )[0];

    if (existingOrder) {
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
          nextStep: autoLogin ? "APP" : "CHECK_EMAIL",
          autoLogin,
          trackingEventId: existingOrder.trackingEventId,
        });
      }
      return c.json({
        orderId: existingOrder.id,
        status: existingOrder.status,
        nextStep: null,
        trackingEventId: existingOrder.trackingEventId,
      });
    }

    // Cálculo estritamente server-side (juros embutidos Price no cartão para 2x..10x)
    const baseAmountCents =
      planConfig.amountCents + (includeBump ? BUMP_PRICE_CENTS : 0);
    const monthlyRatePct = resolveCardInstallmentMonthlyRatePct(c.env);
    const cardTotalCents =
      validPaymentMethod === "CARD"
        ? resolveCardChargeTotalCents(baseAmountCents, installments, monthlyRatePct)
        : baseAmountCents;
    if (cardTotalCents === null) {
      return c.json(
        {
          code: "VALIDATION_ERROR",
          issues: [
            `installments: parcela mínima de R$ ${MIN_INSTALLMENT_CENTS / 100},00 por parcela`,
          ],
        },
        400,
      );
    }
    const amountCents = cardTotalCents;
    const orderKind = includeBump
      ? planConfig.orderKindWithBump
      : planConfig.orderKind;
    const description = includeBump
      ? planConfig.descriptionWithBump
      : planConfig.description;
    const orderId = crypto.randomUUID();
    const trackingEventId = crypto.randomUUID();

    const cookies = parseCookieMap(c.req.raw.headers.get("cookie"));
    const bodyLeadId =
      (typeof body.leadId === "string" && body.leadId.trim()) ||
      (typeof body.quizSessionId === "string" && body.quizSessionId.trim()) ||
      null;
    const leadSessionId =
      bodyLeadId ||
      cookies.get("ib_lead")?.trim() ||
      cookies.get("ib_quiz")?.trim() ||
      null;

    let leadRow: typeof quizSessions.$inferSelect | undefined;
    if (leadSessionId) {
      leadRow = (
        await db
          .select()
          .from(quizSessions)
          .where(eq(quizSessions.id, leadSessionId))
          .limit(1)
      )[0];
      if (
        leadRow &&
        !bodyLeadId &&
        leadRow.email &&
        leadRow.email.trim().toLowerCase() !== customerEmail
      ) {
        leadRow = undefined;
      }
    }

    const tracking =
      body.tracking &&
      typeof body.tracking === "object" &&
      !Array.isArray(body.tracking)
        ? (body.tracking as Record<string, unknown>)
        : {};
    const pickStr = (...vals: unknown[]): string | null => {
      for (const v of vals) {
        if (typeof v === "string" && v.trim()) return v.trim();
      }
      return null;
    };

    const utmSource = pickStr(
      tracking.utm_source,
      tracking.utmSource,
      leadRow?.utmSource,
    );
    const utmMedium = pickStr(
      tracking.utm_medium,
      tracking.utmMedium,
      leadRow?.utmMedium,
    );
    const utmCampaign = pickStr(
      tracking.utm_campaign,
      tracking.utmCampaign,
      leadRow?.utmCampaign,
    );
    const utmContent = pickStr(
      tracking.utm_content,
      tracking.utmContent,
      leadRow?.utmContent,
    );
    const utmTerm = pickStr(
      tracking.utm_term,
      tracking.utmTerm,
      leadRow?.utmTerm,
    );
    const fbp = pickStr(
      tracking.fbp,
      body.fbp,
      leadRow?.fbp,
      cookies.get("_fbp"),
    );
    const fbc = pickStr(
      tracking.fbc,
      body.fbc,
      leadRow?.fbc,
      cookies.get("_fbc"),
    );
    const gclid = pickStr(
      tracking.gclid,
      body.gclid,
      leadRow?.gclid,
      cookies.get("ib_gclid"),
    );
    const eventSourceUrl = pickStr(
      tracking.eventSourceUrl,
      body.eventSourceUrl,
      c.req.header("referer"),
    );

    await db.insert(orders).values({
      id: orderId,
      userId: null,
      quizSessionId: leadRow ? leadRow.id : null,
      funnel: "FUNNEL_B",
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
      utmSource,
      utmMedium,
      utmCampaign,
      utmContent,
      utmTerm,
      fbp,
      fbc,
      gclid,
      clientIpAddress: clientIp ?? null,
      clientUserAgent: userAgent ?? null,
      eventSourceUrl,
      createdAt: nowMs,
      paidAt: null,
    });

    const abacatePay = makeAbacatePay(c.env);

    // Cookie assinado de posse do pedido (polling Pix e replay idempotente)
    c.header("Set-Cookie", await buildSignedOrderCookie(c.env, orderId), {
      append: true,
    });

    if (validPaymentMethod === "CARD") {
      const encKey = resolveEncryptionKey(c.env);
      const charge = await abacatePay.createCardCharge({
        amountCents,
        token: cardSingleUseToken,
        installmentCount: installments,
        passFeesToCustomer: false,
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
          plan: planKey,
          ...(leadRow ? { leadId: leadRow.id } : {}),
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

        let savedPmId: string | null = null;
        if (charge.cardToken) {
          savedPmId = crypto.randomUUID();
          const encrypted = await encryptCardToken(charge.cardToken, encKey);
          await db.insert(paymentMethods).values({
            id: savedPmId,
            userId: provisioned.userId,
            provider: "ABACATEPAY",
            encryptedCardToken: encrypted,
            brand: charge.brand ?? null,
            last4: charge.last4 ?? null,
            createdAt: nowMs,
          });
        }

        // Assinatura CARD_TOKEN_CRON (renovada pelo cron IB-025 usando apenas o valor do plano, sem o bump)
        if (provisioned.proExpiresAt !== null) {
          const subscriptionId = crypto.randomUUID();
          await db.insert(subscriptions).values({
            id: subscriptionId,
            userId: provisioned.userId,
            provider: "ABACATEPAY",
            providerSubId: `cardtoken:${subscriptionId}`,
            paymentMethodId: savedPmId,
            billingMethod: "CARD_TOKEN_CRON",
            cycle: planConfig.cycle,
            planKey,
            status: "ACTIVE",
            autoRenew: savedPmId ? 1 : 0,
            amountCents: planConfig.amountCents,
            renewalNoticeSentAt: null,
            renewalAttempts: 0,
            nextRetryAt: null,
            currentPeriodEnd: provisioned.proExpiresAt,
            createdAt: nowMs,
            updatedAt: nowMs,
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
                contentIds: includeBump
                  ? [planConfig.contentId, "bump_kit"]
                  : [planConfig.contentId],
              },
            },
            fetchImpl,
          ),
        );

        if (gclid) {
          runInWaitUntil(
            c,
            sendGoogleConversionOnce(
              db,
              c.env,
              {
                eventName: "Purchase_Pro",
                claimKey: `order:${orderId}`,
                gclid,
                conversionTimeMs: nowMs,
                conversionValue: amountCents / 100,
                orderId,
                userData: {
                  email: customerEmail,
                  phone: customerPhone,
                },
              },
              fetchImpl,
              nowMs,
            ),
          );
        }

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
          nextStep: autoLogin ? "APP" : "CHECK_EMAIL",
          autoLogin,
          proExpiresAt: provisioned.proExpiresAt,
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

    // PIX avulso (somente SAAS_ANNUAL_397)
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
        plan: planKey,
        ...(leadRow ? { leadId: leadRow.id } : {}),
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
      pix: {
        brCode: pix.brCode,
        brCodeBase64: pix.brCodeBase64,
        expiresAt: pix.expiresAt,
      },
      nextStep: null,
      trackingEventId,
    });
  });

  return routes;
}
