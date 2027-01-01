-- ADR-019 History 2027-01-01 (the maintainer's word of that day): exercise takes
-- answers one can count. Whoever said daily does it four times a week or more.
-- What somebody meant by sometimes or weekly was never asked, so those two are
-- unanswered again; never stays as it is.
UPDATE "profile"
SET "fields" = CASE
  WHEN "fields"->>'exercise' = 'daily'
    THEN jsonb_set("fields", '{exercise}', '"four_or_more_times_a_week"')
  ELSE "fields" - 'exercise'
END
WHERE "fields"->>'exercise' IN ('sometimes', 'weekly', 'daily');
