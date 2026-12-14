import { and, eq, sql } from "drizzle-orm";
import { createAuth } from "../auth";
import {
  type Database,
  emailLogs,
  entitlements,
  orders,
  properties,
  quizSessions,
  subscriptions,
  user,
} from "../db";
import type { Env } from "../env";

export interface ProvisionResult {
  userId: string;
  email: string;
  /** `true` quando a conta foi criada por ESTE pedido (único caso em que auto-login é seguro). */
  userCreated: boolean;
  tier: "FREE" | "LITE" | "PRO";
  liteLifetime: boolean;
  hasBumpKit: boolean;
  proExpiresAt: number | null;
  migratedPropertiesCount: number;
  magicLinkSent: boolean;
}

export interface ProvisionOptions {
  now?: () => number;
  /** Permite injetar envio customizado de magic link em testes unitários. */
  triggerMagicLink?: (email: string) => Promise<void>;
}

const LITE_MIGRATION_LIMIT = 4;

const VALID_RENTAL_TYPES = new Set([
  "SHORT_STAY",
  "RESIDENTIAL_LONG",
  "COMMERCIAL",
]);

const VALID_OWNERSHIP_MODES = new Set([
  "INDIVIDUAL_PRIMARY",
  "INDIVIDUAL_SPOUSE",
  "JOINT_50_50",
]);

/**
 * Soma meses calendário em UTC preservando o dia quando possível.
 */
export function addCalendarMonths(baseMs: number, months: number): number {
  const date = new Date(baseMs);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.getTime();
}

function planDurationMonths(orderKind: string): number | null {
  switch (orderKind) {
    case "OTO_PRO_ANNUAL":
    case "SAAS_DIRECT":
      return 12;
    case "DOWNSELL_PRO_SEMI":
      return 6;
    case "DOWNSELL_PRO_MONTHLY":
      return 1;
    default:
      return null;
  }
}

function planCycle(orderKind: string): "ANNUALLY" | "SEMIANNUALLY" | "MONTHLY" {
  switch (orderKind) {
    case "DOWNSELL_PRO_SEMI":
      return "SEMIANNUALLY";
    case "DOWNSELL_PRO_MONTHLY":
      return "MONTHLY";
    default:
      return "ANNUALLY";
  }
}

