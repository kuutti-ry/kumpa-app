-- ADR-090 §6 (the maintainer's word of 01/01/2027: "switch ON in PROD too"). The
-- privacy notice names the check before the bank since that day, so it is on:
-- thirty a day for one app. Only the 0 it began with (migration 0032) is replaced:
-- a value somebody set stays, as an admin's in production, and so does a 0 that
-- somebody set, which is how the check is turned off.
INSERT INTO "matching_config" ("version", "key", "value", "created_by")
SELECT "version" + 1, "key", '30'::jsonb, 'migration:0038'
FROM (
  SELECT * FROM "matching_config"
  WHERE "key" = 'photo_checks_per_onboarding'
  ORDER BY "version" DESC
  LIMIT 1
) "latest"
WHERE "value" = '0'::jsonb AND "created_by" = 'migration:0032';
