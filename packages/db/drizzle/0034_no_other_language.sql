-- ADR-019 History 2027-01-01 (the maintainer's word of that day): "Another language"
-- leaves the languages, since it told nobody which. Whoever had it beside a named
-- language keeps that one; whoever had it alone has not answered, and is asked.
-- A filter that accepted it has read without it since #616, and needs nothing here.
UPDATE "profile"
SET "fields" = CASE
  WHEN "fields"->'languages' <@ '["other"]'::jsonb THEN "fields" - 'languages'
  ELSE jsonb_set("fields", '{languages}', ("fields"->'languages') - 'other')
END
WHERE jsonb_typeof("fields"->'languages') = 'array'
  AND "fields"->'languages' ? 'other';
