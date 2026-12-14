import { and, asc, eq, isNull, like } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { createDb, monthlyLedger, properties } from "../db";
import type { AppBindings } from "../middleware/require-auth";

const VALID_SOURCES = new Set(["AIRBNB_CSV", "BOOKING_CSV", "MANUAL"] as const);
type LedgerSource = "AIRBNB_CSV" | "BOOKING_CSV" | "MANUAL";

const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

interface ValidatedLedgerMonthInput {
  yearMonth: string;
  propertyId: string | null;
  grossRentCents: number;
  cleaningFeeCents: number;
  platformFeeCents: number;
  deductibleExpensesCents: number;
  nonDeductibleExpensesCents: number;
  nightsCount: number;
  staysOver90d: number;
}

function isNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0
  );
}

function validateImportBody(
  body: unknown
):
  | { ok: true; source: LedgerSource; months: ValidatedLedgerMonthInput[] }
  | { ok: false; issues: string[] } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, issues: ["Corpo JSON inválido"] };
  }
  const raw = body as Record<string, unknown>;
  const issues: string[] = [];

  const source = raw.source;
  if (typeof source !== "string" || !VALID_SOURCES.has(source as LedgerSource)) {
    issues.push("source deve ser AIRBNB_CSV, BOOKING_CSV ou MANUAL");
  }

  if (!Array.isArray(raw.months) || raw.months.length === 0) {
    issues.push("months deve ser um array não vazio");
    return { ok: false, issues };
  }

  if (raw.months.length > 120) {
    issues.push("months excede o limite máximo de 120 registros por importação");
    return { ok: false, issues };
  }

  const months: ValidatedLedgerMonthInput[] = [];
  for (let i = 0; i < raw.months.length; i++) {
    const item = raw.months[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      issues.push(`months[${i}] deve ser um objeto`);
      continue;
    }
    const m = item as Record<string, unknown>;

    const yearMonth =
      typeof m.yearMonth === "string" ? m.yearMonth.trim() : "";
    if (!YEAR_MONTH_RE.test(yearMonth)) {
      issues.push(`months[${i}].yearMonth deve estar no formato YYYY-MM`);
    }

    let propertyId: string | null = null;
    if (m.propertyId !== undefined && m.propertyId !== null) {
      if (typeof m.propertyId === "string" && m.propertyId.trim().length > 0) {
        propertyId = m.propertyId.trim();
      } else if (typeof m.propertyId !== "string") {
        issues.push(`months[${i}].propertyId deve ser string ou null`);
      }
    }

    const numericFields = [
      "grossRentCents",
      "cleaningFeeCents",
      "platformFeeCents",
      "deductibleExpensesCents",
      "nonDeductibleExpensesCents",
      "nightsCount",
      "staysOver90d",
    ] as const;

    const nums: Record<(typeof numericFields)[number], number> = {
      grossRentCents: 0,
      cleaningFeeCents: 0,
      platformFeeCents: 0,
      deductibleExpensesCents: 0,
      nonDeductibleExpensesCents: 0,
      nightsCount: 0,
      staysOver90d: 0,
    };

    for (const field of numericFields) {
      const val = m[field];
      if (val === undefined) {
        if (field === "grossRentCents") {
          issues.push(`months[${i}].grossRentCents é obrigatório`);
        } else {
          nums[field] = 0;
        }
      } else if (isNonNegativeInt(val)) {
        nums[field] = val;
      } else {
        issues.push(`months[${i}].${field} deve ser inteiro >= 0`);
      }
    }

    months.push({
      yearMonth,
      propertyId,
      ...nums,
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    source: source as LedgerSource,
    months,
  };
}

export function createLedgerRoutes(
  requireAuth: MiddlewareHandler<AppBindings>,
  requireTier: (tier: "LITE" | "PRO") => MiddlewareHandler<AppBindings>
) {
  const routes = new Hono<AppBindings>();
  // Doc 00 §3: Importador CSV, Fechamento Carnê-Leão e Termômetro Acumulado
  // são exclusivos do SaaS Pro (Lite = ❌). O Dashboard só exibe o acumulado
  // para Pro ativo, então import e summary exigem PRO.
  const guard = [requireAuth, requireTier("PRO")] as const;

  // -------------------------------------------------------------------------
  // POST /api/ledger/import (requireAuth + PRO; upsert idempotente)
  // -------------------------------------------------------------------------
  routes.post("/api/ledger/import", ...guard, async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        { code: "VALIDATION_ERROR", issues: ["JSON inválido"] },
        400
      );
    }

    const validated = validateImportBody(body);
    if (!validated.ok) {
      return c.json(
        { code: "VALIDATION_ERROR", issues: validated.issues },
        400
      );
    }

    const db = createDb(c.env.DB);
    const userId = c.var.user.id;
    const nowMs = c.var.now ? c.var.now() : Date.now();

    // Valida posse de eventuais propertyIds informados
    const requestedPropIds = Array.from(
      new Set(
        validated.months
          .map((m) => m.propertyId)
          .filter((id): id is string => id !== null)
      )
    );
    if (requestedPropIds.length > 0) {
      const ownedProps = await db
        .select({ id: properties.id })
        .from(properties)
        .where(eq(properties.userId, userId));
      const ownedSet = new Set(ownedProps.map((p) => p.id));
      const invalidIds = requestedPropIds.filter((id) => !ownedSet.has(id));
      if (invalidIds.length > 0) {
        return c.json(
          {
            code: "VALIDATION_ERROR",
            issues: [
              `propertyId não encontrado para este usuário: ${invalidIds.join(", ")}`,
            ],
          },
          400
        );
      }
    }

    let createdCount = 0;
    let updatedCount = 0;

    for (const item of validated.months) {
      const existing = (
        await db
          .select({ id: monthlyLedger.id })
          .from(monthlyLedger)
          .where(
            and(
              eq(monthlyLedger.userId, userId),
              eq(monthlyLedger.yearMonth, item.yearMonth),
              eq(monthlyLedger.source, validated.source),
              item.propertyId === null
                ? isNull(monthlyLedger.propertyId)
                : eq(monthlyLedger.propertyId, item.propertyId)
            )
          )
          .limit(1)
      )[0];

      const values = {
        grossRentCents: item.grossRentCents,
        cleaningFeeCents: item.cleaningFeeCents,
        platformFeeCents: item.platformFeeCents,
        deductibleExpensesCents: item.deductibleExpensesCents,
        nonDeductibleExpensesCents: item.nonDeductibleExpensesCents,
        nightsCount: item.nightsCount,
        staysOver90d: item.staysOver90d,
      };

      if (existing) {
        await db
          .update(monthlyLedger)
          .set(values)
          .where(eq(monthlyLedger.id, existing.id));
        updatedCount++;
      } else {
        try {
          await db.insert(monthlyLedger).values({
          id: crypto.randomUUID(),
          userId,
          propertyId: item.propertyId,
          yearMonth: item.yearMonth,
          source: validated.source,
          grossRentCents: item.grossRentCents,
          cleaningFeeCents: item.cleaningFeeCents,
          platformFeeCents: item.platformFeeCents,
          deductibleExpensesCents: item.deductibleExpensesCents,
          nonDeductibleExpensesCents: item.nonDeductibleExpensesCents,
          nightsCount: item.nightsCount,
          staysOver90d: item.staysOver90d,
          createdAt: nowMs,
        });
          createdCount++;
        } catch (err) {
          // Importação concorrente (duplo clique/duas abas): o índice único
          // monthly_ledger_upsert_key_idx barrou o INSERT -> aplica como UPDATE.
          if (!/UNIQUE constraint failed/i.test(String((err as Error)?.message ?? err))) {
            throw err;
          }
          await db
            .update(monthlyLedger)
            .set(values)
            .where(
              and(
                eq(monthlyLedger.userId, userId),
                eq(monthlyLedger.yearMonth, item.yearMonth),
                eq(monthlyLedger.source, validated.source),
                item.propertyId === null
                  ? isNull(monthlyLedger.propertyId)
                  : eq(monthlyLedger.propertyId, item.propertyId)
              )
            );
          updatedCount++;
        }
      }
    }

    return c.json({
      ok: true,
      source: validated.source,
      importedCount: validated.months.length,
      createdCount,
      updatedCount,
    });
  });

  // -------------------------------------------------------------------------
  // GET /api/ledger/summary?year=YYYY (requireAuth + PRO)
  // -------------------------------------------------------------------------
  routes.get("/api/ledger/summary", ...guard, async (c) => {
    const nowMs = c.var.now ? c.var.now() : Date.now();
    const yearParam = c.req.query("year");
    const year = yearParam
      ? Number.parseInt(yearParam, 10)
      : new Date(nowMs).getUTCFullYear();

    if (
      !Number.isInteger(year) ||
      year < 2000 ||
      year > 2100 ||
      (yearParam !== undefined && !/^\d{4}$/.test(yearParam))
    ) {
      return c.json(
        {
          code: "VALIDATION_ERROR",
          issues: ["year deve ser um ano válido no formato YYYY"],
        },
        400
      );
    }

    const db = createDb(c.env.DB);
    const rows = await db
      .select()
      .from(monthlyLedger)
      .where(
        and(
          eq(monthlyLedger.userId, c.var.user.id),
          like(monthlyLedger.yearMonth, `${year}-%`)
        )
      )
      .orderBy(asc(monthlyLedger.yearMonth));

    const byMonth = new Map<
      string,
      {
        yearMonth: string;
        grossRentCents: number;
        cleaningFeeCents: number;
        platformFeeCents: number;
        deductibleExpensesCents: number;
        nonDeductibleExpensesCents: number;
        nightsCount: number;
        staysOver90d: number;
      }
    >();

    for (const row of rows) {
      const existing = byMonth.get(row.yearMonth);
      if (existing) {
        existing.grossRentCents += row.grossRentCents;
        existing.cleaningFeeCents += row.cleaningFeeCents;
        existing.platformFeeCents += row.platformFeeCents;
        existing.deductibleExpensesCents += row.deductibleExpensesCents;
        existing.nonDeductibleExpensesCents += row.nonDeductibleExpensesCents;
        existing.nightsCount += row.nightsCount;
        existing.staysOver90d += row.staysOver90d;
      } else {
        byMonth.set(row.yearMonth, {
          yearMonth: row.yearMonth,
          grossRentCents: row.grossRentCents,
          cleaningFeeCents: row.cleaningFeeCents,
          platformFeeCents: row.platformFeeCents,
          deductibleExpensesCents: row.deductibleExpensesCents,
          nonDeductibleExpensesCents: row.nonDeductibleExpensesCents,
          nightsCount: row.nightsCount,
          staysOver90d: row.staysOver90d,
        });
      }
    }

    const months = Array.from(byMonth.values()).sort((a, b) =>
      a.yearMonth.localeCompare(b.yearMonth)
    );

    const ytdGrossCents = months.reduce(
      (sum, m) => sum + m.grossRentCents + m.cleaningFeeCents,
      0
    );

    return c.json({
      year,
      ytdGrossCents,
      months,
    });
  });

  return routes;
}
