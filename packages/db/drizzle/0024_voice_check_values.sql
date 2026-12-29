-- ADR-086. First versions, also in MATCHING_CONFIG_V1: below either
-- confidence, in percent, a person listens to a voice answer; so they do past
-- this many seconds without a word, and past this many automatic checks of one
-- person in a Finnish day.
INSERT INTO "matching_config" ("version", "key", "value", "created_by")
VALUES
  (1, 'voice_check_word_confidence', '60'::jsonb, 'migration:0024'),
  (1, 'voice_check_language_confidence', '50'::jsonb, 'migration:0024'),
  (1, 'voice_check_quiet_seconds', '5'::jsonb, 'migration:0024'),
  (1, 'voice_checks_per_day', '10'::jsonb, 'migration:0024');
