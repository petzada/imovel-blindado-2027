-- Migration 0005: Funil B (SAAS_EXPRESS) + Google Ads Enhanced Conversions claims (IB-026 / IB-027)
-- 1) Adiciona coluna `funnel` em `quiz_sessions` ('FUNNEL_A' | 'SAAS_EXPRESS') com índice para
--    segmentar abandono E2/E3 (Funil A) e E4 Downsell Ponte Dia 3 (Funil B).
-- 2) Cria tabela `tracking_claims` com PK (provider, claim_key) para disparo atômico 1x de
--    Google Ads Enhanced Conversions (Lead_Express, Purchase_Front, Purchase_Pro).

ALTER TABLE quiz_sessions ADD COLUMN funnel TEXT NOT NULL DEFAULT 'FUNNEL_A';

CREATE INDEX IF NOT EXISTS quiz_sessions_funnel_created_idx
  ON quiz_sessions (funnel, created_at);

CREATE TABLE IF NOT EXISTS tracking_claims (
  provider TEXT NOT NULL,
  claim_key TEXT NOT NULL,
  event_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, claim_key)
);
