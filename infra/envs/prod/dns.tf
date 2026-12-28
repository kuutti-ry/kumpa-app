# Production DNS (TD-4, ADR-072 §8). The bootstrap owns both zones. Both
# API names are the distribution's from the media cutover on (ADR-005, #25),
# and CloudFront connects to Caddy at origin.api.kumpa.fi. The panel
# records belong to modules/admin (ADR-025).
data "aws_route53_zone" "main" {
  name = var.domain
}

# The zones of the second names, declared in infra/bootstrap with the
# project's (ADR-072).
data "aws_route53_zone" "extra" {
  for_each = toset(var.extra_domains)

  name = each.key
}

# The original server can still be brought back during a handover.
# Once live, Caddy serves the API alone (ADR-079 §4). Do not recreate
# Dokploy's records or add it to the distribution at the photo cutover.
locals {
  dokploy_hosts     = local.api_failover.phase == "live" ? [] : ["dokploy"]
  behind_cloudfront = var.media_enabled ? local.dokploy_hosts : []
}

resource "aws_route53_record" "box" {
  for_each = toset(concat(local.dokploy_hosts, var.media_enabled ? ["origin.api"] : ["api"]))

  zone_id = data.aws_route53_zone.main.zone_id
  name    = "${each.key}.${var.domain}"
  type    = "A"
  ttl     = contains(local.behind_cloudfront, each.key) ? null : 300
  records = contains(local.behind_cloudfront, each.key) ? null : [module.compute.public_ip]

  dynamic "alias" {
    for_each = contains(local.behind_cloudfront, each.key) ? [1] : []
    content {
      name                   = module.media[0].distribution_domain_name
      zone_id                = module.media[0].distribution_hosted_zone_id
      evaluate_target_health = false
    }
  }
}

# The distribution answers over IPv6 as well (is_ipv6_enabled), as api does;
# the box has no IPv6 address of its own.
resource "aws_route53_record" "distribution_ipv6" {
  for_each = toset(local.behind_cloudfront)

  zone_id = data.aws_route53_zone.main.zone_id
  name    = "${each.key}.${var.domain}"
  type    = "AAAA"

  alias {
    name                   = module.media[0].distribution_domain_name
    zone_id                = module.media[0].distribution_hosted_zone_id
    evaluate_target_health = false
  }
}

# The second names (ADR-072), the API's alone. With media_enabled, api is the
# distribution's alias (module media's extra_aliases, main.tf) and origin.api
# is the box; without it, as before the cutover, api points at the Elastic IP. The distribution connects to the box by
# origin.api.<domain>, under kumpa.fi from its first day, so production's
# origin never moves; its second name serves nothing and goes with
# kuutti.app's hosts (§8).
locals {
  extra_hosts = merge([
    for d in var.extra_domains : {
      for label in concat(["api"], var.media_enabled ? ["origin.api"] : []) :
      "${label}.${d}" => {
        zone_id      = data.aws_route53_zone.extra[d].zone_id
        distribution = var.media_enabled && label != "origin.api"
      }
    }
  ]...)
}

resource "aws_route53_record" "extra_box" {
  for_each = local.extra_hosts

  zone_id = each.value.zone_id
  name    = each.key
  type    = "A"
  ttl     = each.value.distribution ? null : 300
  records = each.value.distribution ? null : [module.compute.public_ip]

  dynamic "alias" {
    for_each = each.value.distribution ? [1] : []
    content {
      name                   = module.media[0].distribution_domain_name
      zone_id                = module.media[0].distribution_hosted_zone_id
      evaluate_target_health = false
    }
  }
}

resource "aws_route53_record" "extra_distribution_ipv6" {
  for_each = { for fqdn, host in local.extra_hosts : fqdn => host if host.distribution }

  zone_id = each.value.zone_id
  name    = each.key
  type    = "AAAA"

  alias {
    name                   = module.media[0].distribution_domain_name
    zone_id                = module.media[0].distribution_hosted_zone_id
    evaluate_target_health = false
  }
}
