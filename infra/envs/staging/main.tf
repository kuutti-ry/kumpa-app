# The staging environment: network, database and the API box (#7, TD-19).
# Applied by CI through kuutti-ci-apply-staging from the GitHub environment
# "staging" (#8). That role may write only what infra/bootstrap/apply-staging.tf
# lists, so a new kind of resource here is added there first (ADR-083).

data "aws_caller_identity" "current" {}

locals {
  environment = "staging"
  account_id  = data.aws_caller_identity.current.account_id

  # Bootstrap outputs, reconstructed by name rather than read from its state.
  permissions_boundary_arn = "arn:aws:iam::${local.account_id}:policy/kuutti/kuutti-boundary-staging"
  state_bucket             = "kuutti-tfstate-${local.account_id}"

  # The API's name in the configuration, kumpa.fi's since the switch (#703,
  # ADR-072 §7): the bank's callback, the signed photos, the panel's API
  # origin, the probe and the output API_URL. `domain` stays kuutti.app, the
  # first name of both distributions and their certificates: flipping it would
  # replace them, the maintainer's local apply (ADR-083 §4), and goes with
  # kuutti.app's retirement (§8).
  api_host = "api.staging.${var.extra_domains[0]}"
}

module "network" {
  source = "../../modules/network"

  environment             = local.environment
  vpc_cidr                = var.vpc_cidr
  ssh_cidrs               = var.ssh_cidrs
  cloudfront_only_ingress = var.cloudfront_only_ingress
}

module "data" {
  source = "../../modules/data"

  environment          = local.environment
  instance_class       = var.db_instance_class
  db_subnet_group_name = module.network.db_subnet_group_name
  db_security_group_id = module.network.db_security_group_id
  deletion_protection  = var.db_deletion_protection
}

module "compute" {
  source = "../../modules/compute"

  environment              = local.environment
  keep_legacy              = local.api_failover.phase != "live"
  legacy_address           = contains(["off", "standby"], local.api_failover.phase)
  instance_type            = var.instance_type
  subnet_id                = module.network.public_subnet_id
  security_group_id        = module.network.api_security_group_id
  permissions_boundary_arn = local.permissions_boundary_arn
  backup_bucket            = local.state_bucket
  dokploy_version          = var.dokploy_version
  mail_recipients          = var.mail_recipients # testers only: Telia's test persons are public (#385, ADR-043 §6)
  mail_domains             = concat([var.domain], var.extra_domains)
  cpu_credits              = "standard" # a pegged staging box slows down instead of costing extra
  demo_reset               = true       # the demo lives here (ADR-018); demo-reset.yml sends its document (#613)

  # Swap (#77, ADR-046): the size the box has had by hand since 2026-10-08.
  # Its people are Telia's test persons (ADR-018), so no real hetu can be paged.
  swap_mb = 2048
}

# The session preferences and their log group are the bootstrap's since ADR-083:
# forgotten here, never destroyed.
removed {
  from = module.compute.aws_ssm_document.session_preferences

  lifecycle {
    destroy = false
  }
}

removed {
  from = module.compute.aws_cloudwatch_log_group.ssm_sessions

  lifecycle {
    destroy = false
  }
}

# Photos (#48, ADR-005): the media bucket and the CloudFront distribution that
# fronts the bucket (/media/*, signed URLs), the API and the rest of what the
# box serves on 443 (#198). Dormant until the cutover (variable media_enabled);
# the public half of the signing key pair is committed next to this file, the
# private half is in SSM only.
module "media" {
  count  = var.media_enabled ? 1 : 0
  source = "../../modules/media"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  environment            = local.environment
  domain                 = var.domain
  zone_id                = data.aws_route53_zone.main.zone_id
  api_fqdn               = "api.staging.${var.domain}"
  origin_fqdn            = "origin.api.staging.${var.domain}"
  instance_role_name     = module.compute.role_name
  signing_public_key_pem = fileexists("${path.module}/cloudfront-signing-key.pub.pem") ? file("${path.module}/cloudfront-signing-key.pub.pem") : ""
  # Rotation (ADR-005): cloudfront-signing-key.<anything>.pub.pem files are trusted too.
  additional_signing_public_keys_pem = [for f in fileset(path.module, "cloudfront-signing-key.*.pub.pem") : file("${path.module}/${f}")]

