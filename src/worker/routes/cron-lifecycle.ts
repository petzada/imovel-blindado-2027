import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  createDb,
  type Database,
  emailLogs,
} from "../db";
import type { Env } from "../env";
import {
  buildUnsubscribeUrl,
  emailRecipientKey,
  escapeHtml,
  renderE2Abandonment1hEmail,
  renderE3Abandonment24hEmail,
  renderE4DownsellBridgeDay3Email,
  renderE5UpgradeDay2Email,
  renderE6UpgradeDay6Email,
  UNSUBSCRIBED_TEMPLATE_KEY,
  verifyUnsubscribeToken,
} from "../lib/email-templates";
import { type FetchLike, sendEmail } from "../lib/millionsend";
import type { AppBindings } from "../middleware/require-auth";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Janelas semiabertas e disjuntas [min, max): um contato nunca recebe dois
// e-mails da mesma sequência na mesma execução (ex.: E2+E3 ou E5+E6 juntos
// após uma falha de cron ou no 1º deploy com base antiga).
export const E2_MIN_AGE_MS = 1 * HOUR_MS;
export const E2_MAX_AGE_MS = 24 * HOUR_MS;
export const E3_MIN_AGE_MS = 24 * HOUR_MS;
export const E3_MAX_AGE_MS = 14 * DAY_MS;
export const E4_MIN_AGE_MS = 3 * DAY_MS;
export const E4_MAX_AGE_MS = 14 * DAY_MS;
export const E5_MIN_AGE_MS = 2 * DAY_MS;
export const E5_MAX_AGE_MS = 6 * DAY_MS;
export const E6_MIN_AGE_MS = 6 * DAY_MS;
export const E6_MAX_AGE_MS = 14 * DAY_MS;

export const TEMPLATE_E2_ABANDON_1H = "E2_ABANDON_1H";
export const TEMPLATE_E3_ABANDON_24H = "E3_ABANDON_24H";
export const TEMPLATE_E4_DOWNSELL_BRIDGE = "E4_DOWNSELL_BRIDGE";
export const TEMPLATE_E5_LITE_UPGRADE_D2 = "E5_LITE_UPGRADE_D2";
export const TEMPLATE_E6_LITE_UPGRADE_D6 = "E6_LITE_UPGRADE_D6";

/**
 * Tamanho padrão de cada lote SQL (`LIMIT`). Mantém o uso de memória do Worker
 * muito abaixo do limite de 128 MB mesmo com bases grandes.
 */
export const LIFECYCLE_BATCH_SIZE = 100;

/**
 * Orçamento máximo de operações (consultas D1 + envios HTTP MillionSend) por
 * invocação do cron. Cloudflare Workers impõe ~1000 subrequests por execução;
 * parar em ~800 deixa margem segura de ~200 operações. Como o cron roda de
 * forma recorrente (horário `0 * * * *` para E2/E3 e diário `0 14 * * *` para
 * E2/E3/E4/E5/E6) e as queries filtram `NOT EXISTS (email_logs ...)`, qualquer
 * restante é retomado automaticamente na próxima execução sem duplicação.
 */
export const LIFECYCLE_MAX_OPERATIONS = 800;

const OPS_PER_BATCH_QUERY = 1; // 1 SELECT paginado por lote
const OPS_PER_DISPATCH = 3; // 1 INSERT claim + 1 fetch MillionSend + 1 UPDATE/DELETE email_logs

export interface LifecycleCronOptions {
  fetchImpl?: FetchLike;
  /** Quando true, executa apenas recuperação de abandono (E2/E3) — ideal para cron horário. */
  onlyAbandonment?: boolean;
  /** Tamanho de cada lote SQL (padrão: LIFECYCLE_BATCH_SIZE = 100). */
  batchSize?: number;
  /** Orçamento máximo de operações D1 + envio por execução (padrão: LIFECYCLE_MAX_OPERATIONS = 800). */
  maxOperations?: number;
}

export interface LifecycleCronResult {
  sent: {
    E2: number;
    E3: number;
    E4: number;
    E5: number;
    E6: number;
  };
  /** Duplicatas bloqueadas pelo claim atômico (ex.: execução concorrente). Candidatos já enviados são excluídos antes no SQL. */
  skippedDuplicate: number;
  /** Mantido por compatibilidade; descadastrados são filtrados diretamente no SQL via `NOT EXISTS (email_logs ...)`. */
  skippedUnsubscribed: number;
  failed: number;
  /** Total de operações D1 + envios HTTP consumidas nesta execução. */
  operationsUsed: number;
  /** Indica se a execução foi interrompida por atingir o orçamento e retomará no próximo cron. */
  budgetExhausted: boolean;
}

