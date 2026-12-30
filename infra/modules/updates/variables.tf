variable "project" {
  type    = string
  default = "kuutti"
}

variable "environment" {
  description = "Production alone: staging's and development's builds take Expo's updates (ADR-088 §1)."
  type        = string

  validation {
    condition     = var.environment == "prod"
    error_message = "only production serves its own updates (ADR-088 §1)."
  }
}

variable "zone_id" {
  description = "Hosted zone of the project domain (data.aws_route53_zone in the environment)."
  type        = string
}

variable "updates_fqdn" {
  description = "The name phones ask for updates, updates.<domain>. It is built into every production app (apps/mobile/app.config.ts), so it answers for as long as one is installed (ADR-088, Consequences)."
  type        = string
}

variable "alerts_topic_arn" {
  description = "The alert topic in us-east-1 (modules/observability output alerts_us_east_1_topic_arn): CloudFront's metrics are there, and an alarm mails only through a topic of its own region."
  type        = string
}
