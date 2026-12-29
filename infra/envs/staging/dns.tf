# DNS for staging (TD-4): the zone belongs to the bootstrap, the records to
# the environment that owns the address: the API and Dokploy's own UI and API
# (called by CI). Traefik on the box terminates TLS with one Let's Encrypt
# certificate per host. With media_enabled both names are the CloudFront
# distribution's (ADR-005; §7 and #198 for Dokploy), with their records in
# modules/media, and the box answers to origin.api.staging; without it they
# point at the Elastic IP.
# The moderation panel's admin.staging is the alias of its own distribution,
# declared with it in modules/admin (ADR-025).

data "aws_route53_zone" "main" {
  name = var.domain
}

resource "aws_route53_record" "server" {
  for_each = toset(var.media_enabled ? ["origin.api.staging"] : ["api.staging", "dokploy.staging"])

  zone_id = data.aws_route53_zone.main.zone_id
  name    = "${each.key}.${var.domain}"
  type    = "A"
  ttl     = 300
  records = [module.compute.public_ip]
}

# kumpa.fi was staging's second domain until kuutti.app's names retired
# (ADR-072 §8). Its records are the same ones under new addresses, never
# deleted and made again: a name that is missing for a moment stays missing in
# a resolver for up to fifteen minutes.
moved {
  from = aws_route53_record.extra_box["origin.api.staging.kumpa.fi"]
  to   = aws_route53_record.server["origin.api.staging"]
}

moved {
  from = aws_route53_record.extra_box["api.staging.kumpa.fi"]
  to   = module.media[0].aws_route53_record.alias["api.staging.kumpa.fi A"]
}

moved {
  from = aws_route53_record.extra_distribution_ipv6["api.staging.kumpa.fi"]
  to   = module.media[0].aws_route53_record.alias["api.staging.kumpa.fi AAAA"]
}

moved {
  from = aws_route53_record.extra_box["dokploy.staging.kumpa.fi"]
  to   = module.media[0].aws_route53_record.alias["dokploy.staging.kumpa.fi A"]
}

moved {
  from = aws_route53_record.extra_distribution_ipv6["dokploy.staging.kumpa.fi"]
  to   = module.media[0].aws_route53_record.alias["dokploy.staging.kumpa.fi AAAA"]
}

moved {
  from = module.admin.aws_route53_record.extra_alias["admin.staging.kumpa.fi A"]
  to   = module.admin.aws_route53_record.panel["A"]
}

moved {
  from = module.admin.aws_route53_record.extra_alias["admin.staging.kumpa.fi AAAA"]
  to   = module.admin.aws_route53_record.panel["AAAA"]
}