interface OperationBudget {
  readonly max: number;
  used: number;
  exhausted: boolean;
  canSpend(ops: number): boolean;
  spend(ops: number): void;
  markExhausted(): void;
}

function createOperationBudget(maxOperations: number): OperationBudget {
  return {
    max: maxOperations,
    used: 0,
    exhausted: false,
    canSpend(ops: number): boolean {
      return !this.exhausted && this.used + ops <= this.max;
    },
    spend(ops: number): void {
      this.used += ops;
    },
    markExhausted(): void {
      this.exhausted = true;
    },
  };
}

interface AbandonmentRow {
  email: string;
  abandoned_at: number;
  answers_json: string | null;
  computed_preview_json: string | null;
  customer_name: string | null;
}

interface ExpressRow {
  email: string;
  created_at: number;
  answers_json: string | null;
  computed_preview_json: string | null;
}

interface LiteUserRow {
  user_id: string;
  email: string;
  name: string;
  reference_ms: number;
}

async function claimEmailLog(
  db: Database,
  recipientKey: string,
  templateKey: string,
  sentAt: number,
  budget: OperationBudget,
): Promise<boolean> {
  budget.spend(1);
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
}

async function releaseEmailLog(
  db: Database,
  recipientKey: string,
  templateKey: string,
  budget: OperationBudget,
): Promise<void> {
  budget.spend(1);
  await db
    .delete(emailLogs)
    .where(
      and(
        eq(emailLogs.recipientKey, recipientKey),
        eq(emailLogs.templateKey, templateKey),
      ),
    );
}

async function updateEmailLogId(
  db: Database,
  recipientKey: string,
  templateKey: string,
  millionsendId: string,
  budget: OperationBudget,
): Promise<void> {
  budget.spend(1);
  await db
    .update(emailLogs)
    .set({ millionsendId })
    .where(
      and(
        eq(emailLogs.recipientKey, recipientKey),
        eq(emailLogs.templateKey, templateKey),
      ),
    );
}

type DispatchOutcome = "SENT" | "DUPLICATE" | "FAILED";

/**
 * Claim atômico em `email_logs` (PK recipient_key+template_key) → envio →
 * gravação do id. O claim só é desfeito se o ENVIO falhar; falha ao gravar o
 * `millionsend_id` depois de um envio bem-sucedido mantém o claim (nunca reenvia).
 * Consome até 3 operações do orçamento (1 INSERT + 1 fetch + 1 UPDATE/DELETE).
 */
async function dispatchLifecycleEmail(
  db: Database,
  env: Env,
  fetchImpl: FetchLike,
  budget: OperationBudget,
  params: {
    recipientKey: string;
    templateKey: string;
    to: string;
    nowMs: number;
    render: (unsubscribeUrl: string) => { subject: string; html: string; text: string };
  },
): Promise<DispatchOutcome> {
  const { recipientKey, templateKey, to, nowMs } = params;
  if (!(await claimEmailLog(db, recipientKey, templateKey, nowMs, budget))) {
    return "DUPLICATE";
  }

  let sentId: string;
  try {
    const unsubscribeUrl = await buildUnsubscribeUrl(env, to);
    const rendered = params.render(unsubscribeUrl);
    budget.spend(1);
    const sent = await sendEmail(
      env,
      {
        to,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        idempotencyKey: `lifecycle:${recipientKey}:${templateKey}`,
      },
      fetchImpl,
    );
    sentId = sent.id;
  } catch (err) {
    await releaseEmailLog(db, recipientKey, templateKey, budget).catch(() => undefined);
    console.error(
      `[cron-lifecycle] falha ao enviar ${templateKey}`,
      err instanceof Error ? err.message : String(err),
    );
    return "FAILED";
  }

  try {
    await updateEmailLogId(db, recipientKey, templateKey, sentId, budget);
  } catch (err) {
    console.error(
      `[cron-lifecycle] e-mail ${templateKey} enviado, mas falhou ao gravar millionsend_id`,
      err instanceof Error ? err.message : String(err),
    );
  }
  return "SENT";
}

