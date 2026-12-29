-- ADR-010 §25, #911: how long the version before still counts, the maintainer's
-- of 29/12/2026. First version, also in MATCHING_CONFIG_V1.
INSERT INTO "matching_config" ("version", "key", "value", "created_by")
VALUES (1, 'earlier_consent_days', '30'::jsonb, 'migration:0023');
