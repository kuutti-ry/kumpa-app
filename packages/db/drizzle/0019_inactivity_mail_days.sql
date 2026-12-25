-- ADR-084, #196. First version, also in MATCHING_CONFIG_V1.
INSERT INTO "matching_config" ("version", "key", "value", "created_by")
VALUES (1, 'inactivity_mail_days', '90'::jsonb, 'migration:0019');
