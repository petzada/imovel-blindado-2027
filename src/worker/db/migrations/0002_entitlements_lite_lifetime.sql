-- ImóvelBlindado 2027 — Migration 0002 (IB-014)
-- Adiciona `entitlements.lite_lifetime` para preservar acesso Lite vitalício
-- mesmo após expiração ou estorno de upgrade Pro, e `properties.updated_at`
-- para o contrato PropertyDTO.

ALTER TABLE entitlements ADD COLUMN lite_lifetime INTEGER NOT NULL DEFAULT 0;
UPDATE entitlements SET lite_lifetime = 1 WHERE tier = 'LITE';

ALTER TABLE properties ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
UPDATE properties SET updated_at = created_at WHERE updated_at = 0;
