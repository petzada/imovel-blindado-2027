import { and, eq, ne } from "drizzle-orm";
import { createDb, type Database, entitlements, orders } from "../db";

export type EntitlementTier = "FREE" | "LITE" | "PRO";

/**
 * Soma meses calendário em UTC preservando o dia quando possível.
 */
export function addCalendarMonths(baseMs: number, months: number): number {
  const date = new Date(baseMs);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.getTime();
}

export function planDurationMonths(orderKind: string): number | null {
  switch (orderKind) {
    case "OTO_PRO_ANNUAL":
    case "SAAS_DIRECT":
    case "SAAS_ANNUAL":
    case "SAAS_ANNUAL_PLUS_BUMP":
      return 12;
    case "DOWNSELL_PRO_SEMI":
      return 6;
    case "DOWNSELL_PRO_MONTHLY":
    case "SAAS_MONTHLY":
    case "SAAS_MONTHLY_PLUS_BUMP":
      return 1;
    default:
      return null;
  }
}

export interface PaidOrderEntitlementInput {
  id: string;
  orderKind: string;
  paidAt: number | null;
  createdAt: number;
}

export interface RecomputedEntitlementState {
  tier: EntitlementTier;
  liteLifetime: boolean;
  hasBumpKit: boolean;
  proExpiresAt: number | null;
}

/**
 * Recalcula `liteLifetime`, `hasBumpKit`, `proExpiresAt` e `tier` a partir da
 * lista de pedidos PAGOS e NÃO ESTORNADOS de um usuário.
 *
 * Regras:
 * - Pedidos ordenados cronologicamente por `(paidAt ?? createdAt, createdAt, id)`.
 * - Recompra/renovação de PRO: `proExpiresAt = max(proExpiresAtAtual, paidAt) + ciclo`
 *   (nunca perde tempo restante; reprocessar o mesmo pedido é 100% idempotente).
 * - Estorno: basta recalcular excluindo o pedido estornado; estornar o Front
 *   remove `liteLifetime` (e `hasBumpKit` se veio junto) sem revogar PRO pago
 *   e não estornado.
 */
export function computeEntitlementsFromPaidOrders(
  paidOrders: PaidOrderEntitlementInput[],
  nowMs: number = Date.now()
): RecomputedEntitlementState {
  const sorted = [...paidOrders].sort((a, b) => {
    const aTime = a.paidAt ?? a.createdAt;
    const bTime = b.paidAt ?? b.createdAt;
    if (aTime !== bTime) return aTime - bTime;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id.localeCompare(b.id);
  });

  let liteLifetime = false;
  let hasBumpKit = false;
  let proExpiresAt: number | null = null;

  for (const order of sorted) {
    if (
      order.orderKind === "FRONT_LITE" ||
      order.orderKind === "FRONT_PLUS_BUMP"
    ) {
      liteLifetime = true;
    }
    if (
      order.orderKind === "FRONT_PLUS_BUMP" ||
      order.orderKind === "BUMP_ONLY" ||
      order.orderKind === "SAAS_ANNUAL_PLUS_BUMP" ||
      order.orderKind === "SAAS_MONTHLY_PLUS_BUMP"
    ) {
      hasBumpKit = true;
    }

    const months = planDurationMonths(order.orderKind);
    if (months !== null) {
      const paidAt = order.paidAt ?? order.createdAt;
      const anchor =
        proExpiresAt !== null ? Math.max(proExpiresAt, paidAt) : paidAt;
      proExpiresAt = addCalendarMonths(anchor, months);
    }
  }

  const proActive = proExpiresAt !== null && proExpiresAt > nowMs;
  const tier: EntitlementTier = proActive
    ? "PRO"
    : liteLifetime
      ? "LITE"
      : "FREE";

  return {
    tier,
    liteLifetime,
    hasBumpKit,
    proExpiresAt,
  };
}