function buildPropertiesFromQuizAnswers(
  answersJson: string,
  userId: string,
  nowMs: number,
): Array<typeof properties.$inferInsert> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(answersJson) as Record<string, unknown>;
  } catch {
    return [];
  }

  // Formato 1: lista explícita de imóveis rascunhados no quiz
  if (Array.isArray(parsed.properties) && parsed.properties.length > 0) {
    const out: Array<typeof properties.$inferInsert> = [];
    for (let i = 0; i < Math.min(parsed.properties.length, 20); i++) {
      const item = parsed.properties[i] as Record<string, unknown>;
      if (!item || typeof item !== "object") continue;
      const name =
        typeof item.name === "string" && item.name.trim().length > 0
          ? item.name.trim().slice(0, 80)
          : `Imóvel ${i + 1}`;
      const rentalType =
        typeof item.rentalType === "string" &&
        VALID_RENTAL_TYPES.has(item.rentalType)
          ? item.rentalType
          : "SHORT_STAY";
      const ownershipMode =
        typeof item.ownershipMode === "string" &&
        VALID_OWNERSHIP_MODES.has(item.ownershipMode)
          ? item.ownershipMode
          : "INDIVIDUAL_PRIMARY";
      const primarySharePct =
        typeof item.primarySharePct === "number" &&
        Number.isFinite(item.primarySharePct) &&
        item.primarySharePct >= 0 &&
        item.primarySharePct <= 1
          ? item.primarySharePct
          : ownershipMode === "JOINT_50_50"
            ? 0.5
            : ownershipMode === "INDIVIDUAL_SPOUSE"
              ? 0
              : 1;
      const monthlyGrossCents =
        typeof item.monthlyGrossCents === "number" &&
        Number.isFinite(item.monthlyGrossCents) &&
        item.monthlyGrossCents >= 0
          ? Math.round(item.monthlyGrossCents)
          : 0;
      const monthlyCleaningFeeCents =
        typeof item.monthlyCleaningFeeCents === "number" &&
        Number.isFinite(item.monthlyCleaningFeeCents) &&
        item.monthlyCleaningFeeCents >= 0
          ? Math.round(item.monthlyCleaningFeeCents)
          : 0;

      out.push({
        id: crypto.randomUUID(),
        userId,
        name,
        rentalType,
        ownershipMode,
        primarySharePct,
        monthlyGrossCents,
        monthlyCleaningFeeCents,
        monthlyDeductibleCents: 0,
        monthlyNonDeductibleCents: 0,
        monthlyCbsCreditRegularCents: 0,
        monthlyCbsCreditSimplesCents: 0,
        marketValueCents: 0,
        createdAt: nowMs,
        updatedAt: nowMs,
      });
    }
    return out;
  }

  // Formato 2: resumo de respostas do quiz (nº imóveis + receita mensal + tipo)
  const rawCount =
    typeof parsed.propertyCount === "number"
      ? parsed.propertyCount
      : typeof parsed.numProperties === "number"
        ? parsed.numProperties
        : typeof parsed.imoveis === "number"
          ? parsed.imoveis
          : 0;
  const count = Math.min(Math.max(Math.round(rawCount), 0), 12);
  if (count <= 0) {
    return [];
  }

  const totalMonthlyGrossCents =
    typeof parsed.monthlyGrossCents === "number" &&
    parsed.monthlyGrossCents >= 0
      ? Math.round(parsed.monthlyGrossCents)
      : typeof parsed.monthlyRevenueBrl === "number" &&
          parsed.monthlyRevenueBrl >= 0
        ? Math.round(parsed.monthlyRevenueBrl * 100)
        : typeof parsed.annualRevenueBrl === "number" &&
            parsed.annualRevenueBrl >= 0
          ? Math.round((parsed.annualRevenueBrl * 100) / 12)
          : 0;

  const rentalType =
    typeof parsed.rentalType === "string" &&
    VALID_RENTAL_TYPES.has(parsed.rentalType)
      ? parsed.rentalType
      : "SHORT_STAY";

  const perPropertyGross = Math.round(totalMonthlyGrossCents / count);
  const out: Array<typeof properties.$inferInsert> = [];
  for (let i = 0; i < count; i++) {
    out.push({
      id: crypto.randomUUID(),
      userId,
      name: `Imóvel ${i + 1} (Quiz)`,
      rentalType,
      ownershipMode: "INDIVIDUAL_PRIMARY",
      primarySharePct: 1.0,
      monthlyGrossCents: perPropertyGross,
      monthlyCleaningFeeCents: 0,
      monthlyDeductibleCents: 0,
      monthlyNonDeductibleCents: 0,
      monthlyCbsCreditRegularCents: 0,
      monthlyCbsCreditSimplesCents: 0,
      marketValueCents: 0,
      createdAt: nowMs,
      updatedAt: nowMs,
    });
  }
  return out;
}

/**
 * Serviço unificado e idempotente de provisionamento pós-compra (IB-013):
 * 1. Localiza ou cria `user` por e-mail (compatível com Better Auth).
 * 2. Eleva `entitlements` (nunca rebaixa PRO ativo para LITE; Front seta `lite_lifetime = 1`;
 *    Bump seta `has_bump_kit = 1`; OTO/Downsell estende `pro_expires_at` de forma idempotente).
 * 3. Converte `quiz_sessions` em `properties` iniciais somente se o usuário ainda não tiver imóveis.
 * 4. Dispara Magic Link E1 via MillionSend com deduplicação em `email_logs`.
 */
