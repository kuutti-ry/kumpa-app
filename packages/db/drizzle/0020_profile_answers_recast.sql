-- #863, ADR-019 History 2026-12-26: the stored answers move to the registry's
-- new lists, so that none is read as unanswered for naming an option that left
-- (ADR-009 §1). Each statement reads only what it is about to change, and a
-- second run finds nothing.

-- Education has five levels: an AMK degree and a bachelor's are one.
UPDATE "profile"
SET "fields" = jsonb_set("fields", '{education}', '"kandi"'::jsonb)
WHERE "fields"->>'education' = 'amk';
--> statement-breakpoint
-- The lines of work join the fields of study, in the person's own order and
-- each once, and what one does now (student, entrepreneur, between jobs,
-- retired) becomes the status. Nobody is given an answer they did not give.
UPDATE "profile" AS p
SET "fields" = (p."fields" - 'occupation' - 'field')
  || COALESCE((
       SELECT jsonb_build_object('status', jsonb_agg(o.value ORDER BY o.ord))
       FROM jsonb_array_elements_text(p."fields"->'occupation') WITH ORDINALITY AS o(value, ord)
       WHERE o.value IN ('student', 'entrepreneur', 'between_jobs', 'retired')
       HAVING count(*) > 0
     ), '{}'::jsonb)
  || COALESCE((
       SELECT jsonb_build_object('field', jsonb_agg(m.value ORDER BY m.first))
       FROM (
         SELECT a.value, min(a.ord) AS first
         FROM (
           SELECT f.value, f.ord
           FROM jsonb_array_elements_text(
             CASE WHEN jsonb_typeof(p."fields"->'field') = 'array' THEN p."fields"->'field' ELSE '[]'::jsonb END
           ) WITH ORDINALITY AS f(value, ord)
           UNION ALL
           SELECT
             CASE o.value
               WHEN 'healthcare' THEN 'health'
               WHEN 'arts_culture' THEN 'arts'
               WHEN 'trades_construction' THEN 'trades'
               WHEN 'service_hospitality' THEN 'service'
               WHEN 'law_finance' THEN 'law'
               ELSE o.value
             END,
             1000 + o.ord
           FROM jsonb_array_elements_text(p."fields"->'occupation') WITH ORDINALITY AS o(value, ord)
           WHERE o.value NOT IN ('student', 'entrepreneur', 'between_jobs', 'retired')
         ) AS a
         GROUP BY a.value
       ) AS m
       HAVING count(*) > 0
     ), '{}'::jsonb)
WHERE jsonb_typeof(p."fields"->'occupation') = 'array';
--> statement-breakpoint
-- Anything else under the old key is no answer the registry could read.
UPDATE "profile"
SET "fields" = "fields" - 'occupation'
WHERE "fields"->'occupation' IS NOT NULL;
--> statement-breakpoint
-- Somebody who kept their work off their card keeps it off: both answers that
-- took it in stay hidden.
UPDATE "profile"
SET "hidden_fields" = (
  SELECT array_agg(DISTINCT h ORDER BY h)
  FROM unnest(array_remove("hidden_fields", 'occupation') || ARRAY['status', 'field']) AS h
)
WHERE 'occupation' = ANY("hidden_fields");
