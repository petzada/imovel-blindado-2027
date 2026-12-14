import { and, asc, eq, sql } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { createDb, properties } from "../db";
import { resolveEffectiveTier } from "../lib/entitlements";
import type { AppBindings } from "../middleware/require-auth";

export const LITE_PROPERTIES_LIMIT = 4;

const RENTAL_TYPES = new Set([
  "SHORT_STAY",
  "RESIDENTIAL_LONG",
  "COMMERCIAL",
] as const);

const OWNERSHIP_MODES = new Set([
  "INDIVIDUAL_PRIMARY",
  "INDIVIDUAL_SPOUSE",
  "JOINT_50_50",
] as const);

export type RentalType = "SHORT_STAY" | "RESIDENTIAL_LONG" | "COMMERCIAL";
export type OwnershipMode =
  | "INDIVIDUAL_PRIMARY"
  | "INDIVIDUAL_SPOUSE"
  | "JOINT_50_50";

export interface PropertyDTO {
  id: string;
  name: string;
  rentalType: RentalType;
  ownershipMode: OwnershipMode;
  primarySharePct: number;
  monthlyGrossCents: number;
  monthlyCleaningFeeCents: number;
  monthlyDeductibleCents: number;
  monthlyNonDeductibleCents: number;
  monthlyCbsCreditRegularCents: number;
  monthlyCbsCreditSimplesCents: number;
  marketValueCents: number;
  createdAt: number;
  updatedAt: number;
}

type PropertyRow = typeof properties.$inferSelect;

function toPropertyDTO(row: PropertyRow): PropertyDTO {
  return {
    id: row.id,
    name: row.name,
    rentalType: row.rentalType as RentalType,
    ownershipMode: row.ownershipMode as OwnershipMode,
    primarySharePct: row.primarySharePct,
    monthlyGrossCents: row.monthlyGrossCents,
    monthlyCleaningFeeCents: row.monthlyCleaningFeeCents,
    monthlyDeductibleCents: row.monthlyDeductibleCents,
    monthlyNonDeductibleCents: row.monthlyNonDeductibleCents,
    monthlyCbsCreditRegularCents: row.monthlyCbsCreditRegularCents,
    monthlyCbsCreditSimplesCents: row.monthlyCbsCreditSimplesCents,
    marketValueCents: row.marketValueCents,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt || row.createdAt,
  };
}

function isNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0
  );
}

function defaultShareForMode(mode: OwnershipMode): number {
  if (mode === "JOINT_50_50") return 0.5;
  if (mode === "INDIVIDUAL_SPOUSE") return 0.0;
  return 1.0;
}

interface ValidatedCreateInput {
  name: string;
  rentalType: RentalType;
  ownershipMode: OwnershipMode;
  primarySharePct: number;
  monthlyGrossCents: number;
  monthlyCleaningFeeCents: number;
  monthlyDeductibleCents: number;
  monthlyNonDeductibleCents: number;
  monthlyCbsCreditRegularCents: number;
  monthlyCbsCreditSimplesCents: number;
  marketValueCents: number;
}