function extractQuizPreviewMetadata(
  answersJson: string | null,
  computedPreviewJson: string | null,
): {
  name: string | null;
  completedAt?: number;
  pfThresholdBrl?: number;
  riskStatus?: string | null;
} {
  let name: string | null = null;
  let completedAt: number | undefined;
  let pfThresholdBrl: number | undefined;
  let riskStatus: string | null = null;

  if (answersJson) {
    try {
      const parsedAnswers = JSON.parse(answersJson) as {
        answers?: { name?: string };
        name?: string;
        completedAt?: unknown;
      };
      if (
        typeof parsedAnswers?.completedAt === "number" &&
        Number.isFinite(parsedAnswers.completedAt)
      ) {
        completedAt = parsedAnswers.completedAt;
      }
      const rawName = parsedAnswers?.answers?.name ?? parsedAnswers?.name;
      if (typeof rawName === "string" && rawName.trim()) {
        name = rawName.trim();
      }
    } catch {
      // Ignora JSON inválido
    }
  }

  if (computedPreviewJson) {
    try {
      const parsedPreview = JSON.parse(computedPreviewJson) as {
        preDiagnosis?: {
          pfTrigger?: {
            status?: string;
            thresholdRevenueAnnual?: number;
          };
        };
      };
      const trigger = parsedPreview?.preDiagnosis?.pfTrigger;
      if (typeof trigger?.thresholdRevenueAnnual === "number") {
        pfThresholdBrl = trigger.thresholdRevenueAnnual;
      }
      if (typeof trigger?.status === "string") {
        riskStatus = trigger.status;
      }
    } catch {
      // Ignora JSON inválido
    }
  }

  return { name, completedAt, pfThresholdBrl, riskStatus };
}

function tally(
  result: LifecycleCronResult,
  key: keyof LifecycleCronResult["sent"],
  outcome: DispatchOutcome,
): void {
  if (outcome === "SENT") result.sent[key] += 1;
  else if (outcome === "DUPLICATE") result.skippedDuplicate += 1;
  else result.failed += 1;
}

/**
 * Seleciona um lote de candidatos de abandono (E2 ou E3) diretamente no SQL:
 * - Une quizzes Funil A completos (usando `completedAt` quando presente) e pedidos PENDING
 *   dentro da janela global de abandono `(nowMs - E3_MAX_AGE_MS, nowMs - E2_MIN_AGE_MS]`.
 * - Agrupa por e-mail normalizado pegando o menor `abandoned_at` e aplica a janela disjunta
 *   `HAVING MIN(abandoned_at) > windowMinExclusive AND MIN(abandoned_at) <= windowMaxInclusive`.
 * - Exclui no próprio SQL quem já recebeu o template, quem está `UNSUBSCRIBED` e quem já
 *   possui pedido pago (`status = 'PAID' AND refund_status = 'NONE'`).
 * - Paginação por keyset cursor `(abandoned_at, email)` com `LIMIT`.
 */
