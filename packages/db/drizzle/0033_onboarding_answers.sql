-- #958, ADR-019 History 2027-01-01 (the maintainer's sheet of the onboarding): the
-- stored answers, filters and hidden sets move to the questions as they are asked
-- since, so that none is read as unanswered for its old shape (ADR-009 §1). Each
-- statement reads only what it is about to change, and a second run finds nothing.

-- The whole age range is saved with every new account, and here for those that had
-- not chosen one. An erased account keeps no preferences (TD-7). First, since it
-- needs the account rows that a save holds while it waits for a profile below.
INSERT INTO "preferences" ("account_id", "field", "value", "mode")
SELECT "id", 'age_window', '{"min": 18, "max": 99}'::jsonb, 'hard'
FROM "account"
WHERE "state" <> 'deleted'
ON CONFLICT ("account_id", "field") DO NOTHING;
--> statement-breakpoint
-- One's gender in more detail is as many words as fit, where it was one. Whoever
-- had chosen "Two-spirit", which left the list, has not answered: nobody is given
-- an answer they did not give.
UPDATE "profile"
SET "fields" = CASE
  WHEN "fields"->>'identityLabel' = 'two_spirit' THEN "fields" - 'identityLabel'
  ELSE jsonb_set("fields", '{identityLabel}', jsonb_build_array("fields"->'identityLabel'))
END
WHERE jsonb_typeof("fields"->'identityLabel') = 'string';
--> statement-breakpoint
-- Vaping was an answer on smoking and is one on other nicotine. It joins what its
-- owner had said there, in place of "none", and whoever kept smoking off their card
-- keeps it off. On smoking they have not answered: they may smoke as well.
UPDATE "profile"
SET
  "fields" = ("fields" - 'smoking') || jsonb_build_object(
    'nicotine',
    '["vaping"]'::jsonb || (
      CASE WHEN jsonb_typeof("fields"->'nicotine') = 'array' THEN "fields"->'nicotine' ELSE '[]'::jsonb END
      - 'none' - 'vaping'
    )
  ),
  "hidden_fields" = CASE
    WHEN 'smoking' = ANY("hidden_fields") AND NOT 'nicotine' = ANY("hidden_fields")
      THEN array_append("hidden_fields", 'nicotine')
    ELSE "hidden_fields"
  END
WHERE "fields"->>'smoking' = 'vaping';
--> statement-breakpoint
-- A filter on smoking that accepted vaping alone accepts nothing that is left, so
-- it goes; any other keeps what it accepts beside it. Nobody is given a filter on
-- vaping for it.
DELETE FROM "preferences"
WHERE "field" = 'smoking'
  AND "mode" = 'hard'
  AND jsonb_typeof("value") = 'array'
  AND "value" ? 'vaping'
  AND "value" <@ '["vaping"]'::jsonb;
--> statement-breakpoint
UPDATE "preferences"
SET "value" = "value" - 'vaping'
WHERE "field" = 'smoking'
  AND "mode" = 'hard'
  AND jsonb_typeof("value") = 'array'
  AND "value" ? 'vaping';
--> statement-breakpoint
-- The level of education may be on a card since #958, and was told to everybody as
-- never shown: it stays off until its owner says otherwise.
UPDATE "profile"
SET "hidden_fields" = array_append("hidden_fields", 'education')
WHERE NOT 'education' = ANY("hidden_fields");
