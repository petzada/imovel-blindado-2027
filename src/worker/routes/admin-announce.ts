import { and, asc, eq, gt, inArray, or } from "drizzle-orm";
import { Hono } from "hono";
import { createDb, type Database, emailLogs, entitlements, user } from "../db";
import { timingSafeEqual } from "../lib/crypto";
import {
  buildUnsubscribeUrl,
  emailRecipientKey,
  normalizeRecipientEmail,
  renderVideosReleasedEmail,
  UNSUBSCRIBED_TEMPLATE_KEY,
} from "../lib/email-templates";
import { type FetchLike, sendEmail } from "../lib/millionsend";
import type { AppBindings } from "../middleware/require-auth";

export const DEFAULT_VIDEOS_ANNOUNCE_TEMPLATE_KEY = "ANNOUNCE_HLS_VIDEOS_V1";
const DEFAULT_BATCH_SIZE = 50;
const MAX_BATCH_SIZE = 200;
// Teto de destinatários avaliados por requisição: mantém cada invocação abaixo dos limites de
// consultas D1 / subrequests do Worker (~4 consultas + 1 fetch por destinatário). Continue com `cursor`.
const MAX_RECIPIENTS_PER_REQUEST = 150;

export interface AdminAnnounceRouteDeps {
  fetchImpl?: FetchLike;
  now?: () => number;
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

export function createAdminAnnounceRoutes(deps: AdminAnnounceRouteDeps = {}) {
  const routes = new Hono<AppBindings>();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  // -------------------------------------------------------------------------
  // POST /api/admin/announce/videos (IB-030 — Anúncio 1x de aulas HLS p/ LITE/PRO)
  // Protegido por ADMIN_API_TOKEN (Bearer, timing-safe). Sem token configurado -> 404.
  // -------------------------------------------------------------------------
  routes.post("/api/admin/announce/videos", async (c) => {
    const adminToken = c.env.ADMIN_API_TOKEN?.trim() ?? "";
    if (!adminToken) {
      return c.json({ code: "NOT_FOUND" }, 404);
    }

    const authHeader = c.req.header("authorization") ?? "";
    const bearerPrefix = "Bearer ";
    if (
      !authHeader.startsWith(bearerPrefix) ||
      !timingSafeEqual(authHeader.slice(bearerPrefix.length).trim(), adminToken)
    ) {
      return c.json({ code: "UNAUTHORIZED" }, 401);
    }

    let body: Record<string, unknown> = {};
    const rawBody = await c.req.text();
    if (rawBody.trim()) {
      try {
        const parsed = JSON.parse(rawBody);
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
    }

    const dryRun = Boolean(body.dryRun);
    const rawBatchSize =
      body.batchSize === undefined ? DEFAULT_BATCH_SIZE : Number(body.batchSize);
    if (
      !Number.isInteger(rawBatchSize) ||
      rawBatchSize < 1 ||
      rawBatchSize > MAX_BATCH_SIZE
    ) {
      return c.json(
        {
          code: "VALIDATION_ERROR",
          issues: [`batchSize deve ser inteiro entre 1 e ${MAX_BATCH_SIZE}`],
        },
        400,
      );
    }

    const templateKey =
      typeof body.templateKey === "string" && body.templateKey.trim()
        ? body.templateKey.trim().slice(0, 64)
        : DEFAULT_VIDEOS_ANNOUNCE_TEMPLATE_KEY;

    const startCursor =
      typeof body.cursor === "string" && body.cursor.trim()
        ? body.cursor.trim().slice(0, 128)
        : null;

    const db = createDb(c.env.DB);
    const nowMs = now();
    const baseUrl = (
      c.env.BETTER_AUTH_URL?.trim() || "http://localhost:8787"
    ).replace(/\/$/, "");
    const guideUrl = `${baseUrl}/app/guia`;

    let eligible = 0;
    let sent = 0;
    let skippedDuplicate = 0;
    let skippedUnsubscribed = 0;
    let failed = 0;
    let cursor: string | null = startCursor;
    let processed = 0;
    let hasMore = false;

    // Consulta paginada de usuários com acesso LITE ou PRO ativo
    while (true) {
      const batch = await db
        .select({
          userId: user.id,
          email: user.email,
          name: user.name,
        })
        .from(entitlements)
        .innerJoin(user, eq(user.id, entitlements.userId))
        .where(
          and(
            or(
              inArray(entitlements.tier, ["LITE", "PRO"]),
              eq(entitlements.liteLifetime, 1),
              gt(entitlements.proExpiresAt, nowMs),
            ),
            cursor ? gt(user.id, cursor) : undefined,
          ),
        )
        .orderBy(asc(user.id))
        .limit(rawBatchSize);

      if (batch.length === 0) break;

      for (const recipient of batch) {
        if (processed >= MAX_RECIPIENTS_PER_REQUEST) {
          hasMore = true;
          break;
        }
        processed += 1;
        cursor = recipient.userId;
        const normalizedEmail = normalizeRecipientEmail(recipient.email);
        if (!normalizedEmail) continue;

        if (await isEmailUnsubscribed(db, normalizedEmail)) {
          skippedUnsubscribed += 1;
          continue;
        }

        if (await hasEmailLog(db, recipient.userId, templateKey)) {
          skippedDuplicate += 1;
          continue;
        }

        eligible += 1;
        if (dryRun) {
          continue;
        }

        // Claim atômico em email_logs (PK userId + templateKey)
        let claimed = false;
        try {
          await db.insert(emailLogs).values({
            recipientKey: recipient.userId,
            templateKey,
            millionsendId: null,
            sentAt: nowMs,
          });
          claimed = true;
        } catch {
          claimed = false;
        }

        if (!claimed) {
          skippedDuplicate += 1;
          continue;
        }

        try {
          const unsubscribeUrl = await buildUnsubscribeUrl(c.env, normalizedEmail);
          const rendered = renderVideosReleasedEmail({
            recipientName: recipient.name,
            guideUrl,
            unsubscribeUrl,
          });
          const res = await sendEmail(
            c.env,
            {
              to: normalizedEmail,
              subject: rendered.subject,
              html: rendered.html,
              text: rendered.text,
              idempotencyKey: `announce:${recipient.userId}:${templateKey}`,
            },
            fetchImpl,
          );
          await db
            .update(emailLogs)
            .set({ millionsendId: res.id })
            .where(
              and(
                eq(emailLogs.recipientKey, recipient.userId),
                eq(emailLogs.templateKey, templateKey),
              ),
            )
            .catch(() => undefined);
          sent += 1;
        } catch (error) {
          await db
            .delete(emailLogs)
            .where(
              and(
                eq(emailLogs.recipientKey, recipient.userId),
                eq(emailLogs.templateKey, templateKey),
              ),
            )
            .catch(() => undefined);
          console.error(
            "[admin-announce] falha ao enviar anúncio de vídeos",
            recipient.userId,
            error instanceof Error ? error.message : String(error),
          );
          failed += 1;
        }
      }

      if (hasMore || batch.length < rawBatchSize) break;
    }

    return c.json({
      ok: true,
      dryRun,
      templateKey,
      eligible,
      sent,
      skippedDuplicate,
      skippedUnsubscribed,
      failed,
      hasMore,
      nextCursor: hasMore ? cursor : null,
    });
  });

  return routes;
}
