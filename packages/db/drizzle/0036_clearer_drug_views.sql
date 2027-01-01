-- ADR-019 History 2027-01-01 (the maintainer's word of that day): the views on
-- drug use say apart who would not have it from who only keeps out of it. "Not
-- my thing" and "Don't mind" said neither, so those two are unanswered again;
-- "Fine with it" stays as it is.
UPDATE "profile"
SET "fields" = "fields" - 'drugsAttitude'
WHERE "fields"->>'drugsAttitude' IN ('not_my_thing', 'dont_mind');
