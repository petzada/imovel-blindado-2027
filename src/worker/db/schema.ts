import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// ---------------------------------------------------------------------------
// Better Auth Core Tables (SQLite / D1 + Drizzle Adapter)
// ---------------------------------------------------------------------------

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_user_id_idx").on(table.userId)]
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", {
      mode: "timestamp_ms",
    }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", {
      mode: "timestamp_ms",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("account_user_id_idx").on(table.userId)]
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)]
);

// ---------------------------------------------------------------------------
// ImóvelBlindado 2027 Domain Tables (Doc 02 §4)
// ---------------------------------------------------------------------------

export const quizSessions = sqliteTable(
  "quiz_sessions",
  {
    id: text("id").primaryKey(),
    funnel: text("funnel").notNull().default("FUNNEL_A"), // 'FUNNEL_A' | 'SAAS_EXPRESS'
    email: text("email"),
    phone: text("phone"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    fbp: text("fbp"),
    fbc: text("fbc"),
    gclid: text("gclid"),
    answersJson: text("answers_json").notNull(),
    computedPreviewJson: text("computed_preview_json"),
    convertedUserId: text("converted_user_id"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("quiz_sessions_funnel_created_idx").on(table.funnel, table.createdAt),
  ]
);

export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => user.id),
    quizSessionId: text("quiz_session_id").references(() => quizSessions.id),
    funnel: text("funnel").notNull(), // 'FUNNEL_A' | 'FUNNEL_B' | 'IN_APP_UPGRADE'
    orderKind: text("order_kind").notNull(), // 'FRONT_LITE' | 'FRONT_PLUS_BUMP' | 'BUMP_ONLY' | 'OTO_PRO_ANNUAL' | 'DOWNSELL_PRO_SEMI' | 'DOWNSELL_PRO_MONTHLY' | 'SAAS_DIRECT'
    provider: text("provider").notNull(), // 'ABACATEPAY' | 'WOOVI'
    providerChargeId: text("provider_charge_id"),
    paymentMethod: text("payment_method").notNull(), // 'CARD' | 'PIX' | 'PIX_AUTO'
    installments: integer("installments").notNull().default(1),
    amountCents: integer("amount_cents").notNull(),
    status: text("status").notNull(), // 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED'
    refundStatus: text("refund_status").notNull().default("NONE"), // 'NONE' | 'REQUESTED' | 'REFUNDED'
    refundedAt: integer("refunded_at"),
    trackingEventId: text("tracking_event_id").notNull(), // event_id Pixel <-> CAPI
    idempotencyKey: text("idempotency_key").notNull(),
    // Dados do comprador informados no checkout (usuário só é criado após o
    // pagamento — necessários para provisionar no webhook Pix e para a CAPI).
    customerName: text("customer_name"),
    customerEmail: text("customer_email"),
    customerPhone: text("customer_phone"),
    // Tracking (Doc 06 §2.1: UTMs gravadas em quiz_sessions E orders; Funil B
    // `/saas` não tem quiz_session) + sinais da CAPI para eventos assíncronos.
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    fbp: text("fbp"),
    fbc: text("fbc"),
    gclid: text("gclid"),
    clientIpAddress: text("client_ip_address"),
    clientUserAgent: text("client_user_agent"),
    eventSourceUrl: text("event_source_url"),
    createdAt: integer("created_at").notNull(),
    paidAt: integer("paid_at"),
  },
  (table) => [
    uniqueIndex("orders_provider_charge_id_idx").on(table.providerChargeId),
    uniqueIndex("orders_idempotency_key_idx").on(table.idempotencyKey),
    index("orders_user_id_idx").on(table.userId),
    index("orders_quiz_session_id_idx").on(table.quizSessionId),
  ]
);

export const entitlements = sqliteTable("entitlements", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  tier: text("tier").notNull().default("FREE"), // 'FREE' | 'LITE' | 'PRO'
  liteLifetime: integer("lite_lifetime").notNull().default(0),
  hasBumpKit: integer("has_bump_kit").notNull().default(0),
  proExpiresAt: integer("pro_expires_at"), // UTC epoch ms (desacoplado de auto_renew)
  updatedAt: integer("updated_at").notNull(),
});

export const paymentMethods = sqliteTable(
  "payment_methods",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), // 'ABACATEPAY'
    encryptedCardToken: text("encrypted_card_token").notNull(),
    brand: text("brand"),
    last4: text("last4"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("payment_methods_user_id_idx").on(table.userId)]
);

