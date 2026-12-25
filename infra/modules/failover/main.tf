# ADR-079, #741. One serving API. Optionally keep its replacement running.
data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  name      = "kuutti-${var.environment}-failover"
  namespace = "Kuutti/${var.environment}/box"
  ec2_arn   = "arn:aws:ec2:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}"
  # With a warm standby each group owns one zone and a distinct image
  # approval. Only the holder of the database lock may claim the one EIP.
  groups = var.capacity == "warm" ? tomap({
    a = [var.public_subnet_ids[0]]
    b = [var.public_subnet_ids[1]]
  }) : tomap({ single = var.public_subnet_ids })
  headroom = base64gzip(templatefile("${path.module}/../compute/templates/headroom.sh.tpl", {
    region    = data.aws_region.current.region
    namespace = local.namespace
    swap_mb   = 0
  }))
}

# A replacement reads the same digest as its predecessor. After initial
# provisioning the protected deployment workflow owns the digest.
resource "aws_ssm_parameter" "image" {
  for_each        = local.groups
  name            = "/kuutti/${var.environment}/api-image${each.key == "single" ? "" : "-${each.key}"}"
  type            = "String"
  value           = var.initial_image
  allowed_pattern = "^ghcr[.]io/kuutti-ry/kuutti-api@sha256:[0-9a-f]{64}$"

  lifecycle {
    ignore_changes = [value]
    precondition {
      condition     = can(regex("^ghcr[.]io/kuutti-ry/kuutti-api@sha256:[0-9a-f]{64}$", var.initial_image))
      error_message = "Bootstrap with the attested API digest from a successful deployment."
    }
  }
}

# The timer picks up the initial handover without a second boot.
resource "aws_ssm_parameter" "mode" {
  name            = "/kuutti/${var.environment}/api-mode"
  type            = "String"
  value           = var.mode
  allowed_pattern = "^(standby|on)$"
}

# Only an interface created by this template can receive this allocation.
# The standby trial grants no address rights. No rights to release, list,
# allocate or tag addresses, nor to detach the old interface.
resource "aws_iam_role_policy" "address" {
  count = var.mode == "on" ? 1 : 0
  name  = local.name
  role  = var.role_name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "ec2:AssociateAddress"
        Resource = "${local.ec2_arn}:elastic-ip/${var.allocation_id}"
      },
      {
        Effect    = "Allow"
        Action    = "ec2:AssociateAddress"
        Resource  = "${local.ec2_arn}:network-interface/*"
        Condition = { StringEquals = { "aws:ResourceTag/KuuttiGroup" = local.name } }
      }
    ]
  })
}

resource "aws_launch_template" "api" {
  for_each      = local.groups
  name_prefix   = "${local.name}-${each.key}-"
  image_id      = var.ami
  instance_type = var.instance_type
  tag_specifications {
    resource_type = "network-interface"
    tags          = { KuuttiGroup = local.name }
  }

  iam_instance_profile {
    name = var.instance_profile
  }

  # No NAT. A fresh host needs egress before it takes the Elastic IP.
  network_interfaces {
    associate_public_ip_address = true
    delete_on_termination       = true
    security_groups             = [var.api_security_group_id]
  }
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
  }
  block_device_mappings {
    device_name = "/dev/sda1"
    ebs {
      volume_type           = "gp3"
      volume_size           = 30
      encrypted             = true
      delete_on_termination = true
    }
  }
  credit_specification {
    cpu_credits = var.environment == "prod" ? "unlimited" : "standard"
  }

  user_data = base64encode(templatefile("${path.module}/templates/user_data.sh.tpl", {
    environment = var.environment
    region      = data.aws_region.current.region
    log_group   = var.log_group
    slot        = each.key
    caddy_hosts = join(", ", var.api_hosts)
    address_script = base64gzip(templatefile("${path.module}/templates/address.sh.tpl", {
      public_ip     = var.public_ip
      allocation_id = var.allocation_id
      region        = data.aws_region.current.region
    }))
    headroom = local.headroom
  }))

  lifecycle {
    create_before_destroy = true
    precondition {
      condition     = can(regex("^ami-[0-9a-f]{17}$", var.ami))
      error_message = "Pin the reviewed arm64 Ubuntu AMI for replacements."
    }
  }
}

resource "aws_autoscaling_group" "api" {
  for_each                  = local.groups
  name                      = each.key == "single" ? local.name : "${local.name}-${each.key}"
  vpc_zone_identifier       = each.value
  min_size                  = 1
  max_size                  = 1
  desired_capacity          = 1
  health_check_type         = "EC2"
  health_check_grace_period = 300
  enabled_metrics           = ["GroupInServiceInstances"]
  # Do not move a healthy singleton just to rebalance after a zone recovers.
  suspended_processes = ["AZRebalance"]
  availability_zone_distribution {
    capacity_distribution_strategy = "balanced-best-effort"
  }
  launch_template {
    id      = aws_launch_template.api[each.key].id
    version = tostring(aws_launch_template.api[each.key].latest_version)
  }
  dynamic "tag" {
    for_each = {
      Name        = "kuutti-${var.environment}"
      Environment = var.environment
      Project     = "kuutti"
      ManagedBy   = "opentofu"
    }
    content {
      key                 = tag.key
      value               = tag.value
      propagate_at_launch = true
    }
  }
  depends_on = [aws_ssm_parameter.image, aws_ssm_parameter.mode, aws_iam_role_policy.address]
}

# The group uses EC2 health. Database or registry outages must never put
# it in a loop that repeatedly destroys an otherwise healthy host.
resource "aws_cloudwatch_metric_alarm" "unavailable" {
  for_each            = local.groups
  dimensions          = each.key == "single" ? {} : { Slot = each.key }
  alarm_name          = "${local.name}-${each.key}-unavailable"
  alarm_description   = "Missing healthy API process or lost election. See docs/runbooks/alerts.md."
  namespace           = local.namespace
  metric_name         = var.mode == "on" && each.key == "single" ? "ApiActive" : "ApiLive"
  period              = 60
  statistic           = "Maximum"
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = [var.alerts_topic_arn]
  ok_actions          = [var.alerts_topic_arn]
}

# In warm mode the public probe watches service. ApiLive above watches
# each contender independently. The normal host alarms follow group a.
resource "aws_cloudwatch_metric_alarm" "second" {
  for_each            = var.capacity == "warm" ? toset(["StatusCheckFailed", "CPUCreditBalance"]) : toset([])
  alarm_name          = "${local.name}-b-${each.key}"
  alarm_description   = "EC2 status or credit warning in zone b. See docs/runbooks/alerts.md."
  namespace           = "AWS/EC2"
  dimensions          = { AutoScalingGroupName = aws_autoscaling_group.api["b"].name }
  metric_name         = each.key
  period              = each.key == "StatusCheckFailed" ? 60 : 300
  statistic           = each.key == "StatusCheckFailed" ? "Maximum" : "Minimum"
  evaluation_periods  = 2
  comparison_operator = each.key == "StatusCheckFailed" ? "GreaterThanThreshold" : "LessThanThreshold"
  threshold           = each.key == "StatusCheckFailed" ? 0 : 20
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alerts_topic_arn]
  ok_actions          = [var.alerts_topic_arn]
}