function validateCreateBody(
  body: unknown
): { ok: true; data: ValidatedCreateInput } | { ok: false; issues: string[] } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, issues: ["Corpo JSON inválido"] };
  }
  const raw = body as Record<string, unknown>;
  const issues: string[] = [];

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name.length < 1 || name.length > 80) {
    issues.push("name deve ter entre 1 e 80 caracteres");
  }

  const rentalType = raw.rentalType;
  if (
    typeof rentalType !== "string" ||
    !RENTAL_TYPES.has(rentalType as RentalType)
  ) {
    issues.push(
      "rentalType deve ser SHORT_STAY, RESIDENTIAL_LONG ou COMMERCIAL"
    );
  }

  const ownershipMode: OwnershipMode =
    raw.ownershipMode === undefined
      ? "INDIVIDUAL_PRIMARY"
      : (raw.ownershipMode as OwnershipMode);
  if (
    typeof ownershipMode !== "string" ||
    !OWNERSHIP_MODES.has(ownershipMode)
  ) {
    issues.push(
      "ownershipMode deve ser INDIVIDUAL_PRIMARY, INDIVIDUAL_SPOUSE ou JOINT_50_50"
    );
  }

  let primarySharePct: number;
  if (raw.primarySharePct === undefined) {
    primarySharePct = OWNERSHIP_MODES.has(ownershipMode)
      ? defaultShareForMode(ownershipMode)
      : 1.0;
  } else if (
    typeof raw.primarySharePct === "number" &&
    Number.isFinite(raw.primarySharePct) &&
    raw.primarySharePct >= 0 &&
    raw.primarySharePct <= 1
  ) {
    primarySharePct = raw.primarySharePct;
  } else {
    issues.push("primarySharePct deve ser número entre 0 e 1");
    primarySharePct = 1.0;
  }

  if (!isNonNegativeInt(raw.monthlyGrossCents)) {
    issues.push("monthlyGrossCents deve ser inteiro >= 0");
  }

  const optionalCentsFields = [
    "monthlyCleaningFeeCents",
    "monthlyDeductibleCents",
    "monthlyNonDeductibleCents",
    "monthlyCbsCreditRegularCents",
    "monthlyCbsCreditSimplesCents",
    "marketValueCents",
  ] as const;

  const optionalValues: Record<(typeof optionalCentsFields)[number], number> = {
    monthlyCleaningFeeCents: 0,
    monthlyDeductibleCents: 0,
    monthlyNonDeductibleCents: 0,
    monthlyCbsCreditRegularCents: 0,
    monthlyCbsCreditSimplesCents: 0,
    marketValueCents: 0,
  };

  for (const field of optionalCentsFields) {
    const val = raw[field];
    if (val === undefined) {
      optionalValues[field] = 0;
    } else if (isNonNegativeInt(val)) {
      optionalValues[field] = val;
    } else {
      issues.push(`${field} deve ser inteiro >= 0`);
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    data: {
      name,
      rentalType: rentalType as RentalType,
      ownershipMode,
      primarySharePct,
      monthlyGrossCents: raw.monthlyGrossCents as number,
      ...optionalValues,
    },
  };
}

