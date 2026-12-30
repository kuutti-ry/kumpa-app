-- ADR-089, #929. First versions, also in MATCHING_CONFIG_V1: the hour in Helsinki
-- from which the day's summary goes to staff, the least minutes between two mails
-- to one person about new reports, and how many days before the night's rejection
-- (photo_queue_reject_days) the summary names a photo or a recording.
INSERT INTO "matching_config" ("version", "key", "value", "created_by")
VALUES
  (1, 'staff_mail_hour', '8'::jsonb, 'migration:0030'),
  (1, 'staff_report_mail_minutes', '60'::jsonb, 'migration:0030'),
  (1, 'staff_reject_warning_days', '3'::jsonb, 'migration:0030');
