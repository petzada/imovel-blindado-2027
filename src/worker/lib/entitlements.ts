import { eq } from "drizzle-orm";
import { createDb, entitlements } from "../db";

export type EntitlementTier = "FREE" | "LITE" | "PRO";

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
