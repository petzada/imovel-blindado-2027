import {
  type PropertyInput,
  type PropertyRentalType,
  runFullSimulation,
} from "@imovelblindado/tax-engine";
import { desc } from "drizzle-orm";
import { Hono } from "hono";
import { createDb, ipcaHistory, quizSessions } from "../db";
import type { Env } from "../env";
import type { FetchLike } from "../lib/millionsend";
import { runInWaitUntil, sendMetaCapiEvent } from "../lib/tracking-capi";
import { sendGoogleConversionOnce } from "../lib/tracking-google";
import { verifyTurnstileToken } from "../lib/turnstile";
import { createIpRateLimitMiddleware } from "../middleware/rate-limit";
import type { AppBindings } from "../middleware/require-auth";
import {
  FALLBACK_IPCA_CUMULATIVE_FACTOR,
  FALLBACK_IPCA_REFERENCE_MONTH,
} from "./cron-ipca";

export const EXPRESS_LEAD_COOKIE = "ib_lead";
export const GCLID_COOKIE = "ib_gclid";
const LEAD_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 dias
const GCLID_COOKIE_MAX_AGE_SECONDS = 90 * 24 * 60 * 60; // 90 dias
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const VALID_RENTAL_TYPES = new Set<PropertyRentalType>([
  "SHORT_STAY",
  "RESIDENTIAL_LONG",
  "COMMERCIAL",
]);

export interface ExpressRouteDeps {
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

function buildCookieHeader(
  env: Env,
  requestUrl: string,
  name: string,
  value: string,
  maxAgeSeconds: number,
  httpOnly: boolean,
): string {
  const isHttps =
    requestUrl.startsWith("https://") ||
    (env.BETTER_AUTH_URL ?? "").startsWith("https://");
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    ...(httpOnly ? ["HttpOnly"] : []),
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
    ...(isHttps ? ["Secure"] : []),
  ];
  return attrs.join("; ");
}

function getClientIp(headers: Headers): string | undefined {
  return (
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    undefined
  );
}

function pickStr(...values: unknown[]): string | null {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) {
      return v.trim().slice(0, 200);
    }
  }
  return null;
}

