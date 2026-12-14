-- Migration 0004: Woovi Pix Automático (IB-024) + Cron de Renovação cardToken (IB-025)
-- 1) Recria `subscriptions` permitindo `user_id` nulo (assinatura anônima até a 1ª cobrança),
--    adicionando colunas de rastreio/idempotência/Pix Auto e retentativas de renovação.
-- 2) Cria `webhook_key_cache` para cache em D1 (TTL 6h) das chaves públicas RSA da Woovi.

CREATE TABLE subscriptions_new (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT REFERENCES user(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_sub_id TEXT NOT NULL,
  payment_method_id TEXT REFERENCES payment_methods(id) ON DELETE SET NULL,
  billing_method TEXT NOT NULL,
  cycle TEXT NOT NULL,
  plan_key TEXT,
  status TEXT NOT NULL,
  auto_renew INTEGER NOT NULL DEFAULT 0,
  amount_cents INTEGER NOT NULL,
  renewal_notice_sent_at INTEGER,
  renewal_attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER,
  current_period_end INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  tracking_event_id TEXT,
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
  br_code TEXT,
  qr_code_image_url TEXT,
  payment_link_url TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO subscriptions_new (
  id,
  user_id,
  provider,
  provider_sub_id,
  payment_method_id,
  billing_method,
  cycle,
  status,
  auto_renew,
  amount_cents,
  renewal_notice_sent_at,
  current_period_end,
  created_at,
  updated_at
)
SELECT
  id,
  user_id,
  provider,
  provider_sub_id,
  payment_method_id,
  billing_method,
  cycle,
  status,
  auto_renew,
  amount_cents,
  renewal_notice_sent_at,
  current_period_end,
  created_at,
  updated_at
FROM subscriptions;

DROP TABLE subscriptions;
ALTER TABLE subscriptions_new RENAME TO subscriptions;

CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_provider_sub_id_idx ON subscriptions (provider_sub_id);
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_idempotency_key_idx ON subscriptions (idempotency_key);
CREATE INDEX IF NOT EXISTS subscriptions_user_id_idx ON subscriptions (user_id);

CREATE TABLE IF NOT EXISTS webhook_key_cache (
  provider TEXT PRIMARY KEY NOT NULL,
  keys_json TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
