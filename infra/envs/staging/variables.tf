variable "vpc_cidr" {
  type    = string
  default = "10.10.0.0/16"
}

variable "instance_type" {
  type    = string
  default = "t4g.small"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_deletion_protection" {
  type    = bool
  default = false
}

variable "ssh_cidrs" {
  description = "Maintainer CIDRs for port 22, empty by default; Session Manager is the intended path."
  type        = list(string)
  default     = []
}

variable "dokploy_version" {
  description = "Dokploy release tag installed at first boot (the dokploy/dokploy image tag). Bumped deliberately; a running box is updated with the installer's update command, not by apply."
  type        = string
  default     = "v0.30.6"
}

variable "domain" {
  description = "The first name of the hosts, their distributions and certificates: kuutti.app until it retires (ADR-072 §8). The configuration names the first of extra_domains instead since the switch (§7, local.api_host). Its hosted zone is declared in infra/bootstrap."
  type        = string
  default     = "kuutti.app"
}

variable "extra_domains" {
  description = "Domains every host but Dokploy's, which has one name under kumpa.fi (§8), also answers under, beside domain (#703, ADR-072): kumpa.fi, the app's name, until no installed build calls kuutti.app. The first is the one the configuration names since the switch (§7): the API's parameters, the bank's callback, the panel's API origin, the probe and the outputs. Each one's hosted zone is declared in infra/bootstrap; each is also a domain the box may send mail from (modules/compute)."
  type        = list(string)
  default     = ["kumpa.fi"]
}

variable "alert_email" {
  description = "Subscriber of the alert topic (#11): CI passes the repository variable ALERT_EMAIL as TF_VAR_alert_email. Null leaves the topic without a subscriber."
  type        = string
  default     = null
}

variable "mail_recipients" {
  description = "Whom staging may mail (#385, ADR-043 §6): its testers alone, since every staging account is one of Telia's test persons, whose credentials are published. CI passes the repository variable MAIL_TESTERS, a JSON list of addresses (patterns such as *@example.fi allowed), as TF_VAR_mail_recipients. The default is Kuutti's own senders, aliases at the association's Google Workspace, one for each domain the box may send from (ADR-072): until the maintainer lists the testers, staging mails those addresses alone."
  type        = list(string)
  default     = ["noreply@kuutti.app", "noreply@kumpa.fi"]
}

variable "admin_app_url" {
  description = "Where the staff login returns to and the moderation panel lives (#49, ADR-006): /kuutti/staging/admin-app-url. The panel's own host, static behind CloudFront (module admin, #313, ADR-025), by its kumpa.fi name (ADR-072 §7)."
  type        = string
  default     = "https://admin.staging.kumpa.fi"
}

variable "cors_allowed_origins" {
  description = "Browser origins the API answers (rule 8: the admin panel and the public site only), comma separated: /kuutti/staging/cors-allowed-origins. The panel's origin must be here or its preflight fails: both of its names while it has two (ADR-072). A panel on a developer's laptop is not listed: the bank returns the one-time code to the hosted panel, so it could not finish a staging login anyway (ADR-025 §10)."
  type        = string
  default     = "https://admin.staging.kuutti.app,https://admin.staging.kumpa.fi"
}

variable "telia_client_id" {
  description = "The client_id Telia Tunnistus assigned to Kuutti on its pre-production bed (#32, docs/vendors/telia.md): /kuutti/staging/oidc-client-id. Public by OIDC design (it travels in every authorization URL), so it is a default here. Null keeps bank identification off: the issuer, the registered redirect URI and the acr value are written only together with it, because the API refuses half a configuration at boot. The two private keys are /kuutti/staging/telia-signing-key and -encryption-key, never resources (infra/README.md, Secrets)."
  type        = string
  default     = "b9b08a7a-ebb4-4a8c-a3e7-52824d3231e5"
}

variable "media_enabled" {
  description = "Photos (#48, ADR-005): the media bucket, the CloudFront distribution in front of the API and the bucket, and the signed-URL key group. Flipped to true in the cutover commit, after the maintainer has created /kuutti/<env>/cloudfront-signing-key in SSM, committed its public half as cloudfront-signing-key.pub.pem next to this file, and given the api application the origin.api.<env> domain in Dokploy (infra/README.md, Media)."
  type        = bool
  default     = true
}

variable "cloudfront_only_ingress" {
  description = "Passed to the network module: HTTPS from CloudFront's prefix list only. On since #198, once Dokploy was behind the distribution too (ADR-005 §7). The list is every CloudFront distribution's servers, not Kuutti's alone, so this closes the box to direct requests and proves nothing about whose distribution a request came through; the proof of ADR-066 tells Kuutti's apart. Turning this off needs trusted_proxy at traefik first: a precondition refuses the pair."
  type        = bool
  default     = true
}

variable "trusted_proxy" {
  description = "Whose word the API takes for the client address behind its rate limiter (#52, audit F19, ADR-008): /kuutti/staging/trusted-proxy. cloudfront since 06/11/2026 (#198): CloudFront's viewer address, believed only from a request carrying the proof of Kuutti's distribution (ADR-066), since the box admits every distribution's servers. It went on once the bootstrap's deny was applied, origin-secret was in SSM and the store, and /health answered \"originProof\":\"valid\" through the distribution. traefik keys on the last X-Forwarded-For hop, the CloudFront server. The API reads it at boot: turning it back takes the parameter and a deploy before 443 opens again."
  type        = string
  default     = "cloudfront"

  validation {
    condition     = contains(["traefik", "cloudfront"], var.trusted_proxy)
    error_message = "trusted_proxy is traefik or cloudfront."
  }
}