export const subscriptions = sqliteTable(
  "subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(), // 'ABACATEPAY' | 'WOOVI'
    providerSubId: text("provider_sub_id").notNull(), // CARD_TOKEN_CRON: `cardtoken:<id>` | WOOVI: globalID/correlationID
    paymentMethodId: text("payment_method_id").references(
      () => paymentMethods.id,
      { onDelete: "set null" }
    ), // cartão tokenizado usado na renovação CARD_TOKEN_CRON
    billingMethod: text("billing_method").notNull(), // 'CARD_TOKEN_CRON' | 'CARD_SUB' | 'WOOVI_PIX_AUTO' | 'PIX_ONE_TIME'
    cycle: text("cycle").notNull(), // 'MONTHLY' | 'SEMIANNUALLY' | 'ANNUALLY'
    planKey: text("plan_key"), // 'PRO_ANNUAL_297' | 'PRO_SEMI_197' | 'PRO_MONTHLY_39' | 'SAAS_ANNUAL_397' | 'SAAS_MONTHLY_49'
    status: text("status").notNull(), // 'PENDING_APPROVAL' | 'ACTIVE' | 'PAST_DUE' | 'REJECTED' | 'CANCELLED' | 'EXPIRED'
    autoRenew: integer("auto_renew").notNull().default(0),
    amountCents: integer("amount_cents").notNull(),
    renewalNoticeSentAt: integer("renewal_notice_sent_at"),
    renewalAttempts: integer("renewal_attempts").notNull().default(0),
    nextRetryAt: integer("next_retry_at"),
    currentPeriodEnd: integer("current_period_end").notNull().default(0),
    idempotencyKey: text("idempotency_key"),
    trackingEventId: text("tracking_event_id"),
    customerName: text("customer_name"),
    customerEmail: text("customer_email"),
    customerPhone: text("customer_phone"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    fbp: text("fbp"),
    fbc: text("fbc"),
    gclid: text("gclid"),
    clientIpAddress: text("client_ip_address"),
    clientUserAgent: text("client_user_agent"),
    eventSourceUrl: text("event_source_url"),
    brCode: text("br_code"),
    qrCodeImageUrl: text("qr_code_image_url"),
    paymentLinkUrl: text("payment_link_url"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("subscriptions_provider_sub_id_idx").on(table.providerSubId),
    uniqueIndex("subscriptions_idempotency_key_idx").on(table.idempotencyKey),
    index("subscriptions_user_id_idx").on(table.userId),
  ]
);

export const webhookKeyCache = sqliteTable("webhook_key_cache", {
  provider: text("provider").primaryKey(),
  keysJson: text("keys_json").notNull(),
  fetchedAt: integer("fetched_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const webhookEvents = sqliteTable(
  "webhook_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    payloadJson: text("payload_json").notNull(),
    processedAt: integer("processed_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.provider, table.eventId] })]
);

export const properties = sqliteTable(
  "properties",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ownershipMode: text("ownership_mode")
      .notNull()
      .default("INDIVIDUAL_PRIMARY"), // 'INDIVIDUAL_PRIMARY' | 'INDIVIDUAL_SPOUSE' | 'JOINT_50_50'
    primarySharePct: real("primary_share_pct").notNull().default(1.0),
    name: text("name").notNull(),
    rentalType: text("rental_type").notNull(), // 'SHORT_STAY' | 'RESIDENTIAL_LONG' | 'COMMERCIAL'
    monthlyGrossCents: integer("monthly_gross_cents").notNull(),
    monthlyCleaningFeeCents: integer("monthly_cleaning_fee_cents")
      .notNull()
      .default(0),
    monthlyDeductibleCents: integer("monthly_deductible_cents")
      .notNull()
      .default(0),
    monthlyNonDeductibleCents: integer("monthly_non_deductible_cents")
      .notNull()
      .default(0),
    monthlyCbsCreditRegularCents: integer("monthly_cbs_credit_regular_cents")
      .notNull()
      .default(0),
    monthlyCbsCreditSimplesCents: integer("monthly_cbs_credit_simples_cents")
      .notNull()
      .default(0),
    marketValueCents: integer("market_value_cents").notNull().default(0),
    pre2025ContractEnd: text("pre_2025_contract_end"), // YYYY-MM-DD
    pre2025Registered: integer("pre_2025_registered").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull().default(0),
  },
  (table) => [index("properties_user_id_idx").on(table.userId)]
);

export const monthlyLedger = sqliteTable(
  "monthly_ledger",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    propertyId: text("property_id").references(() => properties.id, {
      onDelete: "set null",
    }),
    yearMonth: text("year_month").notNull(), // '2027-01'
    source: text("source").notNull(), // 'AIRBNB_CSV' | 'BOOKING_CSV' | 'MANUAL'
    grossRentCents: integer("gross_rent_cents").notNull(),
    cleaningFeeCents: integer("cleaning_fee_cents").notNull(),
    platformFeeCents: integer("platform_fee_cents").notNull(),
    deductibleExpensesCents: integer("deductible_expenses_cents").notNull(),
    nonDeductibleExpensesCents: integer(
      "non_deductible_expenses_cents"
    ).notNull(),
    nightsCount: integer("nights_count").notNull().default(0),
    staysOver90d: integer("stays_over_90d").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    index("monthly_ledger_user_month_idx").on(table.userId, table.yearMonth),
  ]
);

export const ipcaHistory = sqliteTable("ipca_history", {
  yearMonth: text("year_month").primaryKey(), // '2025-01', '2026-11', ...
  monthlyRate: real("monthly_rate").notNull(), // ex: 0.39 (em %)
  cumulativeFactor: real("cumulative_factor").notNull(), // produtória acumulada base 1.0 em 2024-12
  syncedAt: integer("synced_at").notNull(),
});

export const emailLogs = sqliteTable(
  "email_logs",
  {
    recipientKey: text("recipient_key").notNull(),
    templateKey: text("template_key").notNull(),
    millionsendId: text("millionsend_id"),
    sentAt: integer("sent_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.recipientKey, table.templateKey] })]
);

export const trackingClaims = sqliteTable(
  "tracking_claims",
  {
    provider: text("provider").notNull(), // 'GOOGLE_ADS'
    claimKey: text("claim_key").notNull(), // 'order:<id>' | 'lead:<id>'
    eventName: text("event_name").notNull(), // 'Lead_Express' | 'Purchase_Front' | 'Purchase_Pro'
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.provider, table.claimKey] })]
);

export type UserRow = typeof user.$inferSelect;
export type SessionRow = typeof session.$inferSelect;
export type EntitlementRow = typeof entitlements.$inferSelect;
export type IpcaHistoryRow = typeof ipcaHistory.$inferSelect;
export type MonthlyLedgerRow = typeof monthlyLedger.$inferSelect;