async function fetchAbandonmentBatch(
  d1: D1Database,
  params: {
    globalMaxCreatedAt: number;
    globalMinCreatedAt: number;
    windowMinExclusive: number;
    windowMaxInclusive: number;
    templateKey: string;
    cursor: { abandonedAt: number; email: string } | null;
    limit: number;
  },
): Promise<AbandonmentRow[]> {
  const cursorClause = params.cursor
    ? "AND (g.first_abandoned_at > ? OR (g.first_abandoned_at = ? AND g.norm_email > ?))"
    : "";

  const sql = `
    WITH raw_abandonments AS (
      SELECT
        lower(trim(qs.email)) AS norm_email,
        CASE
          WHEN json_valid(qs.answers_json)
            AND typeof(json_extract(qs.answers_json, '$.completedAt')) IN ('integer', 'real')
            AND json_extract(qs.answers_json, '$.completedAt') > qs.created_at
          THEN CAST(json_extract(qs.answers_json, '$.completedAt') AS INTEGER)
          ELSE qs.created_at
        END AS abandoned_at,
        qs.answers_json AS answers_json,
        qs.computed_preview_json AS computed_preview_json,
        NULL AS customer_name
      FROM quiz_sessions qs
      WHERE qs.funnel = 'FUNNEL_A'
        AND qs.email IS NOT NULL
        AND trim(qs.email) != ''
        AND qs.computed_preview_json IS NOT NULL
        AND qs.converted_user_id IS NULL
        AND qs.created_at <= ?
        AND qs.created_at > ?
      UNION ALL
      SELECT
        lower(trim(o.customer_email)) AS norm_email,
        o.created_at AS abandoned_at,
        NULL AS answers_json,
        NULL AS computed_preview_json,
        o.customer_name AS customer_name
      FROM orders o
      WHERE o.status = 'PENDING'
        AND o.customer_email IS NOT NULL
        AND trim(o.customer_email) != ''
        AND o.created_at <= ?
        AND o.created_at > ?
    ),
    grouped AS (
      SELECT
        norm_email,
        MIN(abandoned_at) AS first_abandoned_at,
        MAX(answers_json) AS answers_json,
        MAX(computed_preview_json) AS computed_preview_json,
        MAX(customer_name) AS customer_name
      FROM raw_abandonments
      GROUP BY norm_email
      HAVING MIN(abandoned_at) > ?
         AND MIN(abandoned_at) <= ?
    )
    SELECT
      g.norm_email AS email,
      g.first_abandoned_at AS abandoned_at,
      g.answers_json AS answers_json,
      g.computed_preview_json AS computed_preview_json,
      g.customer_name AS customer_name
    FROM grouped g
    WHERE NOT EXISTS (
      SELECT 1 FROM email_logs el
      WHERE el.recipient_key = 'email:' || g.norm_email
        AND el.template_key IN (?, ?)
    )
    -- Pagante não estornado pelo e-mail do pedido OU pelo e-mail da conta.
    -- Dois NOT EXISTS (em vez de OR) para usar os índices de expressão da 0006;
    -- CROSS JOIN fixa a ordem user → orders (SQLite não reordena CROSS JOIN).
    AND NOT EXISTS (
      SELECT 1 FROM orders po
      WHERE po.status = 'PAID'
        AND po.refund_status = 'NONE'
        AND lower(trim(po.customer_email)) = g.norm_email
    )
    AND NOT EXISTS (
      SELECT 1
      FROM user pu
      CROSS JOIN orders po
      WHERE lower(trim(pu.email)) = g.norm_email
        AND po.user_id = pu.id
        AND po.status = 'PAID'
        AND po.refund_status = 'NONE'
    )
    ${cursorClause}
    ORDER BY g.first_abandoned_at ASC, g.norm_email ASC
    LIMIT ?
  `;

  const bindings: unknown[] = [
    params.globalMaxCreatedAt,
    params.globalMinCreatedAt,
    params.globalMaxCreatedAt,
    params.globalMinCreatedAt,
    params.windowMinExclusive,
    params.windowMaxInclusive,
    params.templateKey,
    UNSUBSCRIBED_TEMPLATE_KEY,
  ];
  if (params.cursor) {
    bindings.push(
      params.cursor.abandonedAt,
      params.cursor.abandonedAt,
      params.cursor.email,
    );
  }
  bindings.push(params.limit);

  const res = await d1.prepare(sql).bind(...bindings).all<AbandonmentRow>();
  return res.results ?? [];
}

/**
 * Seleciona um lote de leads SAAS_EXPRESS elegíveis para E4 (Dia 3 até <Dia 14),
 * filtrando no SQL `NOT EXISTS (email_logs)`, unsubscribe, pedidos pagos e PRO ativo.
 */
async function fetchExpressDownsellBatch(
  d1: D1Database,
  params: {
    nowMs: number;
    windowMinExclusive: number;
    windowMaxInclusive: number;
    cursor: { createdAt: number; email: string } | null;
    limit: number;
  },
): Promise<ExpressRow[]> {
  const cursorClause = params.cursor
    ? "AND (g.first_created_at > ? OR (g.first_created_at = ? AND g.norm_email > ?))"
    : "";

  const sql = `
    WITH grouped AS (
      SELECT
        lower(trim(qs.email)) AS norm_email,
        MIN(qs.created_at) AS first_created_at,
        MAX(qs.answers_json) AS answers_json,
        MAX(qs.computed_preview_json) AS computed_preview_json
      FROM quiz_sessions qs
      WHERE qs.funnel = 'SAAS_EXPRESS'
        AND qs.email IS NOT NULL
        AND trim(qs.email) != ''
        AND qs.converted_user_id IS NULL
        AND qs.created_at <= ?
        AND qs.created_at > ?
      GROUP BY lower(trim(qs.email))
    )
    SELECT
      g.norm_email AS email,
      g.first_created_at AS created_at,
      g.answers_json AS answers_json,
      g.computed_preview_json AS computed_preview_json
    FROM grouped g
    WHERE NOT EXISTS (
      SELECT 1 FROM email_logs el
      WHERE el.recipient_key = 'email:' || g.norm_email
        AND el.template_key IN (?, ?)
    )
    -- Pagante não estornado pelo e-mail do pedido OU pelo e-mail da conta.
    -- Dois NOT EXISTS (em vez de OR) para usar os índices de expressão da 0006;
    -- CROSS JOIN fixa a ordem user → orders (SQLite não reordena CROSS JOIN).
    AND NOT EXISTS (
      SELECT 1 FROM orders po
      WHERE po.status = 'PAID'
        AND po.refund_status = 'NONE'
        AND lower(trim(po.customer_email)) = g.norm_email
    )
    AND NOT EXISTS (
      SELECT 1
      FROM user pu
      CROSS JOIN orders po
      WHERE lower(trim(pu.email)) = g.norm_email
        AND po.user_id = pu.id
        AND po.status = 'PAID'
        AND po.refund_status = 'NONE'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM user pu
      CROSS JOIN entitlements pe
      WHERE lower(trim(pu.email)) = g.norm_email
        AND pe.user_id = pu.id
        AND pe.tier = 'PRO'
        AND pe.pro_expires_at > ?
    )
    ${cursorClause}
    ORDER BY g.first_created_at ASC, g.norm_email ASC
    LIMIT ?
  `;

  const bindings: unknown[] = [
    params.windowMaxInclusive,
    params.windowMinExclusive,
    TEMPLATE_E4_DOWNSELL_BRIDGE,
    UNSUBSCRIBED_TEMPLATE_KEY,
    params.nowMs,
  ];
  if (params.cursor) {
    bindings.push(
      params.cursor.createdAt,
      params.cursor.createdAt,
      params.cursor.email,
    );
  }
  bindings.push(params.limit);

  const res = await d1.prepare(sql).bind(...bindings).all<ExpressRow>();
  return res.results ?? [];
}

