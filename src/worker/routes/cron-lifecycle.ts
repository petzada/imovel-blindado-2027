import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { Hono } from "hono";
import {
  createDb,
  type Database,
  emailLogs,
  entitlements,
  orders,
  quizSessions,
  user,
} from "../db";
import type { Env } from "../env";
import {
  buildUnsubscribeUrl,
  emailRecipientKey,
  escapeHtml,
  normalizeRecipientEmail,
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

const PAGE_SIZE = 200;

export interface LifecycleCronOptions {
  fetchImpl?: FetchLike;
  /** Quando true, executa apenas recuperação de abandono (E2/E3) — ideal para cron horário. */
  onlyAbandonment?: boolean;
}

export interface LifecycleCronResult {
  sent: {
    E2: number;
    E3: number;
    E4: number;
    E5: number;
    E6: number;
  };
  skippedDuplicate: number;
  skippedUnsubscribed: number;
  failed: number;
}

interface AbandonmentCandidate {
  email: string;
  name: string | null;
  createdAt: number;
  pfThresholdBrl?: number;
  riskStatus?: string | null;
}

async function isEmailUnsubscribed(
  db: Database,
  normalizedEmail: string,
): Promise<boolean> {
  const rows = await db
    .select({ recipientKey: emailLogs.recipientKey })
    .from(emailLogs)
    .where(
      and(
        eq(emailLogs.recipientKey, emailRecipientKey(normalizedEmail)),
        eq(emailLogs.templateKey, UNSUBSCRIBED_TEMPLATE_KEY),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

async function hasEmailLog(
  db: Database,
  recipientKey: string,
  templateKey: string,
): Promise<boolean> {
  const rows = await db
    .select({ recipientKey: emailLogs.recipientKey })
    .from(emailLogs)
    .where(
      and(
        eq(emailLogs.recipientKey, recipientKey),
        eq(emailLogs.templateKey, templateKey),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

async function claimEmailLog(
  db: Database,
  recipientKey: string,
  templateKey: string,
  sentAt: number,
): Promise<boolean> {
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
): Promise<void> {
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
): Promise<void> {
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
 */
async function dispatchLifecycleEmail(
  db: Database,
  env: Env,
  fetchImpl: FetchLike,
  params: {
    recipientKey: string;
    templateKey: string;
    to: string;
    nowMs: number;
    render: (unsubscribeUrl: string) => { subject: string; html: string; text: string };
  },
): Promise<DispatchOutcome> {
  const { recipientKey, templateKey, to, nowMs } = params;
  if (await hasEmailLog(db, recipientKey, templateKey)) return "DUPLICATE";
  if (!(await claimEmailLog(db, recipientKey, templateKey, nowMs))) {
    return "DUPLICATE";
  }

  let sentId: string;
  try {
    const unsubscribeUrl = await buildUnsubscribeUrl(env, to);
    const rendered = params.render(unsubscribeUrl);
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
    await releaseEmailLog(db, recipientKey, templateKey).catch(() => undefined);
    console.error(
      `[cron-lifecycle] falha ao enviar ${templateKey}`,
      err instanceof Error ? err.message : String(err),
    );
    return "FAILED";
  }

  try {
    await updateEmailLogId(db, recipientKey, templateKey, sentId);
  } catch (err) {
    console.error(
      `[cron-lifecycle] e-mail ${templateKey} enviado, mas falhou ao gravar millionsend_id`,
      err instanceof Error ? err.message : String(err),
    );
  }
  return "SENT";
}

function extractQuizPreviewMetadata(
  answersJson: string,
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
 * Executa o ciclo de e-mails R1 (E2, E3, E5, E6):
 * - E2 (+1h) e E3 (+24h): quiz completo sem pedido pago OU pedido PENDING sem pedido pago.
 * - E5 (Dia 2) e E6 (Dia 6): usuários LITE sem PRO ativo.
 * - Deduplicação estrita via `email_logs (recipient_key, template_key)`.
 * - Respeita opt-out (`UNSUBSCRIBED` em `email_logs`).
 */
export async function runLifecycleCron(
  env: Env,
  nowMs: number = Date.now(),
  options: LifecycleCronOptions = {},
): Promise<LifecycleCronResult> {
  const db = createDb(env.DB);
  const fetchImpl = options.fetchImpl ?? fetch;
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
  };

  // -------------------------------------------------------------------------
  // 1. E2 (+1h) e E3 (+24h) — Abandono de Quiz completo e Checkout PENDING
  //    (LEFT JOIN em user evita carregar a tabela `user` inteira em memória)
  // -------------------------------------------------------------------------
  const paidOrders = await db
    .select({
      customerEmail: orders.customerEmail,
      userEmail: user.email,
    })
    .from(orders)
    .leftJoin(user, eq(user.id, orders.userId))
    .where(and(eq(orders.status, "PAID"), eq(orders.refundStatus, "NONE")));

  const paidEmails = new Set<string>();
  for (const row of paidOrders) {
    if (row.customerEmail?.trim()) {
      paidEmails.add(normalizeRecipientEmail(row.customerEmail));
    }
    if (row.userEmail?.trim()) {
      paidEmails.add(normalizeRecipientEmail(row.userEmail));
    }
  }

  const candidatesByEmail = new Map<string, AbandonmentCandidate>();

  // 1a. Quiz Funil A completo sem pedido pago
  const completedQuizzes = await db
    .select({
      email: quizSessions.email,
      answersJson: quizSessions.answersJson,
      computedPreviewJson: quizSessions.computedPreviewJson,
      createdAt: quizSessions.createdAt,
    })
    .from(quizSessions)
    .where(
      and(
        eq(quizSessions.funnel, "FUNNEL_A"),
        isNotNull(quizSessions.email),
        isNotNull(quizSessions.computedPreviewJson),
        isNull(quizSessions.convertedUserId),
        lte(quizSessions.createdAt, nowMs - E2_MIN_AGE_MS),
        gt(quizSessions.createdAt, nowMs - E3_MAX_AGE_MS),
      ),
    );

  for (const q of completedQuizzes) {
    if (!q.email?.trim()) continue;
    const normalized = normalizeRecipientEmail(q.email);
    if (paidEmails.has(normalized)) continue;

    const meta = extractQuizPreviewMetadata(
      q.answersJson,
      q.computedPreviewJson,
    );
    // Abandono conta a partir da CONCLUSÃO do quiz (etapa 6), não da etapa 1.
    const abandonedAt = Math.max(q.createdAt, meta.completedAt ?? q.createdAt);
    const existing = candidatesByEmail.get(normalized);
    if (!existing || abandonedAt < existing.createdAt) {
      candidatesByEmail.set(normalized, {
        email: normalized,
        name: meta.name ?? existing?.name ?? null,
        createdAt: abandonedAt,
        pfThresholdBrl: meta.pfThresholdBrl ?? existing?.pfThresholdBrl,
        riskStatus: meta.riskStatus ?? existing?.riskStatus ?? null,
      });
    }
  }

  // 1b. Pedidos PENDING sem pagamento
  const pendingOrders = await db
    .select({
      customerEmail: orders.customerEmail,
      customerName: orders.customerName,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(
      and(
        eq(orders.status, "PENDING"),
        isNotNull(orders.customerEmail),
        lte(orders.createdAt, nowMs - E2_MIN_AGE_MS),
        gt(orders.createdAt, nowMs - E3_MAX_AGE_MS),
      ),
    );

  for (const o of pendingOrders) {
    if (!o.customerEmail?.trim()) continue;
    const normalized = normalizeRecipientEmail(o.customerEmail);
    if (paidEmails.has(normalized)) continue;

    const existing = candidatesByEmail.get(normalized);
    if (!existing || o.createdAt < existing.createdAt) {
      candidatesByEmail.set(normalized, {
        email: normalized,
        name: existing?.name ?? o.customerName?.trim() ?? null,
        createdAt: o.createdAt,
        pfThresholdBrl: existing?.pfThresholdBrl,
        riskStatus: existing?.riskStatus ?? null,
      });
    }
  }

  for (const candidate of candidatesByEmail.values()) {
    const ageMs = nowMs - candidate.createdAt;
    const recipientKey = emailRecipientKey(candidate.email);

    if (await isEmailUnsubscribed(db, candidate.email)) {
      result.skippedUnsubscribed += 1;
      continue;
    }

    // E2 (+1h até <24h)
    if (ageMs >= E2_MIN_AGE_MS && ageMs < E2_MAX_AGE_MS) {
      const outcome = await dispatchLifecycleEmail(db, env, fetchImpl, {
        recipientKey,
        templateKey: TEMPLATE_E2_ABANDON_1H,
        to: candidate.email,
        nowMs,
        render: (unsubscribeUrl) =>
          renderE2Abandonment1hEmail({
            recipientName: candidate.name,
            checkoutUrl,
            pfThresholdBrl: candidate.pfThresholdBrl,
            riskStatus: candidate.riskStatus,
            unsubscribeUrl,
          }),
      });
      tally(result, "E2", outcome);
    }

    // E3 (+24h até <14d)
    if (ageMs >= E3_MIN_AGE_MS && ageMs < E3_MAX_AGE_MS) {
      const outcome = await dispatchLifecycleEmail(db, env, fetchImpl, {
        recipientKey,
        templateKey: TEMPLATE_E3_ABANDON_24H,
        to: candidate.email,
        nowMs,
        render: (unsubscribeUrl) =>
          renderE3Abandonment24hEmail({
            recipientName: candidate.name,
            checkoutUrl,
            unsubscribeUrl,
          }),
      });
      tally(result, "E3", outcome);
    }
  }

  if (options.onlyAbandonment) {
    return result;
  }

  // -------------------------------------------------------------------------
  // 2. E4 (Dia 3) — Downsell Ponte para leads SAAS_EXPRESS sem compra PRO
  // -------------------------------------------------------------------------
  const activeProEmails = new Set<string>(paidEmails);
  let proOffset = 0;
  while (true) {
    const proBatch = await db
      .select({ email: user.email })
      .from(entitlements)
      .innerJoin(user, eq(user.id, entitlements.userId))
      .where(
        and(
          eq(entitlements.tier, "PRO"),
          gt(entitlements.proExpiresAt, nowMs),
        ),
      )
      .orderBy(asc(user.id))
      .limit(PAGE_SIZE)
      .offset(proOffset);

    for (const row of proBatch) {
      if (row.email?.trim()) {
        activeProEmails.add(normalizeRecipientEmail(row.email));
      }
    }
    if (proBatch.length < PAGE_SIZE) break;
    proOffset += PAGE_SIZE;
  }

  const expressCandidates = new Map<string, { email: string; name: string | null }>();
  let expressOffset = 0;
  while (true) {
    const batch = await db
      .select({
        email: quizSessions.email,
        answersJson: quizSessions.answersJson,
        computedPreviewJson: quizSessions.computedPreviewJson,
      })
      .from(quizSessions)
      .where(
        and(
          eq(quizSessions.funnel, "SAAS_EXPRESS"),
          isNotNull(quizSessions.email),
          isNull(quizSessions.convertedUserId),
          lte(quizSessions.createdAt, nowMs - E4_MIN_AGE_MS),
          gt(quizSessions.createdAt, nowMs - E4_MAX_AGE_MS),
        ),
      )
      .orderBy(asc(quizSessions.id))
      .limit(PAGE_SIZE)
      .offset(expressOffset);

    for (const lead of batch) {
      if (!lead.email?.trim()) continue;
      const normalized = normalizeRecipientEmail(lead.email);
      if (activeProEmails.has(normalized)) continue;
      if (!expressCandidates.has(normalized)) {
        const meta = extractQuizPreviewMetadata(
          lead.answersJson,
          lead.computedPreviewJson,
        );
        expressCandidates.set(normalized, { email: normalized, name: meta.name });
      }
    }
    if (batch.length < PAGE_SIZE) break;
    expressOffset += PAGE_SIZE;
  }

  for (const lead of expressCandidates.values()) {
    if (await isEmailUnsubscribed(db, lead.email)) {
      result.skippedUnsubscribed += 1;
      continue;
    }

    const outcome = await dispatchLifecycleEmail(db, env, fetchImpl, {
      recipientKey: emailRecipientKey(lead.email),
      templateKey: TEMPLATE_E4_DOWNSELL_BRIDGE,
      to: lead.email,
      nowMs,
      render: (unsubscribeUrl) =>
        renderE4DownsellBridgeDay3Email({
          recipientName: lead.name,
          liteOfferUrl,
          unsubscribeUrl,
        }),
    });
    tally(result, "E4", outcome);
  }

  // -------------------------------------------------------------------------
  // 3. E5 (Dia 2) e E6 (Dia 6) — Usuários LITE sem PRO ativo (paginado)
  // -------------------------------------------------------------------------
  let liteOffset = 0;
  while (true) {
    const liteUsers = await db
      .select({
        userId: user.id,
        email: user.email,
        name: user.name,
        userCreatedAt: user.createdAt,
      })
      .from(entitlements)
      .innerJoin(user, eq(user.id, entitlements.userId))
      .where(
        and(
          eq(entitlements.tier, "LITE"),
          or(
            isNull(entitlements.proExpiresAt),
            lte(entitlements.proExpiresAt, nowMs),
          ),
        ),
      )
      .orderBy(asc(user.id))
      .limit(PAGE_SIZE)
      .offset(liteOffset);

    if (liteUsers.length === 0) break;

    const batchUserIds = liteUsers.map((u) => u.userId);
    const litePaidOrders = await db
      .select({
        userId: orders.userId,
        paidAt: orders.paidAt,
        createdAt: orders.createdAt,
      })
      .from(orders)
      .where(
        and(
          eq(orders.status, "PAID"),
          eq(orders.refundStatus, "NONE"),
          inArray(orders.userId, batchUserIds),
        ),
      );

    const earliestPaidAtByUser = new Map<string, number>();
    for (const row of litePaidOrders) {
      if (!row.userId) continue;
      const ts = row.paidAt ?? row.createdAt;
      const current = earliestPaidAtByUser.get(row.userId);
      if (current === undefined || ts < current) {
        earliestPaidAtByUser.set(row.userId, ts);
      }
    }

    for (const liteUser of liteUsers) {
      const normalizedEmail = normalizeRecipientEmail(liteUser.email);
      const referenceMs =
        earliestPaidAtByUser.get(liteUser.userId) ??
        liteUser.userCreatedAt.getTime();
      const ageMs = nowMs - referenceMs;

      if (ageMs < E5_MIN_AGE_MS || ageMs >= E6_MAX_AGE_MS) {
        continue;
      }

      if (await isEmailUnsubscribed(db, normalizedEmail)) {
        result.skippedUnsubscribed += 1;
        continue;
      }

      // E5 (Dia 2 até <Dia 6)
      if (ageMs >= E5_MIN_AGE_MS && ageMs < E5_MAX_AGE_MS) {
        const outcome = await dispatchLifecycleEmail(db, env, fetchImpl, {
          recipientKey: liteUser.userId,
          templateKey: TEMPLATE_E5_LITE_UPGRADE_D2,
          to: normalizedEmail,
          nowMs,
          render: (unsubscribeUrl) =>
            renderE5UpgradeDay2Email({
              recipientName: liteUser.name,
              upgradeUrl,
              unsubscribeUrl,
            }),
        });
        tally(result, "E5", outcome);
      }

      // E6 (Dia 6 até <Dia 14)
      if (ageMs >= E6_MIN_AGE_MS && ageMs < E6_MAX_AGE_MS) {
        const outcome = await dispatchLifecycleEmail(db, env, fetchImpl, {
          recipientKey: liteUser.userId,
          templateKey: TEMPLATE_E6_LITE_UPGRADE_D6,
          to: normalizedEmail,
          nowMs,
          render: (unsubscribeUrl) =>
            renderE6UpgradeDay6Email({
              recipientName: liteUser.name,
              upgradeUrl,
              unsubscribeUrl,
            }),
        });
        tally(result, "E6", outcome);
      }
    }

    if (liteUsers.length < PAGE_SIZE) break;
    liteOffset += PAGE_SIZE;
  }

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