export function createExpressRoutes(deps: ExpressRouteDeps = {}) {
  const routes = new Hono<AppBindings>();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  const expressRateLimit = createIpRateLimitMiddleware(
    (env) => env.QUIZ_RATE_LIMITER,
    "express_lead",
  );
  routes.use("/api/express/*", expressRateLimit);

  // -------------------------------------------------------------------------
  // POST /api/express/lead (IB-026 — Captura Calculadora Express 60s /saas)
  // -------------------------------------------------------------------------
  routes.post("/api/express/lead", async (c) => {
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
    const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!rawEmail || !EMAIL_REGEX.test(rawEmail) || rawEmail.length > 180) {
      issues.push("email inválido");
    }

    const whatsapp = pickStr(body.whatsapp, body.phone);
    if (whatsapp && whatsapp.length > 30) {
      issues.push("whatsapp excede 30 caracteres");
    }

    const name = pickStr(body.name);
    if (name && name.length > 120) {
      issues.push("name excede 120 caracteres");
    }

    const inputsRaw = body.inputs;
    if (!inputsRaw || typeof inputsRaw !== "object" || Array.isArray(inputsRaw)) {
      issues.push("inputs é obrigatório e deve ser um objeto");
    }

    const inputsObj =
      inputsRaw && typeof inputsRaw === "object" && !Array.isArray(inputsRaw)
        ? (inputsRaw as Record<string, unknown>)
        : {};

    const monthlyRevenue = Number(inputsObj.monthlyRevenue);
    if (
      !Number.isFinite(monthlyRevenue) ||
      monthlyRevenue <= 0 ||
      monthlyRevenue > 10_000_000
    ) {
      issues.push("inputs.monthlyRevenue deve ser um número positivo");
    }

    let propertyCount = 0;
    if (typeof inputsObj.properties === "number") {
      propertyCount = Math.round(inputsObj.properties);
    } else if (Array.isArray(inputsObj.properties)) {
      propertyCount = inputsObj.properties.length;
    }
    if (!Number.isInteger(propertyCount) || propertyCount < 1 || propertyCount > 100) {
      issues.push("inputs.properties deve ser inteiro entre 1 e 100 (ou lista de imóveis)");
    }

    const rentalTypeRaw =
      typeof inputsObj.rentalType === "string" &&
      VALID_RENTAL_TYPES.has(inputsObj.rentalType as PropertyRentalType)
        ? (inputsObj.rentalType as PropertyRentalType)
        : "SHORT_STAY";

    const otherMonthlyIncome =
      inputsObj.otherMonthlyIncome !== undefined &&
      inputsObj.otherMonthlyIncome !== null &&
      Number.isFinite(Number(inputsObj.otherMonthlyIncome)) &&
      Number(inputsObj.otherMonthlyIncome) >= 0
        ? Number(inputsObj.otherMonthlyIncome)
        : 0;

    if (issues.length > 0) {
      return c.json({ code: "VALIDATION_ERROR", issues }, 400);
    }

    const cookies = parseCookieMap(c.req.raw.headers.get("cookie"));
    const tracking =
      body.tracking &&
      typeof body.tracking === "object" &&
      !Array.isArray(body.tracking)
        ? (body.tracking as Record<string, unknown>)
        : {};

    const utmSource = pickStr(tracking.utm_source, tracking.utmSource);
    const utmMedium = pickStr(tracking.utm_medium, tracking.utmMedium);
    const utmCampaign = pickStr(tracking.utm_campaign, tracking.utmCampaign);
    const utmContent = pickStr(tracking.utm_content, tracking.utmContent);
    const utmTerm = pickStr(tracking.utm_term, tracking.utmTerm);
    const fbp = pickStr(tracking.fbp, body.fbp, cookies.get("_fbp"));
    const fbc = pickStr(tracking.fbc, body.fbc, cookies.get("_fbc"));
    const gclid = pickStr(tracking.gclid, body.gclid, cookies.get(GCLID_COOKIE));
    const eventSourceUrl = pickStr(
      tracking.eventSourceUrl,
      body.eventSourceUrl,
      c.req.header("referer"),
    );

    const db = createDb(c.env.DB);
    const nowMs = now();
    const leadId = crypto.randomUUID();
    const leadEventId = `lead_${leadId}`;

    // Obtém IPCA mais recente do D1 para pré-diagnóstico determinístico
    const latestIpca = (
      await db
        .select()
        .from(ipcaHistory)
        .orderBy(desc(ipcaHistory.yearMonth))
        .limit(1)
    )[0];
    const ipcaReferenceMonth =
      latestIpca?.yearMonth ?? FALLBACK_IPCA_REFERENCE_MONTH;
    const ipcaFactor =
      latestIpca?.cumulativeFactor ?? FALLBACK_IPCA_CUMULATIVE_FACTOR;

    // Monta imóveis representativos para simulação e futura migração pós-compra
    const effectiveCount = Math.min(propertyCount, 20);
    const perPropertyMonthly = monthlyRevenue / effectiveCount;
    const simProperties: PropertyInput[] = [];
    const migrationProperties: Array<{
      name: string;
      rentalType: PropertyRentalType;
      monthlyGrossCents: number;
      monthlyCleaningFeeCents: number;
    }> = [];

    for (let i = 0; i < effectiveCount; i++) {
      const cleaning =
        rentalTypeRaw === "SHORT_STAY"
          ? Math.round(perPropertyMonthly * 0.12 * 100) / 100
          : 0;
      const rent = Math.round((perPropertyMonthly - cleaning) * 100) / 100;
      const propName = `Imóvel ${i + 1} (Calc. Express)`;
      simProperties.push({
        id: `express-prop-${i + 1}`,
        name: propName,
        rentalType: rentalTypeRaw,
        monthlyRentGross: rent,
        monthlyCleaningFeeGross: cleaning,
      });
      migrationProperties.push({
        name: propName,
        rentalType: rentalTypeRaw,
        monthlyGrossCents: Math.round(rent * 100),
        monthlyCleaningFeeCents: Math.round(cleaning * 100),
      });
    }

    const simulation = runFullSimulation({
      properties: simProperties,
      otherMonthlyTaxableIncome: otherMonthlyIncome,
      ipcaFactor,
      referenceYear: 2027,
      scenario: "BASE",
    });

    const preview = {
      ipcaReferenceMonth,
      ipcaFactor,
      pfTriggerStatus: simulation.pfTrigger.status,
      isPfTaxpayerIbsCbs: simulation.pfTrigger.isPfTaxpayerIbsCbs,
      pfThresholdAnnualBrl: simulation.thresholds.pfThresholdRevenueAnnual,
      pfTotal2027AnnualBrl: simulation.holdingComparison.year2027.pf.totalCostAnnual,
      pfTotal2033AnnualBrl: simulation.holdingComparison.year2033.pf.totalCostAnnual,
      holdingTotal2027AnnualBrl:
        simulation.holdingComparison.year2027.holding.totalCostAnnual,
      holdingTotal2033AnnualBrl:
        simulation.holdingComparison.year2033.holding.totalCostAnnual,
      verdict: simulation.holdingComparison.verdict,
    };

    const answersPayload = {
      funnel: "SAAS_EXPRESS",
      leadEventId,
      name: name ?? undefined,
      inputs: inputsObj,
      propertyCount,
      monthlyRevenueBrl: monthlyRevenue,
      annualRevenueBrl: Math.round(monthlyRevenue * 12 * 100) / 100,
      rentalType: rentalTypeRaw,
      properties: migrationProperties,
    };

    await db.insert(quizSessions).values({
      id: leadId,
      funnel: "SAAS_EXPRESS",
      email: rawEmail,
      phone: whatsapp,
      utmSource,
      utmMedium,
      utmCampaign,
      utmContent,
      utmTerm,
      fbp,
      fbc,
      gclid,
      answersJson: JSON.stringify(answersPayload),
      computedPreviewJson: JSON.stringify({ leadEventId, preview }),
      convertedUserId: null,
      createdAt: nowMs,
    });

    // Cookies first-party: ib_lead (HttpOnly) e ib_gclid (quando presente)
    c.header(
      "Set-Cookie",
      buildCookieHeader(
        c.env,
        c.req.url,
        EXPRESS_LEAD_COOKIE,
        leadId,
        LEAD_COOKIE_MAX_AGE_SECONDS,
        true,
      ),
      { append: true },
    );
    if (gclid) {
      c.header(
        "Set-Cookie",
        buildCookieHeader(
          c.env,
          c.req.url,
          GCLID_COOKIE,
          gclid,
          GCLID_COOKIE_MAX_AGE_SECONDS,
          false,
        ),
        { append: true },
      );
    }

    // Tracking assíncrono (não adiciona latência à resposta):
    // 1) Meta CAPI Lead (dedup `lead_{leadId}`)
    runInWaitUntil(
      c,
      sendMetaCapiEvent(
        c.env,
        {
          eventName: "Lead",
          eventId: leadEventId,
          eventSourceUrl,
          userData: {
            email: rawEmail,
            phone: whatsapp,
            name,
            clientIpAddress: clientIp,
            clientUserAgent: userAgent,
            fbp,
            fbc,
          },
          customData: {
            currency: "BRL",
            value: 0,
            contentName: "express_calc",
          },
        },
        fetchImpl,
      ),
    );

    // 2) Google Ads Enhanced Conversions Lead_Express (somente se gclid presente; claim atômico)
    if (gclid) {
      runInWaitUntil(
        c,
        sendGoogleConversionOnce(
          db,
          c.env,
          {
            eventName: "Lead_Express",
            claimKey: `lead:${leadId}`,
            gclid,
            conversionTimeMs: nowMs,
            conversionValue: 0,
            userData: {
              email: rawEmail,
              phone: whatsapp,
            },
          },
          fetchImpl,
          nowMs,
        ),
      );
    }

    return c.json({
      leadId,
      leadEventId,
      preview,
    });
  });

  return routes;
}
