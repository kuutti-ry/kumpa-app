-- ADR-019 §2 and History 2027-01-01 (#973). "Prefer not to say" on kids and on
-- smoking goes on a card now, like any other answer. Whoever gave it before this
-- was told that it isn't on their card, so for them it stays off, with the box
-- that puts it there. A second run finds nothing.
UPDATE "profile"
SET "hidden_fields" = array_append("hidden_fields", 'hasKids')
WHERE "fields"->>'hasKids' = 'prefer_not_to_say' AND NOT 'hasKids' = ANY ("hidden_fields");
--> statement-breakpoint
UPDATE "profile"
SET "hidden_fields" = array_append("hidden_fields", 'smoking')
WHERE "fields"->>'smoking' = 'prefer_not_to_say' AND NOT 'smoking' = ANY ("hidden_fields");
