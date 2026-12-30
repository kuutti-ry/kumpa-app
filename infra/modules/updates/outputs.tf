output "bucket" {
  description = "GitHub environment variable UPDATES_BUCKET: the production deploy and the rollback write signed updates into it (ADR-088 §4)."
  value       = aws_s3_bucket.updates.bucket
}

output "url" {
  description = "Where phones ask: GitHub environment variable UPDATES_URL, and the same value as UPDATES_URL in EAS's environment production (ADR-088 §6)."
  value       = "https://${var.updates_fqdn}/manifest"
}