/**
 * Seleciona um lote de usuários LITE sem PRO ativo na janela temporal de E5 ou E6,
 * filtrando no SQL `NOT EXISTS (email_logs)` (chave `user_id` para o template e
 * `email:<email>` para `UNSUBSCRIBED`).
 */
async function fetchLiteUpgradeBatch(
  d1: D1Database,
  params: {
    nowMs: number;
    windowMinExclusive: number;
    windowMaxInclusive: number;
    templateKey: string;
    cursor: { referenceMs: number; userId: string } | null;
    limit: number;
  },
): Promise<LiteUserRow[]> {
  const cursorClause = params.cursor
    ? "AND (reference_ms > ? OR (reference_ms = ? AND user_id > ?))"
    : "";

  const sql = `
    WITH lite_candidates AS (
      SELECT
        u.id AS user_id,
        lower(trim(u.email)) AS norm_email,
        u.name AS name,
        COALESCE(
          (
            SELECT MIN(COALESCE(o.paid_at, o.created_at))
            FROM orders o
            WHERE o.user_id = u.id
              AND o.status = 'PAID'
              AND o.refund_status = 'NONE'
          ),
          u.created_at
        ) AS reference_ms
      FROM entitlements e
      INNER JOIN user u ON u.id = e.user_id
      WHERE e.tier = 'LITE'
        AND (e.pro_expires_at IS NULL OR e.pro_expires_at <= ?)
        AND u.email IS NOT NULL
        AND trim(u.email) != ''
        AND NOT EXISTS (
          SELECT 1 FROM email_logs el
          WHERE el.recipient_key = u.id
            AND el.template_key = ?
        )
        AND NOT EXISTS (
          SELECT 1 FROM email_logs el
          WHERE el.recipient_key = 'email:' || lower(trim(u.email))
            AND el.template_key = ?
        )
    )
    SELECT
      user_id,
      norm_email AS email,
      name,
      reference_ms
    FROM lite_candidates
    WHERE reference_ms > ?
      AND reference_ms <= ?
      ${cursorClause}
    ORDER BY reference_ms ASC, user_id ASC
    LIMIT ?
  `;

  const bindings: unknown[] = [
    params.nowMs,
    params.templateKey,
    UNSUBSCRIBED_TEMPLATE_KEY,
    params.windowMinExclusive,
    params.windowMaxInclusive,
  ];
  if (params.cursor) {
    bindings.push(
      params.cursor.referenceMs,
      params.cursor.referenceMs,
      params.cursor.userId,
    );
  }
  bindings.push(params.limit);

  const res = await d1.prepare(sql).bind(...bindings).all<LiteUserRow>();
  return res.results ?? [];
}

