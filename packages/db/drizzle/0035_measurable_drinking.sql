-- ADR-019 History 2027-01-01 (the maintainer's word of that day): drinking takes
-- answers one can count. What somebody meant by rarely, socially or often was
-- never asked, so those three are unanswered again; never stays as it is.
UPDATE "profile"
SET "fields" = "fields" - 'drinking'
WHERE "fields"->>'drinking' IN ('rarely', 'socially', 'often');