function validatePatchBody(
  body: unknown
):
  | { ok: true; data: Partial<ValidatedCreateInput> }
  | { ok: false; issues: string[] } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, issues: ["Corpo JSON inválido"] };
  }
  const raw = body as Record<string, unknown>;
  const issues: string[] = [];
  const data: Partial<ValidatedCreateInput> = {};

  if (raw.name !== undefined) {
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (name.length < 1 || name.length > 80) {
      issues.push("name deve ter entre 1 e 80 caracteres");
    } else {
      data.name = name;
    }
  }

  if (raw.rentalType !== undefined) {
    if (
      typeof raw.rentalType !== "string" ||
      !RENTAL_TYPES.has(raw.rentalType as RentalType)
    ) {
      issues.push(
        "rentalType deve ser SHORT_STAY, RESIDENTIAL_LONG ou COMMERCIAL"
      );
    } else {
      data.rentalType = raw.rentalType as RentalType;
    }
  }

  if (raw.ownershipMode !== undefined) {
    if (
      typeof raw.ownershipMode !== "string" ||
      !OWNERSHIP_MODES.has(raw.ownershipMode as OwnershipMode)
    ) {
      issues.push(
        "ownershipMode deve ser INDIVIDUAL_PRIMARY, INDIVIDUAL_SPOUSE ou JOINT_50_50"
      );
    } else {
      data.ownershipMode = raw.ownershipMode as OwnershipMode;
    }
  }

  if (raw.primarySharePct !== undefined) {
    if (
      typeof raw.primarySharePct !== "number" ||
      !Number.isFinite(raw.primarySharePct) ||
      raw.primarySharePct < 0 ||
      raw.primarySharePct > 1
    ) {
      issues.push("primarySharePct deve ser número entre 0 e 1");
    } else {
      data.primarySharePct = raw.primarySharePct;
    }
  }

  const centsFields = [
    "monthlyGrossCents",
    "monthlyCleaningFeeCents",
    "monthlyDeductibleCents",
    "monthlyNonDeductibleCents",
    "monthlyCbsCreditRegularCents",
    "monthlyCbsCreditSimplesCents",
    "marketValueCents",
  ] as const;

  for (const field of centsFields) {
    if (raw[field] !== undefined) {
      if (!isNonNegativeInt(raw[field])) {
        issues.push(`${field} deve ser inteiro >= 0`);
      } else {
        data[field] = raw[field] as number;
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  if (Object.keys(data).length === 0) {
    return { ok: false, issues: ["Nenhum campo válido informado para atualização"] };
  }

  return { ok: true, data };
}

export function createPortfolioRoutes(
  requireAuth: MiddlewareHandler<AppBindings>,
  requireTier: (tier: "LITE" | "PRO") => MiddlewareHandler<AppBindings>
) {
  const routes = new Hono<AppBindings>();
  const guard = [requireAuth, requireTier("LITE")] as const;

  routes.get("/api/portfolio/properties", ...guard, async (c) => {
    const db = createDb(c.env.DB);
    const nowMs = c.var.now ? c.var.now() : Date.now();
    const effectiveTier = resolveEffectiveTier(c.var.entitlement, nowMs);
    const limit = effectiveTier === "PRO" ? null : LITE_PROPERTIES_LIMIT;

    const rows = await db
      .select()
      .from(properties)
      .where(eq(properties.userId, c.var.user.id))
      .orderBy(asc(properties.createdAt));

    return c.json({
      properties: rows.map(toPropertyDTO),
      limit,
    });
  });

  routes.post("/api/portfolio/properties", ...guard, async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
        400
      );
    }

    const validated = validateCreateBody(body);
    if (!validated.ok) {
      return c.json(
        { code: "VALIDATION_ERROR", issues: validated.issues },
        400
      );
    }

    const db = createDb(c.env.DB);
    const nowMs = c.var.now ? c.var.now() : Date.now();
    const effectiveTier = resolveEffectiveTier(c.var.entitlement, nowMs);

    if (effectiveTier !== "PRO") {
      const countRows = await db
        .select({ count: sql<number>`count(*)` })
        .from(properties)
        .where(eq(properties.userId, c.var.user.id));
      const currentCount = Number(countRows[0]?.count ?? 0);
      if (currentCount >= LITE_PROPERTIES_LIMIT) {
        return c.json(
          { code: "LIMIT_4_PROPERTIES", limit: LITE_PROPERTIES_LIMIT },
          403
        );
      }
    }

    const id = crypto.randomUUID();
    const rowValues: typeof properties.$inferInsert = {
      id,
      userId: c.var.user.id,
      name: validated.data.name,
      rentalType: validated.data.rentalType,
      ownershipMode: validated.data.ownershipMode,
      primarySharePct: validated.data.primarySharePct,
      monthlyGrossCents: validated.data.monthlyGrossCents,
      monthlyCleaningFeeCents: validated.data.monthlyCleaningFeeCents,
      monthlyDeductibleCents: validated.data.monthlyDeductibleCents,
      monthlyNonDeductibleCents: validated.data.monthlyNonDeductibleCents,
      monthlyCbsCreditRegularCents: validated.data.monthlyCbsCreditRegularCents,
      monthlyCbsCreditSimplesCents: validated.data.monthlyCbsCreditSimplesCents,
      marketValueCents: validated.data.marketValueCents,
      createdAt: nowMs,
      updatedAt: nowMs,
    };

    await db.insert(properties).values(rowValues);

    const created = await db
      .select()
      .from(properties)
      .where(and(eq(properties.id, id), eq(properties.userId, c.var.user.id)))
      .limit(1);

    return c.json({ property: toPropertyDTO(created[0]!) }, 201);
  });

  routes.patch("/api/portfolio/properties/:id", ...guard, async (c) => {
    const id = c.req.param("id");
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
        400
      );
    }

    const validated = validatePatchBody(body);
    if (!validated.ok) {
      return c.json(
        { code: "VALIDATION_ERROR", issues: validated.issues },
        400
      );
    }

    const db = createDb(c.env.DB);
    const existing = await db
      .select()
      .from(properties)
      .where(and(eq(properties.id, id), eq(properties.userId, c.var.user.id)))
      .limit(1);

    if (!existing[0]) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    const nowMs = c.var.now ? c.var.now() : Date.now();
    await db
      .update(properties)
      .set({
        ...validated.data,
        updatedAt: nowMs,
      })
      .where(and(eq(properties.id, id), eq(properties.userId, c.var.user.id)));

    const updated = await db
      .select()
      .from(properties)
      .where(and(eq(properties.id, id), eq(properties.userId, c.var.user.id)))
      .limit(1);

    return c.json({ property: toPropertyDTO(updated[0]!) });
  });

  routes.delete("/api/portfolio/properties/:id", ...guard, async (c) => {
    const id = c.req.param("id");
    const db = createDb(c.env.DB);

    const existing = await db
      .select({ id: properties.id })
      .from(properties)
      .where(and(eq(properties.id, id), eq(properties.userId, c.var.user.id)))
      .limit(1);

    if (!existing[0]) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    await db
      .delete(properties)
      .where(and(eq(properties.id, id), eq(properties.userId, c.var.user.id)));

    return c.body(null, 204);
  });

  return routes;
}