/**
 * Executa o ciclo de e-mails R1/R2 (E2, E3, E4, E5, E6) com consultas SQL
 * filtradas por janela temporal, `NOT EXISTS (email_logs ...)` (deduplicação +
 * unsubscribe no SQL), lotes de tamanho fixo (`LIFECYCLE_BATCH_SIZE = 100`) e
 * orçamento de operações (`LIFECYCLE_MAX_OPERATIONS = 800`):
 *
 * - E2 (+1h até <24h) e E3 (+24h até <14d): quiz Funil A completo sem pedido
 *   pago OU pedido PENDING sem pedido pago.
 * - E4 (Dia 3 até <Dia 14): leads `SAAS_EXPRESS` sem pedido pago nem PRO ativo.
 * - E5 (Dia 2 até <Dia 6) e E6 (Dia 6 até <Dia 14): usuários LITE sem PRO ativo.
 * - Deduplicação estrita via `email_logs (recipient_key, template_key)` com claim
 *   atômico 1x; o claim só é desfeito se o envio falhar.
 * - Retomada automática: quando o orçamento de ~800 operações é atingido, a
 *   execução encerra de forma limpa (`budgetExhausted = true`) e a próxima
 *   execução do cron (horário `0 * * * *` ou diário `0 14 * * *`) retoma pelos
 *   candidatos pendentes graças ao `NOT EXISTS (email_logs ...)`.
 */
