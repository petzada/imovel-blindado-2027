-- Migration 0006: índices das consultas SQL do cron de lifecycle (R2-W3).
-- 1) Abandono E2/E3: pedidos PENDING por janela de created_at (antes: full scan de orders).
-- 2) Exclusão de pagantes não estornados pelo e-mail normalizado do pedido (índice parcial de
--    expressão; a consulta repete literalmente `status = 'PAID' AND refund_status = 'NONE'`).
-- 3) Exclusão de pagantes / PRO ativo pelo e-mail normalizado da conta.
-- 4) E5/E6: pedidos pagos por usuário (subconsulta de referência) e entitlements por tier.

CREATE INDEX IF NOT EXISTS orders_status_created_idx
  ON orders (status, created_at);

CREATE INDEX IF NOT EXISTS orders_paid_email_norm_idx
  ON orders (lower(trim(customer_email)))
  WHERE status = 'PAID' AND refund_status = 'NONE';

CREATE INDEX IF NOT EXISTS orders_user_status_refund_idx
  ON orders (user_id, status, refund_status);

CREATE INDEX IF NOT EXISTS user_email_norm_idx
  ON user (lower(trim(email)));

CREATE INDEX IF NOT EXISTS entitlements_tier_pro_expires_idx
  ON entitlements (tier, pro_expires_at);
