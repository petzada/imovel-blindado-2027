import { and, desc, eq, gt, like, sql } from "drizzle-orm";
import { Hono } from "hono";
import {
  createDb,
  emailLogs,
  entitlements,
  ipcaHistory,
  monthlyLedger,
  user,
} from "../db";
import type { Env } from "../env";
import {
  buildUnsubscribeUrl,
  emailRecipientKey,
  renderE7IpcaAlertEmail,
  UNSUBSCRIBED_TEMPLATE_KEY,
} from "../lib/email-templates";
import { type FetchLike, sendEmail } from "../lib/millionsend";
import type { AppBindings } from "../middleware/require-auth";

export const BCB_IPCA_SERIES_URL =
  "https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados?formato=json&dataInicial=01/01/2025";

export const PF_BASE_THRESHOLD_BRL = 240_000;
export const PF_SURGE_MULTIPLIER = 1.2;
export const SOCIAL_REDUCER_BASE_BRL = 600;
export const FALLBACK_IPCA_REFERENCE_MONTH = "2026-11";
export const FALLBACK_IPCA_CUMULATIVE_FACTOR = 1.0892;

export const E7_ALERT_THRESHOLDS = [75, 90, 100] as const;
export type E7AlertThresholdPct = (typeof E7_ALERT_THRESHOLDS)[number];

export interface BcbRawIpcaEntry {
  data: string; // "dd/mm/aaaa"
  valor: string; // "0,52" ou "0.52"
}

export interface ComputedIpcaPoint {
  yearMonth: string; // "YYYY-MM"
  monthlyRate: number; // em %, ex: 0.52
  cumulativeFactor: number; // produtória acumulada com base 1.0 em 2024-12
}

export interface IpcaLatestResponse {
  referenceMonth: string;
  cumulativeFactor: number;
  pfThresholdBrl: number;
  pfSurgeThresholdBrl: number;
  socialReducerBrl: number;
}

export interface ActiveProLedgerSummary {
  userId: string;
  email: string;
  name: string;
  annualRevenueCents: number;
}