  # Dokploy's control plane behind the same distribution, so that the box can
  # admit CloudFront alone (ADR-005 §7, #198), and the second names of the API
  # and of Dokploy (ADR-072, dns.tf), each with the zone it lives in.
  # Dokploy's first name here has no record since 2026-12-25 (ADR-072 §8). Its
  # alias and its place in the certificate go with api.staging's: changing
  # either is the maintainer's local apply (ADR-083 §4), and neither does harm.
  extra_aliases = merge(
    { "dokploy.staging.${var.domain}" = data.aws_route53_zone.main.zone_id },
    { for fqdn, host in local.extra_hosts : fqdn => host.zone_id if host.distribution },
  )

  # The proof of Kuutti's distribution, from the store below (ADR-066).
  origin_proof_store_arn = aws_cloudfront_key_value_store.origin_proof.arn

  # The edge's rate rule (#41, ADR-067): two thousand requests from one
  # address in any five minutes, signed photos and the two sign-in starts not
  # counted (edge.json), the maintainer's number of 2026-11-06. The API's own
  # windows come after it (ADR-026).
  edge_requests_per_five_minutes = 2000
}

# The store of the proof of Kuutti's distribution (ADR-066): its one key,
# origin-secret, is written by hand with the CLI, never by OpenTofu, so the
# value is in no state (ADR-001), and the plan role may not read it
# (bootstrap, ci_plan_deny_data). The environment's rather than module
# media's, so it exists, and can be filled, before the cutover.
resource "aws_cloudfront_key_value_store" "origin_proof" {
  name    = "kuutti-staging-origin-proof"
  comment = "origin-secret, written by hand: the value the distribution sends as x-kuutti-origin (ADR-066)"

  lifecycle {
    # A new store is an empty one, and the plan would not say the value is
    # lost: in cloudfront mode every request would then go unproven.
    prevent_destroy = true
  }
}

# The moderation panel's host (#313, ADR-025): a bucket and a distribution of
# its own on admin.staging, the host admin-app-url and cors-allowed-origins
# name (variables.tf). admin-deploy.yml syncs main's build to its root; the
# panel calls this environment's API, since only it can sign staff in
# (ADR-014 §1). It answers to admin.staging under each extra domain too, and
# calls the API by its kumpa.fi name, the one its build and its CSP name,
# under either of its own (ADR-072 §7).
module "admin" {
  source = "../../modules/admin"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  environment = local.environment
  zone_id     = data.aws_route53_zone.main.zone_id
  admin_fqdn  = "admin.staging.${var.domain}"
  api_origin  = "https://${local.api_host}"

  extra_aliases = { for d in var.extra_domains : "admin.staging.${d}" => data.aws_route53_zone.extra[d].zone_id }
}

# Alarms, the alert topic and the saved log queries (#11).
module "observability" {
  source = "../../modules/observability"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  environment    = local.environment
  api_fqdn       = local.api_host
  api_group      = local.api_failover.phase == "live" ? "kuutti-${local.environment}-failover${local.api_failover.capacity == "warm" ? "-a" : ""}" : null
  instance_id    = module.compute.instance_id
  db_identifier  = module.data.identifier
  log_group_name = module.compute.log_group_name
  alert_email    = var.alert_email
  # The test bed is free (#471): only a loop, in a build or by hand, gets here.
  bank_identifications_per_day = 100
  # trusted_proxy is cloudfront, so the probe asks for the proof as well (ADR-066).
  health_search_string = "\"originProof\":\"valid\""
  # The edge's refusals mail too (#41, ADR-067), once the distribution exists.
  edge_web_acl_metric_name = var.media_enabled ? module.media[0].edge_web_acl_metric_name : null
}