export async function runLifecycleCron(
  env: Env,
  nowMs: number = Date.now(),
  options: LifecycleCronOptions = {},
): Promise<LifecycleCronResult> {
  const db = createDb(env.DB);
  const fetchImpl = options.fetchImpl ?? fetch;
  const batchSize = Math.max(
    1,
    Math.min(500, Math.floor(options.batchSize ?? LIFECYCLE_BATCH_SIZE)),
  );
  const maxOperations = Math.max(
    OPS_PER_BATCH_QUERY + OPS_PER_DISPATCH,
    Math.floor(options.maxOperations ?? LIFECYCLE_MAX_OPERATIONS),
  );
  const budget = createOperationBudget(maxOperations);

  const baseUrl = (env.BETTER_AUTH_URL?.trim() || "http://localhost:8787").replace(
    /\/$/,
    "",
  );
  const checkoutUrl = `${baseUrl}/checkout`;
  const liteOfferUrl = `${baseUrl}/?utm_source=email&utm_medium=lifecycle&utm_campaign=e4_downsell_bridge`;
  const upgradeUrl = `${baseUrl}/app`;

  const result: LifecycleCronResult = {
    sent: { E2: 0, E3: 0, E4: 0, E5: 0, E6: 0 },
    skippedDuplicate: 0,
    skippedUnsubscribed: 0,
    failed: 0,
    operationsUsed: 0,
    budgetExhausted: false,
  };

  // -------------------------------------------------------------------------
  // 1. E2 (+1h até <24h) e E3 (+24h até <14d) — Abandono Quiz Funil A + PENDING
  // -------------------------------------------------------------------------
  const abandonmentStages: Array<{
    key: "E2" | "E3";
    templateKey: string;
    minAgeMs: number;
    maxAgeMs: number;
  }> = [
    {
      key: "E2",
      templateKey: TEMPLATE_E2_ABANDON_1H,
      minAgeMs: E2_MIN_AGE_MS,
      maxAgeMs: E2_MAX_AGE_MS,
    },
    {
      key: "E3",
      templateKey: TEMPLATE_E3_ABANDON_24H,
      minAgeMs: E3_MIN_AGE_MS,
      maxAgeMs: E3_MAX_AGE_MS,
    },
  ];

  for (const stage of abandonmentStages) {
    let cursor: { abandonedAt: number; email: string } | null = null;
    while (!budget.exhausted) {
      if (!budget.canSpend(OPS_PER_BATCH_QUERY + OPS_PER_DISPATCH)) {
        budget.markExhausted();
        break;
      }

      budget.spend(OPS_PER_BATCH_QUERY);
      const batch = await fetchAbandonmentBatch(env.DB, {
        globalMaxCreatedAt: nowMs - E2_MIN_AGE_MS,
        globalMinCreatedAt: nowMs - E3_MAX_AGE_MS,
        windowMinExclusive: nowMs - stage.maxAgeMs,
        windowMaxInclusive: nowMs - stage.minAgeMs,
        templateKey: stage.templateKey,
        cursor,
        limit: batchSize,
      });

      if (batch.length === 0) break;

      for (const row of batch) {
        if (!budget.canSpend(OPS_PER_DISPATCH)) {
          budget.markExhausted();
          break;
        }

        const meta = extractQuizPreviewMetadata(
          row.answers_json,
          row.computed_preview_json,
        );
        const recipientName = meta.name ?? row.customer_name?.trim() ?? null;
        const recipientKey = emailRecipientKey(row.email);

        const outcome = await dispatchLifecycleEmail(db, env, fetchImpl, budget, {
          recipientKey,
          templateKey: stage.templateKey,
          to: row.email,
          nowMs,
          render:
            stage.key === "E2"
              ? (unsubscribeUrl) =>
                  renderE2Abandonment1hEmail({
                    recipientName,
                    checkoutUrl,
                    pfThresholdBrl: meta.pfThresholdBrl,
                    riskStatus: meta.riskStatus,
                    unsubscribeUrl,
                  })
              : (unsubscribeUrl) =>
                  renderE3Abandonment24hEmail({
                    recipientName,
                    checkoutUrl,
                    unsubscribeUrl,
                  }),
        });
        tally(result, stage.key, outcome);
      }

      if (budget.exhausted || batch.length < batchSize) break;
      const last = batch[batch.length - 1]!;
      cursor = { abandonedAt: last.abandoned_at, email: last.email };
    }
  }

  if (options.onlyAbandonment || budget.exhausted) {
    result.operationsUsed = budget.used;
    result.budgetExhausted = budget.exhausted;
    return result;
  }

  // -------------------------------------------------------------------------
  // 2. E4 (Dia 3 até <Dia 14) — Downsell Ponte para leads SAAS_EXPRESS sem PRO
  // -------------------------------------------------------------------------
  let expressCursor: { createdAt: number; email: string } | null = null;
  while (!budget.exhausted) {
    if (!budget.canSpend(OPS_PER_BATCH_QUERY + OPS_PER_DISPATCH)) {
      budget.markExhausted();
      break;
    }

    budget.spend(OPS_PER_BATCH_QUERY);
    const batch = await fetchExpressDownsellBatch(env.DB, {
      nowMs,
      windowMinExclusive: nowMs - E4_MAX_AGE_MS,
      windowMaxInclusive: nowMs - E4_MIN_AGE_MS,
      cursor: expressCursor,
      limit: batchSize,
    });

    if (batch.length === 0) break;

    for (const lead of batch) {
      if (!budget.canSpend(OPS_PER_DISPATCH)) {
        budget.markExhausted();
        break;
      }

      const meta = extractQuizPreviewMetadata(
        lead.answers_json,
        lead.computed_preview_json,
      );
      const outcome = await dispatchLifecycleEmail(db, env, fetchImpl, budget, {
        recipientKey: emailRecipientKey(lead.email),
        templateKey: TEMPLATE_E4_DOWNSELL_BRIDGE,
        to: lead.email,
        nowMs,
        render: (unsubscribeUrl) =>
          renderE4DownsellBridgeDay3Email({
            recipientName: meta.name,
            liteOfferUrl,
            unsubscribeUrl,
          }),
      });
      tally(result, "E4", outcome);
    }

    if (budget.exhausted || batch.length < batchSize) break;
    const last = batch[batch.length - 1]!;
    expressCursor = { createdAt: last.created_at, email: last.email };
  }

  if (budget.exhausted) {
    result.operationsUsed = budget.used;
    result.budgetExhausted = budget.exhausted;
    return result;
  }

  // -------------------------------------------------------------------------
  // 3. E5 (Dia 2 até <Dia 6) e E6 (Dia 6 até <Dia 14) — LITE sem PRO ativo
  // -------------------------------------------------------------------------
  const liteStages: Array<{
    key: "E5" | "E6";
    templateKey: string;
    minAgeMs: number;
    maxAgeMs: number;
  }> = [
    {
      key: "E5",
      templateKey: TEMPLATE_E5_LITE_UPGRADE_D2,
      minAgeMs: E5_MIN_AGE_MS,
      maxAgeMs: E5_MAX_AGE_MS,
    },
    {
      key: "E6",
      templateKey: TEMPLATE_E6_LITE_UPGRADE_D6,
      minAgeMs: E6_MIN_AGE_MS,
      maxAgeMs: E6_MAX_AGE_MS,
    },
  ];

  for (const stage of liteStages) {
    let liteCursor: { referenceMs: number; userId: string } | null = null;
    while (!budget.exhausted) {
      if (!budget.canSpend(OPS_PER_BATCH_QUERY + OPS_PER_DISPATCH)) {
        budget.markExhausted();
        break;
      }

      budget.spend(OPS_PER_BATCH_QUERY);
      const batch = await fetchLiteUpgradeBatch(env.DB, {
        nowMs,
        windowMinExclusive: nowMs - stage.maxAgeMs,
        windowMaxInclusive: nowMs - stage.minAgeMs,
        templateKey: stage.templateKey,
        cursor: liteCursor,
        limit: batchSize,
      });

      if (batch.length === 0) break;

      for (const liteUser of batch) {
        if (!budget.canSpend(OPS_PER_DISPATCH)) {
          budget.markExhausted();
          break;
        }

        const outcome = await dispatchLifecycleEmail(db, env, fetchImpl, budget, {
          recipientKey: liteUser.user_id,
          templateKey: stage.templateKey,
          to: liteUser.email,
          nowMs,
          render:
            stage.key === "E5"
              ? (unsubscribeUrl) =>
                  renderE5UpgradeDay2Email({
                    recipientName: liteUser.name,
                    upgradeUrl,
                    unsubscribeUrl,
                  })
              : (unsubscribeUrl) =>
                  renderE6UpgradeDay6Email({
                    recipientName: liteUser.name,
                    upgradeUrl,
                    unsubscribeUrl,
                  }),
        });
        tally(result, stage.key, outcome);
      }

      if (budget.exhausted || batch.length < batchSize) break;
      const last = batch[batch.length - 1]!;
      liteCursor = { referenceMs: last.reference_ms, userId: last.user_id };
    }
  }

  result.operationsUsed = budget.used;
  result.budgetExhausted = budget.exhausted;
  return result;
}