export async function provisionAfterPaidOrder(
  db: Database,
  env: Env,
  orderId: string,
  options: ProvisionOptions = {},
): Promise<ProvisionResult> {
  const nowMs = options.now ? options.now() : Date.now();

  const orderRows = await db
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  const order = orderRows[0];
  if (!order) {
    throw new Error(`Pedido não encontrado para provisionamento: ${orderId}`);
  }

  // 1. Localiza ou cria usuário compatível com Better Auth
  let targetUser = order.userId
    ? (
        await db.select().from(user).where(eq(user.id, order.userId)).limit(1)
      )[0]
    : undefined;

  const normalizedEmail = (targetUser?.email ?? order.customerEmail ?? "")
    .trim()
    .toLowerCase();

  let userCreated = false;
  if (!targetUser) {
    if (!normalizedEmail) {
      throw new Error(
        `Pedido ${orderId} não possui userId nem customerEmail para provisionamento.`,
      );
    }
    const existingByEmail = await db
      .select()
      .from(user)
      .where(eq(user.email, normalizedEmail))
      .limit(1);

    if (existingByEmail[0]) {
      targetUser = existingByEmail[0];
    } else {
      const newUserId = crypto.randomUUID();
      const displayName =
        order.customerName?.trim() ||
        normalizedEmail.split("@")[0] ||
        "Cliente";
      const createdAtDate = new Date(nowMs);
      await db.insert(user).values({
        id: newUserId,
        name: displayName,
        email: normalizedEmail,
        emailVerified: true,
        image: null,
        createdAt: createdAtDate,
        updatedAt: createdAtDate,
      });
      targetUser = (
        await db.select().from(user).where(eq(user.id, newUserId)).limit(1)
      )[0]!;
      userCreated = true;
    }
  }

  if (order.userId !== targetUser.id) {
    await db
      .update(orders)
      .set({ userId: targetUser.id })
      .where(eq(orders.id, order.id));
  }

  // 2. Eleva entitlements (idempotente; NUNCA rebaixa PRO ativo para LITE)
  const existingEntitlementRows = await db
    .select()
    .from(entitlements)
    .where(eq(entitlements.userId, targetUser.id))
    .limit(1);
  const existing = existingEntitlementRows[0];

  let liteLifetime = existing?.liteLifetime === 1 ? 1 : 0;
  let hasBumpKit = existing?.hasBumpKit === 1 ? 1 : 0;
  let proExpiresAt: number | null = existing?.proExpiresAt ?? null;

  if (
    order.orderKind === "FRONT_LITE" ||
    order.orderKind === "FRONT_PLUS_BUMP"
  ) {
    liteLifetime = 1;
  }
  if (
    order.orderKind === "FRONT_PLUS_BUMP" ||
    order.orderKind === "BUMP_ONLY"
  ) {
    hasBumpKit = 1;
  }

  const proMonths = planDurationMonths(order.orderKind);
  if (proMonths !== null) {
    const anchorMs = order.paidAt ?? nowMs;
    const candidateExpiry = addCalendarMonths(anchorMs, proMonths);
    proExpiresAt = Math.max(proExpiresAt ?? 0, candidateExpiry);
  }

  const proActive = proExpiresAt !== null && proExpiresAt > nowMs;
  const effectiveTier: "FREE" | "LITE" | "PRO" = proActive
    ? "PRO"
    : liteLifetime === 1 || existing?.tier === "LITE"
      ? "LITE"
      : "FREE";

  if (!existing) {
    await db.insert(entitlements).values({
      userId: targetUser.id,
      tier: effectiveTier,
      liteLifetime,
      hasBumpKit,
      proExpiresAt,
      updatedAt: nowMs,
    });
  } else {
    await db
      .update(entitlements)
      .set({
        tier: effectiveTier,
        liteLifetime,
        hasBumpKit,
        proExpiresAt,
        updatedAt: nowMs,
      })
      .where(eq(entitlements.userId, targetUser.id));
  }

  // Para OTO/Downsell pago via PIX (avulso), garante registro em subscriptions com auto_renew = 0
  if (
    proMonths !== null &&
    order.paymentMethod === "PIX" &&
    proExpiresAt !== null
  ) {
    const pixSubProviderId = `pix:${order.id}`;
    const existingSub = await db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(eq(subscriptions.providerSubId, pixSubProviderId))
      .limit(1);
    if (!existingSub[0]) {
      await db.insert(subscriptions).values({
        id: crypto.randomUUID(),
        userId: targetUser.id,
        provider: order.provider,
        providerSubId: pixSubProviderId,
        paymentMethodId: null,
        billingMethod: "PIX_ONE_TIME",
        cycle: planCycle(order.orderKind),
        status: "ACTIVE",
        autoRenew: 0,
        amountCents: order.amountCents,
        renewalNoticeSentAt: null,
        currentPeriodEnd: proExpiresAt,
        createdAt: nowMs,
        updatedAt: nowMs,
      });
    }
  }

  // 3. Migração de quiz_sessions -> properties (somente se usuário ainda não tem imóveis)
  let migratedPropertiesCount = 0;
  if (order.quizSessionId) {
    const quizRows = await db
      .select()
      .from(quizSessions)
      .where(eq(quizSessions.id, order.quizSessionId))
      .limit(1);
    const quiz = quizRows[0];

    if (quiz) {
      const propCountRows = await db
        .select({ count: sql<number>`count(*)` })
        .from(properties)
        .where(eq(properties.userId, targetUser.id));
      const existingPropCount = Number(propCountRows[0]?.count ?? 0);

      if (existingPropCount === 0) {
        // Lite é limitado a 4 imóveis (IB-014): a migração respeita o mesmo teto.
        const toInsert = buildPropertiesFromQuizAnswers(
          quiz.answersJson,
          targetUser.id,
          nowMs,
        ).slice(0, effectiveTier === "PRO" ? undefined : LITE_MIGRATION_LIMIT);
        if (toInsert.length > 0) {
          await db.insert(properties).values(toInsert);
          migratedPropertiesCount = toInsert.length;
        }
      }

      if (quiz.convertedUserId !== targetUser.id) {
        await db
          .update(quizSessions)
          .set({ convertedUserId: targetUser.id })
          .where(eq(quizSessions.id, quiz.id));
      }
    }
  }

  // 4. Envio do Magic Link E1 via Better Auth + MillionSend (dedup via email_logs)
  let magicLinkSent = false;
  const existingEmailLog = await db
    .select({ recipientKey: emailLogs.recipientKey })
    .from(emailLogs)
    .where(
      and(
        eq(emailLogs.recipientKey, targetUser.id),
        eq(emailLogs.templateKey, "E1_ACCESS"),
      ),
    )
    .limit(1);

  if (!existingEmailLog[0]) {
    let claimed = false;
    try {
      await db.insert(emailLogs).values({
        recipientKey: targetUser.id,
        templateKey: "E1_ACCESS",
        millionsendId: null,
        sentAt: nowMs,
      });
      claimed = true;
    } catch {
      claimed = false;
    }

    if (claimed) {
      try {
        if (options.triggerMagicLink) {
          await options.triggerMagicLink(targetUser.email);
        } else {
          const auth = createAuth(env);
          const baseURL =
            env.BETTER_AUTH_URL?.trim() || "http://localhost:8787";
          await auth.api.signInMagicLink({
            body: {
              email: targetUser.email,
              callbackURL: "/app",
            },
            headers: new Headers({ origin: baseURL }),
          });
        }
        magicLinkSent = true;
      } catch (error) {
        // Libera o registro para que uma retentativa possa reenviar o E1.
        await db
          .delete(emailLogs)
          .where(
            and(
              eq(emailLogs.recipientKey, targetUser.id),
              eq(emailLogs.templateKey, "E1_ACCESS"),
            ),
          );
        console.error(
          "[provisioning] falha ao enviar Magic Link E1",
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  }

  return {
    userId: targetUser.id,
    email: targetUser.email,
    userCreated,
    tier: effectiveTier,
    liteLifetime: liteLifetime === 1,
    hasBumpKit: hasBumpKit === 1,
    proExpiresAt,
    migratedPropertiesCount,
    magicLinkSent,
  };
}
