-- ADR-019 History 2027-01-01 (the maintainer's word of that day): vaping is no
-- deal-breaker, and nothing else about other nicotine is one. The answer stays on
-- the profile as it is; what goes is what filtered by it. A second run finds nothing.

-- Nobody's queue has that deal-breaker relaxed for the day any more.
DELETE FROM "queue_relaxation" WHERE "field" = 'nicotine';
--> statement-breakpoint
-- A card that came in by it stays where it is, decided or not. Where it needed no
-- other relaxation, its person matches the filters that are left, and it says so;
-- otherwise it names the next one it needed.
UPDATE "queue_entry"
SET
  "reason" = CASE
    WHEN "reason" = 'relaxed' AND "relaxed_with" <@ ARRAY['nicotine'] THEN 'matches_filters'
    ELSE "reason"
  END,
  "relaxed_field" = CASE
    WHEN "relaxed_field" = 'nicotine' THEN (array_remove("relaxed_with", 'nicotine'))[1]
    ELSE "relaxed_field"
  END,
  "relaxed_with" = array_remove("relaxed_with", 'nicotine')
WHERE 'nicotine' = ANY("relaxed_with");
--> statement-breakpoint
DELETE FROM "preferences" WHERE "field" = 'nicotine' AND "mode" = 'hard';
