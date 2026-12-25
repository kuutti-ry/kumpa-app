# One reviewed setting for OpenTofu and deploy.yml. See infra/README.md
# for the initial image, the rollout order and reversal (ADR-079).
locals {
  api_failover = jsondecode(file("${path.module}/api-failover.json"))
  api_names    = [for domain in concat([var.domain], var.extra_domains) : "api.${domain}"]
}

module "failover" {
  source = "../../modules/failover"
  count  = local.api_failover.phase == "off" ? 0 : 1

  environment           = local.environment
  capacity              = local.api_failover.capacity
  initial_image         = local.api_failover.initial_image
  mode                  = { off = "standby", standby = "standby", drain = "standby", elect = "on", live = "on" }[local.api_failover.phase]
  instance_type         = var.instance_type
  ami                   = local.api_failover.ami
  instance_profile      = module.compute.instance_profile
  role_name             = module.compute.role_name
  log_group             = module.compute.log_group_name
  alerts_topic_arn      = module.observability.alerts_topic_arn
  allocation_id         = module.compute.allocation_id
  public_ip             = module.compute.public_ip
  public_subnet_ids     = [module.network.public_subnet_id, module.network.public_second_subnet_id]
  api_security_group_id = module.network.api_security_group_id
  api_hosts             = concat(local.api_names, var.media_enabled ? [for name in local.api_names : "origin.${name}"] : [])
}

# The apply guard compares this with the last applied phase in the plan.
# No credentials, image approvals or keys belong in this output.
output "api_recovery" {
  # Include this root output in the targeted manual plan too. Without a
  # resource dependency OpenTofu omits it, losing the phase transition.
  depends_on = [module.failover]
  value = {
    phase    = local.api_failover.phase
    capacity = local.api_failover.capacity
  }
}
