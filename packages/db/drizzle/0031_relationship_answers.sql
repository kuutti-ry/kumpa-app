-- #960, ADR-019 History 2026-12-31: the relationship structure has four
-- answers, and "non_monogamous" is none of them; the height is always on the
-- card; and pets are asked without an allergy. A second run finds nothing.

-- Whoever answered it is asked again: nobody is given an answer they did not give.
UPDATE "profile"
SET "fields" = "fields" - 'monogamy'
WHERE "fields"->>'monogamy' = 'non_monogamous';
--> statement-breakpoint
-- A filter that accepted it accepts the two answers it stood for, beside the
-- others it accepts and each once. Still figuring it out is added to nobody's.
UPDATE "preferences" AS p
SET "value" = (p."value" - 'non_monogamous' - 'open' - 'polyamorous')
  || '["open", "polyamorous"]'::jsonb
WHERE p."field" = 'monogamy'
  AND p."mode" = 'hard'
  AND jsonb_typeof(p."value") = 'array'
  AND p."value" ? 'non_monogamous';
--> statement-breakpoint
-- Nobody hides the height any more: no set of hidden answers names it.
UPDATE "profile"
SET "hidden_fields" = array_remove("hidden_fields", 'height')
WHERE 'height' = ANY("hidden_fields");
--> statement-breakpoint
-- An allergy is health data and is not asked: the answer goes.
UPDATE "profile"
SET "fields" = jsonb_set("fields", '{pets}', ("fields"->'pets') - 'allergic')
WHERE jsonb_typeof("fields"->'pets') = 'array'
  AND "fields"->'pets' ? 'allergic';
--> statement-breakpoint
-- No pets stands alone now: beside an animal, the animal is what is true.
UPDATE "profile"
SET "fields" = jsonb_set("fields", '{pets}', ("fields"->'pets') - 'none')
WHERE "fields"->'pets' ? 'none'
  AND "fields"->'pets' ?| ARRAY['dog', 'cat', 'other'];
--> statement-breakpoint
-- Whoever is left with no answer has not answered.
UPDATE "profile"
SET "fields" = "fields" - 'pets'
WHERE "fields"->'pets' = '[]'::jsonb;
