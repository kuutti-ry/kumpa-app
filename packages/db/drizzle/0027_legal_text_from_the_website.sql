-- ADR-010 §26, #911, the maintainer's word of 29/12/2026: the versions of the
-- terms and the privacy notice in force are what the website publishes. These two
-- are its versions of that day, so there is always one to agree to; the API
-- adds each newer one as it reads it.
INSERT INTO "legal_text" ("kind", "version") VALUES
  ('terms', '2026-12-1'),
  ('privacy', '2026-12-3');