export interface IpcaRepository {
  getLatestIpca(): Promise<ComputedIpcaPoint | null>;
  upsertIpcaPoints(points: ComputedIpcaPoint[], syncedAt: number): Promise<void>;
  listActiveProAnnualRevenues(
    year: string,
    nowMs: number
  ): Promise<ActiveProLedgerSummary[]>;
  hasEmailBeenSent(recipientKey: string, templateKey: string): Promise<boolean>;
  isEmailUnsubscribed?(email: string): Promise<boolean>;
  /** Claim atômico (PK recipient_key + template_key) para evitar duplicidade em execução concorrente. */
  claimEmailSend?(
    recipientKey: string,
    templateKey: string,
    sentAt: number
  ): Promise<boolean>;
  /** Libera o claim em caso de falha transitória no envio. */
  releaseEmailClaim?(recipientKey: string, templateKey: string): Promise<void>;
  recordEmailSent(
    recipientKey: string,
    templateKey: string,
    millionsendId: string,
    sentAt: number
  ): Promise<void>;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/**
 * Converte data no formato BCB ("dd/mm/aaaa") para "YYYY-MM".
 */
export function parseBcbDateToYearMonth(dateStr: string): string {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Data BCB inválida: "${dateStr}"`);
  }
  const [, , month, year] = match;
  return `${year}-${month}`;
}

/**
 * Calcula a produtória acumulada do IPCA a partir do payload bruto do BCB SGS 433.
 *
 * Convenção de base:
 * - Base 1.000000 em 2024-12 (dez/2024).
 * - Para cada mês i >= 2025-01 em ordem cronológica:
 *   cumulativeFactor_i = cumulativeFactor_{i-1} * (1 + monthlyRate_i / 100)
 * - Entradas duplicadas para o mesmo YYYY-MM mantêm o último valor informado.
 */
export function parseBcbIpcaPayload(
  rawEntries: BcbRawIpcaEntry[]
): ComputedIpcaPoint[] {
  const byMonth = new Map<string, number>();

  for (const entry of rawEntries) {
    if (!entry?.data || entry.valor === undefined || entry.valor === null) {
      continue;
    }
    const yearMonth = parseBcbDateToYearMonth(entry.data);
    const normalizedRate = Number(String(entry.valor).trim().replace(",", "."));
    if (!Number.isFinite(normalizedRate)) {
      throw new Error(
        `Valor IPCA inválido para ${yearMonth}: "${entry.valor}"`
      );
    }
    byMonth.set(yearMonth, normalizedRate);
  }

  const sortedMonths = Array.from(byMonth.keys()).sort();
  let runningFactor = 1.0;
  const result: ComputedIpcaPoint[] = [];

  for (const yearMonth of sortedMonths) {
    const monthlyRate = byMonth.get(yearMonth)!;
    runningFactor *= 1 + monthlyRate / 100;
    result.push({
      yearMonth,
      monthlyRate,
      cumulativeFactor: roundTo(runningFactor, 6),
    });
  }

  return result;
}

export function computeIpcaThresholds(
  referenceMonth: string,
  cumulativeFactor: number
): IpcaLatestResponse {
  return {
    referenceMonth,
    cumulativeFactor,
    pfThresholdBrl: roundTo(PF_BASE_THRESHOLD_BRL * cumulativeFactor, 2),
    pfSurgeThresholdBrl: roundTo(
      PF_BASE_THRESHOLD_BRL * cumulativeFactor * PF_SURGE_MULTIPLIER,
      2
    ),
    socialReducerBrl: roundTo(SOCIAL_REDUCER_BASE_BRL * cumulativeFactor, 2),
  };
}

/**
 * Retorna o maior degrau de alerta (75%, 90% ou 100%) atingido pela receita anual
 * em relação ao teto PF corrigido pelo IPCA, ou `null` se abaixo de 75%.
 */
export function resolveHighestThresholdCrossed(
  annualRevenueBrl: number,
  pfThresholdBrl: number
): E7AlertThresholdPct | null {
  if (pfThresholdBrl <= 0 || annualRevenueBrl <= 0) {
    return null;
  }
  const pctUsed = (annualRevenueBrl / pfThresholdBrl) * 100;
  if (pctUsed >= 100) return 100;
  if (pctUsed >= 90) return 90;
  if (pctUsed >= 75) return 75;
  return null;
}

export async function fetchIpcaSeries(
  fetchImpl: FetchLike = fetch
): Promise<ComputedIpcaPoint[]> {
  const response = await fetchImpl(BCB_IPCA_SERIES_URL, {
    method: "GET",
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `BCB SGS 433 API error (${response.status}): ${body.slice(0, 300)}`
    );
  }

  const payload = (await response.json()) as BcbRawIpcaEntry[];
  if (!Array.isArray(payload)) {
    throw new Error("BCB SGS 433 retornou formato inesperado (esperado array)");
  }

  return parseBcbIpcaPayload(payload);
}

export function createD1IpcaRepository(d1: D1Database): IpcaRepository {
  const db = createDb(d1);

  return {
    async getLatestIpca() {
      const rows = await db
        .select()
        .from(ipcaHistory)
        .orderBy(desc(ipcaHistory.yearMonth))
        .limit(1);

      const row = rows[0];
      if (!row) return null;
      return {
        yearMonth: row.yearMonth,
        monthlyRate: row.monthlyRate,
        cumulativeFactor: row.cumulativeFactor,
      };
    },

    async upsertIpcaPoints(points, syncedAt) {
      for (const point of points) {
        await db
          .insert(ipcaHistory)
          .values({
            yearMonth: point.yearMonth,
            monthlyRate: point.monthlyRate,
            cumulativeFactor: point.cumulativeFactor,
            syncedAt,
          })
          .onConflictDoUpdate({
            target: ipcaHistory.yearMonth,
            set: {
              monthlyRate: point.monthlyRate,
              cumulativeFactor: point.cumulativeFactor,
              syncedAt,
            },
          });
      }
    },

    async listActiveProAnnualRevenues(year, nowMs) {
      const rows = await db
        .select({
          userId: user.id,
          email: user.email,
          name: user.name,
          annualRevenueCents: sql<number>`coalesce(sum(${monthlyLedger.grossRentCents} + ${monthlyLedger.cleaningFeeCents}), 0)`,
        })
        .from(entitlements)
        .innerJoin(user, eq(user.id, entitlements.userId))
        .innerJoin(
          monthlyLedger,
          and(
            eq(monthlyLedger.userId, entitlements.userId),
            like(monthlyLedger.yearMonth, `${year}-%`)
          )
        )
        .where(
          and(
            eq(entitlements.tier, "PRO"),
            gt(entitlements.proExpiresAt, nowMs)
          )
        )
        .groupBy(user.id, user.email, user.name);

      return rows.map((row) => ({
        userId: row.userId,
        email: row.email,
        name: row.name,
        annualRevenueCents: Number(row.annualRevenueCents ?? 0),
      }));
    },

    async hasEmailBeenSent(recipientKey, templateKey) {
      const rows = await db
        .select({ recipientKey: emailLogs.recipientKey })
        .from(emailLogs)
        .where(
          and(
            eq(emailLogs.recipientKey, recipientKey),
            eq(emailLogs.templateKey, templateKey)
          )
        )
        .limit(1);
      return rows.length > 0;
    },

    async isEmailUnsubscribed(email) {
      const rows = await db
        .select({ recipientKey: emailLogs.recipientKey })
        .from(emailLogs)
        .where(
          and(
            eq(emailLogs.recipientKey, emailRecipientKey(email)),
            eq(emailLogs.templateKey, UNSUBSCRIBED_TEMPLATE_KEY)
          )
        )
        .limit(1);
      return rows.length > 0;
    },

    async claimEmailSend(recipientKey, templateKey, sentAt) {
      try {
        await db.insert(emailLogs).values({
          recipientKey,
          templateKey,
          millionsendId: null,
          sentAt,
        });
        return true;
      } catch {
        return false;
      }
    },

    async releaseEmailClaim(recipientKey, templateKey) {
      await db
        .delete(emailLogs)
        .where(
          and(
            eq(emailLogs.recipientKey, recipientKey),
            eq(emailLogs.templateKey, templateKey)
          )
        );
    },

    async recordEmailSent(recipientKey, templateKey, millionsendId, sentAt) {
      await db
        .insert(emailLogs)
        .values({
          recipientKey,
          templateKey,
          millionsendId,
          sentAt,
        })
        .onConflictDoUpdate({
          target: [emailLogs.recipientKey, emailLogs.templateKey],
          set: { millionsendId },
        });
    },
  };
}

export interface SyncIpcaResult {
  syncedCount: number;
  previousLatestMonth: string | null;
  latest: ComputedIpcaPoint | null;
  isNewMonth: boolean;
}

export async function syncIpcaHistory(
  repo: IpcaRepository,
  fetchImpl: FetchLike = fetch,
  nowMs: number = Date.now()
): Promise<SyncIpcaResult> {
  const previousLatest = await repo.getLatestIpca();
  const points = await fetchIpcaSeries(fetchImpl);

  if (points.length === 0) {
    return {
      syncedCount: 0,
      previousLatestMonth: previousLatest?.yearMonth ?? null,
      latest: previousLatest,
      isNewMonth: false,
    };
  }

  await repo.upsertIpcaPoints(points, nowMs);
  const latest = points[points.length - 1]!;
  const previousLatestMonth = previousLatest?.yearMonth ?? null;
  const isNewMonth =
    previousLatestMonth === null || latest.yearMonth > previousLatestMonth;

  return {
    syncedCount: points.length,
    previousLatestMonth,
    latest,
    isNewMonth,
  };
}

export interface IpCaCronRunResult {
  sync: SyncIpcaResult;
  alertsSent: number;
  alertsSkipped: number;
  alertsFailed: number;
}

export async function runIpcaCronJob(
  env: Env,
  options: {
    repo?: IpcaRepository;
    fetchImpl?: FetchLike;
    nowMs?: number;
  } = {}
): Promise<IpCaCronRunResult> {
  const repo = options.repo ?? createD1IpcaRepository(env.DB);
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? Date.now();

  const sync = await syncIpcaHistory(repo, fetchImpl, nowMs);
  if (!sync.isNewMonth || !sync.latest) {
    return { sync, alertsSent: 0, alertsSkipped: 0, alertsFailed: 0 };
  }

  const thresholds = computeIpcaThresholds(
    sync.latest.yearMonth,
    sync.latest.cumulativeFactor
  );
  const referenceYear = sync.latest.yearMonth.slice(0, 4);
  const activeProUsers = await repo.listActiveProAnnualRevenues(
    referenceYear,
    nowMs
  );

  let alertsSent = 0;
  let alertsSkipped = 0;
  let alertsFailed = 0;

  for (const proUser of activeProUsers) {
    const annualRevenueBrl = proUser.annualRevenueCents / 100;
    const crossedPct = resolveHighestThresholdCrossed(
      annualRevenueBrl,
      thresholds.pfThresholdBrl
    );
    if (!crossedPct) {
      continue;
    }

    const templateKey = `E7_${referenceYear}_${crossedPct}`;
    const monthLockKey = `E7_MONTH_${sync.latest.yearMonth}`;
    if (
      repo.isEmailUnsubscribed &&
      (await repo.isEmailUnsubscribed(proUser.email))
    ) {
      alertsSkipped += 1;
      continue;
    }

    const alreadySent = await repo.hasEmailBeenSent(
      proUser.userId,
      templateKey
    );
    if (alreadySent) {
      alertsSkipped += 1;
      continue;
    }

    // Claim atômico por usuário/degrau e por usuário/mês (evita duplicado em execução concorrente)
    let claimedTemplate = false;
    let claimedMonth = false;
    if (repo.claimEmailSend) {
      claimedMonth = await repo.claimEmailSend(
        proUser.userId,
        monthLockKey,
        nowMs
      );
      if (!claimedMonth) {
        alertsSkipped += 1;
        continue;
      }
      claimedTemplate = await repo.claimEmailSend(
        proUser.userId,
        templateKey,
        nowMs
      );
      if (!claimedTemplate) {
        if (repo.releaseEmailClaim) {
          await repo
            .releaseEmailClaim(proUser.userId, monthLockKey)
            .catch(() => undefined);
        }
        alertsSkipped += 1;
        continue;
      }
    }

    const pctUsedFormatted = roundTo(
      (annualRevenueBrl / thresholds.pfThresholdBrl) * 100,
      1
    );
    const appUrl = `${(env.BETTER_AUTH_URL ?? "http://localhost:8787").replace(/\/$/, "")}/app`;
    let unsubscribeUrl: string | undefined;
    try {
      unsubscribeUrl = await buildUnsubscribeUrl(env, proUser.email);
    } catch {
      unsubscribeUrl = undefined;
    }
    const rendered = renderE7IpcaAlertEmail({
      recipientName: proUser.name,
      referenceMonth: sync.latest.yearMonth,
      referenceYear,
      cumulativeFactor: sync.latest.cumulativeFactor,
      pfThresholdBrl: thresholds.pfThresholdBrl,
      pfSurgeThresholdBrl: thresholds.pfSurgeThresholdBrl,
      annualRevenueBrl,
      pctUsedFormatted,
      crossedPct,
      appUrl,
      unsubscribeUrl,
    });

    let sent: Awaited<ReturnType<typeof sendEmail>>;
    try {
      sent = await sendEmail(
        env,
        {
          to: proUser.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          idempotencyKey: `${proUser.userId}:${templateKey}:${sync.latest.yearMonth}`,
        },
        fetchImpl
      );
    } catch (error) {
      // Falha de um destinatário não interrompe os demais; libera os claims para retentativa.
      if (repo.releaseEmailClaim) {
        if (claimedTemplate) {
          await repo
            .releaseEmailClaim(proUser.userId, templateKey)
            .catch(() => undefined);
        }
        if (claimedMonth) {
          await repo
            .releaseEmailClaim(proUser.userId, monthLockKey)
            .catch(() => undefined);
        }
      }
      console.error("[cron-ipca] falha ao enviar E7", proUser.userId, error);
      alertsFailed += 1;
      continue;
    }

    await repo.recordEmailSent(proUser.userId, templateKey, sent.id, nowMs);
    alertsSent += 1;
  }

  return { sync, alertsSent, alertsSkipped, alertsFailed };
}

export function createPublicIpcaRoutes(
  getRepo: (env: Env) => IpcaRepository = (env) => createD1IpcaRepository(env.DB)
) {
  const routes = new Hono<AppBindings>();

  routes.get("/api/public/ipca-latest", async (c) => {
    const repo = getRepo(c.env);
    const latest = await repo.getLatestIpca();

    const referenceMonth =
      latest?.yearMonth ?? FALLBACK_IPCA_REFERENCE_MONTH;
    const cumulativeFactor =
      latest?.cumulativeFactor ?? FALLBACK_IPCA_CUMULATIVE_FACTOR;

    const payload = computeIpcaThresholds(referenceMonth, cumulativeFactor);
    c.header("Cache-Control", "public, max-age=43200");
    return c.json(payload);
  });

  return routes;
}
