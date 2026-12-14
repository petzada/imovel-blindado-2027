-- ImóvelBlindado 2027 — Initial D1 Schema (IB-002)
-- Better Auth core tables + Domain tables (Doc 02 §4) + IPCA seed (nov/2026 = 1.0892)

-- ---------------------------------------------------------------------------
-- Better Auth Core Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS user (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS session_user_id_idx ON session (user_id);

CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at INTEGER,
  refresh_token_expires_at INTEGER,
  scope TEXT,
  password TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS account_user_id_idx ON account (user_id);

CREATE TABLE IF NOT EXISTS verification (
  id TEXT PRIMARY KEY NOT NULL,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS verification_identifier_idx ON verification (identifier);

-- ---------------------------------------------------------------------------
-- Domain Tables (Doc 02 §4)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS quiz_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT,
  phone TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_content TEXT,
  utm_term TEXT,
  fbp TEXT,
  fbc TEXT,
  gclid TEXT,
  answers_json TEXT NOT NULL,
  computed_preview_json TEXT,
  converted_user_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT REFERENCES user(id),
  quiz_session_id TEXT REFERENCES quiz_sessions(id),
  funnel TEXT NOT NULL,
  order_kind TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_charge_id TEXT,
  payment_method TEXT NOT NULL,
  installments INTEGER NOT NULL DEFAULT 1,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL,
  refund_status TEXT NOT NULL DEFAULT 'NONE',
  refunded_at INTEGER,
  tracking_event_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  customer_name TEXT,
  customer_email TEXT,
  customer_phone TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_content TEXT,
  utm_term TEXT,
  fbp TEXT,
  fbc TEXT,
  gclid TEXT,
  client_ip_address TEXT,
  client_user_agent TEXT,
  event_source_url TEXT,
  created_at INTEGER NOT NULL,
  paid_at INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS orders_provider_charge_id_idx ON orders (provider_charge_id);
CREATE UNIQUE INDEX IF NOT EXISTS orders_idempotency_key_idx ON orders (idempotency_key);
CREATE INDEX IF NOT EXISTS orders_user_id_idx ON orders (user_id);
CREATE INDEX IF NOT EXISTS orders_quiz_session_id_idx ON orders (quiz_session_id);

CREATE TABLE IF NOT EXISTS entitlements (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  tier TEXT NOT NULL DEFAULT 'FREE',
  has_bump_kit INTEGER NOT NULL DEFAULT 0,
  pro_expires_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  encrypted_card_token TEXT NOT NULL,
  brand TEXT,
  last4 TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS payment_methods_user_id_idx ON payment_methods (user_id);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_sub_id TEXT NOT NULL,
  payment_method_id TEXT REFERENCES payment_methods(id) ON DELETE SET NULL,
  billing_method TEXT NOT NULL,
  cycle TEXT NOT NULL,
  status TEXT NOT NULL,
  auto_renew INTEGER NOT NULL DEFAULT 0,
  amount_cents INTEGER NOT NULL,
  renewal_notice_sent_at INTEGER,
  current_period_end INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_provider_sub_id_idx ON subscriptions (provider_sub_id);
CREATE INDEX IF NOT EXISTS subscriptions_user_id_idx ON subscriptions (user_id);

CREATE TABLE IF NOT EXISTS webhook_events (
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  processed_at INTEGER NOT NULL,
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE IF NOT EXISTS properties (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  ownership_mode TEXT NOT NULL DEFAULT 'INDIVIDUAL_PRIMARY',
  primary_share_pct REAL NOT NULL DEFAULT 1.0,
  name TEXT NOT NULL,
  rental_type TEXT NOT NULL,
  monthly_gross_cents INTEGER NOT NULL,
  monthly_cleaning_fee_cents INTEGER NOT NULL DEFAULT 0,
  monthly_deductible_cents INTEGER NOT NULL DEFAULT 0,
  monthly_non_deductible_cents INTEGER NOT NULL DEFAULT 0,
  monthly_cbs_credit_regular_cents INTEGER NOT NULL DEFAULT 0,
  monthly_cbs_credit_simples_cents INTEGER NOT NULL DEFAULT 0,
  market_value_cents INTEGER NOT NULL DEFAULT 0,
  pre_2025_contract_end TEXT,
  pre_2025_registered INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS properties_user_id_idx ON properties (user_id);

CREATE TABLE IF NOT EXISTS monthly_ledger (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  property_id TEXT REFERENCES properties(id) ON DELETE SET NULL,
  year_month TEXT NOT NULL,
  source TEXT NOT NULL,
  gross_rent_cents INTEGER NOT NULL,
  cleaning_fee_cents INTEGER NOT NULL,
  platform_fee_cents INTEGER NOT NULL,
  deductible_expenses_cents INTEGER NOT NULL,
  non_deductible_expenses_cents INTEGER NOT NULL,
  nights_count INTEGER NOT NULL DEFAULT 0,
  stays_over_90d INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS monthly_ledger_user_month_idx ON monthly_ledger (user_id, year_month);

CREATE TABLE IF NOT EXISTS ipca_history (
  year_month TEXT PRIMARY KEY NOT NULL,
  monthly_rate REAL NOT NULL,
  cumulative_factor REAL NOT NULL,
  synced_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS email_logs (
  recipient_key TEXT NOT NULL,
  template_key TEXT NOT NULL,
  millionsend_id TEXT,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (recipient_key, template_key)
);

-- ---------------------------------------------------------------------------
-- Seed inicial IPCA (âncora até nov/2026: base 1.0 em dez/2024 -> 1.0892)
-- Garante que o app nunca inicia sem fator IPCA antes do primeiro Cron BCB.
-- ---------------------------------------------------------------------------

INSERT OR IGNORE INTO ipca_history (year_month, monthly_rate, cumulative_factor, synced_at)
VALUES ('2026-11', 0.39, 1.0892, 1765497600000);
