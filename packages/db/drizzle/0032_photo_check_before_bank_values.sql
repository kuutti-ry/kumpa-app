-- ADR-090, #959. First versions, also in MATCHING_CONFIG_V1: how many photos one
-- app may have checked before the bank in a day, 0 being off, which it stays until
-- the privacy notice names the check; how many one address may in an hour; and how
-- many everybody together may in a day.
INSERT INTO "matching_config" ("version", "key", "value", "created_by")
VALUES
  (1, 'photo_checks_per_onboarding', '0'::jsonb, 'migration:0032'),
  (1, 'photo_checks_per_address_hour', '100'::jsonb, 'migration:0032'),
  (1, 'photo_checks_per_day', '3000'::jsonb, 'migration:0032');