# Non-secret configuration the API reads at boot from /kuutti/staging/ (TD-19).
# Each key becomes the upper-cased environment variable (db-host -> DB_HOST).
# Secrets are never resources (ADR-001): db-app-password comes from
# infra/scripts/db-app-role.sh, the signing keys from their milestones.
resource "aws_ssm_parameter" "config" {
  for_each = merge({
    "app-env"   = "staging"
    "log-level" = "info"
    "db-host"   = module.data.address
    "db-port"   = tostring(module.data.port)
    "db-name"   = module.data.db_name
    "db-user"   = "kuutti_app"
    # Photo moderation through Rekognition (#49, ADR-006); the instance role allows the three calls.
    "moderation" = "rekognition"
    # Mail through SES (#385, ADR-043 §4): the instance role sends as noreply@
    # through the domain's identity in infra/bootstrap. Only MAIL_TESTERS
    # limits recipients since both environments left the sandbox (ADR-043 §6).
    "mail" = "ses"
    # Push through Expo (#102, ADR-055 §8): the API sends to Expo's push
    # service over HTTPS, with the SecureString expo-access-token, never a
    # resource (ADR-001). EAS's enhanced push security is on since 2026-12-24,
    # so Expo refuses a push without it.
    "push" = "expo"
    # The staff login's return and the panel's origin (#49): without them a
    # deployed box sends the one-time code to localhost and refuses the panel's preflight.
    # Both name module admin's host (#313, ADR-025 §10).
    "admin-app-url"        = var.admin_app_url
    "cors-allowed-origins" = var.cors_allowed_origins
    # The rate limiter's idea of the client address (#52, F19): cloudfront
    # only with cloudfront_only_ingress, and only once the box can tell
    # Kuutti's distribution from anybody's (#198, ADR-008 History).
    "trusted-proxy" = var.trusted_proxy
    }, var.media_enabled ? {
    # Photos (#48): what the API needs besides the private key, which is
    # /kuutti/staging/cloudfront-signing-key and never a resource (ADR-001).
    "s3-bucket"              = module.media[0].bucket
    "media-url-base"         = "https://${local.api_host}"
    "cloudfront-key-pair-id" = module.media[0].key_pair_id
    } : {}, var.telia_client_id != null ? {
    # Bank identification (#32, docs/vendors/telia.md): Telia's pre-production
    # issuer, the client it assigned us, the kumpa.fi one of the two redirect
    # URIs registered there (ADR-072 §6) and the level Traficom 213/2023 S has us ask for on the test bed. The API
    # reads its endpoints and keys from the issuer's discovery document at boot.
    "oidc-issuer"       = "https://tunnistus-pp.telia.fi/uas"
    "oidc-client-id"    = var.telia_client_id
    "oidc-redirect-uri" = "https://${local.api_host}/auth/callback"
    "oidc-acr-values"   = "http://ftn.ficora.fi/2017/loatest2"
  } : {})

  name  = "${module.compute.ssm_prefix}${each.key}"
  type  = "String"
  value = each.value

  lifecycle {
    # ADR-008 §5, enforced: with the origin still open to the world, a
    # cloudfront trusted proxy would let anyone forge the header the rate
    # limiter keys on. The plan fails before the parameter can say so.
    # Necessary, not sufficient: the prefix list admits every CloudFront
    # distribution, and any of them can send the header too (#198).
    precondition {
      condition     = var.trusted_proxy != "cloudfront" || var.cloudfront_only_ingress
      error_message = "trusted_proxy = cloudfront needs cloudfront_only_ingress = true in the same apply (ADR-008 §5)."
    }
  }
}
