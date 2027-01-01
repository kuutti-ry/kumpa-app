-- ADR-019 §1 and History 2027-01-01 (#973): one chooses ten interests at most.
-- Whoever had more keeps the first ten they chose, and Something else among
-- them where they had it, since their own words go with it. Without this an
-- answer of more would read as none. A second run finds nothing.
UPDATE "profile"
SET "fields" = jsonb_set("fields", '{hobbies}', (
  SELECT jsonb_agg(hobby ORDER BY place)
  FROM (
    SELECT hobby, place
    FROM jsonb_array_elements("fields"->'hobbies') WITH ORDINALITY AS chosen (hobby, place)
    ORDER BY hobby = '"other"'::jsonb DESC, place
    LIMIT 10
  ) AS kept
))
WHERE CASE WHEN jsonb_typeof("fields"->'hobbies') = 'array'
  THEN jsonb_array_length("fields"->'hobbies') > 10 ELSE false END;