/**
 * Rota de descadastro com token assinado HMAC (`/api/email/unsubscribe?token=...`):
 * `GET` valida o token e mostra a confirmação; `POST` efetiva o opt-out.
 * Grava opt-out em `email_logs` com `recipient_key = "email:<email>"` e `template_key = "UNSUBSCRIBED"`.
 */
export function createEmailUnsubscribeRoutes(
  deps: { now?: () => number } = {},
) {
  const routes = new Hono<AppBindings>();
  const now = deps.now ?? Date.now;

  routes.on(["GET", "POST"], "/api/email/unsubscribe", async (c) => {
    const token = c.req.query("token")?.trim() ?? "";
    if (!token) {
      return c.json(
        { code: "INVALID_UNSUBSCRIBE_TOKEN", message: "Token ausente" },
        400,
      );
    }

    const email = await verifyUnsubscribeToken(c.env, token);
    if (!email) {
      return c.json(
        { code: "INVALID_UNSUBSCRIBE_TOKEN", message: "Token inválido" },
        400,
      );
    }

    // GET apenas confirma (scanners de link/antivírus de e-mail fazem GET
    // automático e não podem descadastrar ninguém). A ação é o POST do botão
    // (ou o POST One-Click do RFC 8058).
    if (c.req.method === "GET") {
      const actionUrl = `/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
      const confirmHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /><meta name="robots" content="noindex" /><title>Cancelar inscrição — ImóvelBlindado 2027</title></head>
<body style="margin:0;padding:32px 16px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:28px;">
    <h1 style="margin:0 0 12px 0;font-size:20px;">Cancelar inscrição</h1>
    <p style="margin:0 0 16px 0;font-size:15px;line-height:22px;color:#334155;">Confirme para parar de receber os avisos e sequências de e-mail do ImóvelBlindado 2027 em <strong>${escapeHtml(email)}</strong>.</p>
    <form method="post" action="${escapeHtml(actionUrl)}">
      <button type="submit" style="padding:12px 20px;background:#0f172a;color:#ffffff;border:0;border-radius:6px;font-weight:600;font-size:15px;cursor:pointer;">Confirmar cancelamento</button>
    </form>
  </div>
</body>
</html>`;
      return c.html(confirmHtml, 200);
    }

    const db = createDb(c.env.DB);
    await db
      .insert(emailLogs)
      .values({
        recipientKey: emailRecipientKey(email),
        templateKey: UNSUBSCRIBED_TEMPLATE_KEY,
        millionsendId: null,
        sentAt: now(),
      })
      .onConflictDoNothing();

    const accept = c.req.header("accept") ?? "";
    if (accept.includes("application/json")) {
      return c.json({ ok: true, unsubscribed: true, email });
    }

    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /><title>Descadastro confirmado — ImóvelBlindado 2027</title></head>
<body style="margin:0;padding:32px 16px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:28px;">
    <h1 style="margin:0 0 12px 0;font-size:20px;">Descadastro confirmado</h1>
    <p style="margin:0 0 12px 0;font-size:15px;line-height:22px;color:#334155;">O endereço <strong>${escapeHtml(email)}</strong> foi removido dos avisos e sequências de e-mail do ImóvelBlindado 2027.</p>
    <p style="margin:0;font-size:13px;color:#64748b;">E-mails estritamente transacionais solicitados por você (como link de acesso e comprovante de estorno) continuam funcionando normalmente.</p>
  </div>
</body>
</html>`;
    return c.html(html, 200);
  });

  return routes;
}
