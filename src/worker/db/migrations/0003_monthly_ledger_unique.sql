-- ImóvelBlindado 2027 — Migration 0003 (IB-016)
-- Índice único idempotente em monthly_ledger por (user_id, year_month, property_id, source),
-- usando COALESCE(property_id, '') para que linhas sem property_id também respeitem unicidade.

CREATE UNIQUE INDEX IF NOT EXISTS monthly_ledger_upsert_key_idx
  ON monthly_ledger (user_id, year_month, COALESCE(property_id, ''), source);
