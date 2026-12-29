# Production DNS (TD-4). The bootstrap owns the zone. The API's name is the
# distribution's since the media cutover (ADR-005, #25), with its records in
# modules/media, and CloudFront connects to Caddy at origin.api. The panel
# records belong to modules/admin (ADR-025).
data "aws_route53_zone" "main" {
  name = var.domain
}

# The original server can still be brought back during a handover.
# Once live, Caddy serves the API alone (ADR-079 §4): no record, alias or
# certificate name of Dokploy's.
locals {
  dokploy_hosts = local.api_failover.phase == "live" ? [] : ["dokploy"]
}

resource "aws_route53_record" "box" {
  for_each = toset(var.media_enabled ? ["origin.api"] : concat(["api"], local.dokploy_hosts))

  zone_id = data.aws_route53_zone.main.zone_id
  name    = "${each.key}.${var.domain}"
  type    = "A"
  ttl     = 300
  records = [module.compute.public_ip]
}

# The records of the API and the panel are the same ones under the addresses
# the modules have given them since kuutti.app's names retired (ADR-072 §8).
moved {
  from = module.media[0].aws_route53_record.api["A"]
  to   = module.media[0].aws_route53_record.alias["api.kumpa.fi A"]
}

moved {
  from = module.media[0].aws_route53_record.api["AAAA"]
  to   = module.media[0].aws_route53_record.alias["api.kumpa.fi AAAA"]
}

moved {
  from = module.admin.aws_route53_record.admin
  to   = module.admin.aws_route53_record.panel
}