export async function recomputeEntitlementsForUser(
  db: Database,
  userId: string,
  nowMs: number = Date.now()
): Promise<RecomputedEntitlementState> {
  const activePaidOrders = await db
    .select({
      id: orders.id,
      orderKind: orders.orderKind,
      paidAt: orders.paidAt,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(
      and(
        eq(orders.userId, userId),
        eq(orders.status, "PAID"),
        ne(orders.refundStatus, "REFUNDED")
      )
    );

  return computeEntitlementsFromPaidOrders(activePaidOrders, nowMs);
}

export interface UserEntitlement {
  userId: string;
  /** Tier armazenado no banco (`FREE` | `LITE` | `PRO`). */
  tier: EntitlementTier;
  /** `true` quando o usuário comprou o Front (acesso Lite vitalício). */
  liteLifetime: boolean;
  hasBumpKit: boolean;
  proExpiresAt: number | null;
  updatedAt: number;
}

export interface EffectiveEntitlement {
  tier: EntitlementTier;
  isProActive: boolean;
  proExpiresAt: number | null;
  hasBumpKit: boolean;
}

/**
 * PRO está ativo exclusivamente quando `proExpiresAt > nowMs`.
 */
export function isProActive(
  entitlement: Pick<UserEntitlement, "proExpiresAt">,
  nowMs: number = Date.now()
): boolean {
  return entitlement.proExpiresAt !== null && entitlement.proExpiresAt > nowMs;
}

/**
 * Tier efetivo (decisão de produto IB-014):
 * - `PRO` se `pro_expires_at > now`
 * - senão `LITE` se `lite_lifetime = 1` ou tier armazenado = `'LITE'`
 * - senão `FREE`
 */
export function resolveEffectiveTier(
  entitlement: Pick<UserEntitlement, "tier" | "liteLifetime" | "proExpiresAt">,
  nowMs: number = Date.now()
): EntitlementTier {
  if (isProActive(entitlement, nowMs)) {
    return "PRO";
  }
  if (entitlement.liteLifetime || entitlement.tier === "LITE") {
    return "LITE";
  }
  return "FREE";
}

export function toEffectiveEntitlement(
  entitlement: Pick<
    UserEntitlement,
    "tier" | "liteLifetime" | "proExpiresAt" | "hasBumpKit"
  >,
  nowMs: number = Date.now()
): EffectiveEntitlement {
  const proActive = isProActive(entitlement, nowMs);
  return {
    tier: resolveEffectiveTier(entitlement, nowMs),
    isProActive: proActive,
    proExpiresAt: entitlement.proExpiresAt,
    hasBumpKit: entitlement.hasBumpKit,
  };
}

export function hasRequiredTier(
  entitlement: Pick<UserEntitlement, "tier" | "liteLifetime" | "proExpiresAt">,
  requiredTier: "LITE" | "PRO",
  nowMs: number = Date.now()
): boolean {
  const effective = resolveEffectiveTier(entitlement, nowMs);
  if (requiredTier === "PRO") {
    return effective === "PRO";
  }
  return effective === "LITE" || effective === "PRO";
}

export async function getEntitlementForUser(
  d1: D1Database,
  userId: string
): Promise<UserEntitlement> {
  const db = createDb(d1);
  const rows = await db
    .select()
    .from(entitlements)
    .where(eq(entitlements.userId, userId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return {
      userId,
      tier: "FREE",
      liteLifetime: false,
      hasBumpKit: false,
      proExpiresAt: null,
      updatedAt: 0,
    };
  }

  const tier: EntitlementTier =
    row.tier === "PRO" || row.tier === "LITE" || row.tier === "FREE"
      ? row.tier
      : "FREE";

  return {
    userId: row.userId,
    tier,
    liteLifetime: row.liteLifetime === 1,
    hasBumpKit: row.hasBumpKit === 1,
    proExpiresAt: row.proExpiresAt ?? null,
    updatedAt: row.updatedAt,
  };
}
