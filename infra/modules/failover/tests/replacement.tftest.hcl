# ADR-079, #741. Plan the module in isolation, with no AWS calls or state.
mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
  mock_data "aws_region" {
    defaults = { region = "eu-central-1" }
  }
  mock_resource "aws_launch_template" {
    defaults = {
      id             = "lt-0123456789abcdef0"
      latest_version = 1
    }
  }
}

variables {
  environment           = "staging"
  mode                  = "standby"
  initial_image         = "ghcr.io/kuutti-ry/kuutti-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  ami                   = "ami-0123456789abcdef0"
  instance_type         = "t4g.micro"
  instance_profile      = "kuutti-staging-api"
  role_name             = "kuutti-staging-api"
  log_group             = "/kuutti/staging/api"
  alerts_topic_arn      = "arn:aws:sns:eu-central-1:123456789012:kuutti-staging-alerts"
  api_security_group_id = "sg-0123456789abcdef0"
  public_subnet_ids     = ["subnet-0123456789abcdef0", "subnet-0123456789abcdef1"]
  allocation_id         = "eipalloc-0123456789abcdef0"
  public_ip             = "192.0.2.1"
  api_hosts             = ["api.staging.kuutti.app", "origin.api.staging.kuutti.app", "api.staging.kumpa.fi", "origin.api.staging.kumpa.fi"]
}

run "prepare_without_moving_the_address" {
  command = plan

  assert {
    condition = (
      length(aws_iam_role_policy.address) == 0 &&
      aws_ssm_parameter.mode.value == "standby" &&
      aws_cloudwatch_metric_alarm.unavailable["single"].metric_name == "ApiLive"
    )
    error_message = "Preparation must leave the address alone and monitor liveness."
  }

  # Count bytes from unpadded base64, including non-ASCII shell comments.
  assert {
    condition     = floor(length(trim(aws_launch_template.api["single"].user_data, "=")) * 3 / 4) <= 16384
    error_message = "Rendered user data exceeds EC2's 16 KiB limit."
  }
}

run "replace_one_host_in_either_zone" {
  command = plan
  variables { mode = "on" }

  assert {
    condition = (
      aws_autoscaling_group.api["single"].min_size == 1 &&
      aws_autoscaling_group.api["single"].desired_capacity == 1 &&
      aws_autoscaling_group.api["single"].max_size == 1 &&
      aws_autoscaling_group.api["single"].health_check_type == "EC2" &&
      toset(aws_autoscaling_group.api["single"].vpc_zone_identifier) == toset(var.public_subnet_ids) &&
      one(aws_autoscaling_group.api["single"].availability_zone_distribution).capacity_distribution_strategy == "balanced-best-effort" &&
      contains(aws_autoscaling_group.api["single"].suspended_processes, "AZRebalance")
    )
    error_message = "One EC2-checked host must be replaceable in either public subnet without a forced return."
  }

  assert {
    condition = (
      aws_ssm_parameter.mode.value == "on" &&
      aws_cloudwatch_metric_alarm.unavailable["single"].metric_name == "ApiActive" &&
      aws_cloudwatch_metric_alarm.unavailable["single"].treat_missing_data == "breaching"
    )
    error_message = "Serving mode must alarm when no active API reports."
  }

  assert {
    condition = (
      one(aws_launch_template.api["single"].tag_specifications).resource_type == "network-interface" &&
      one(aws_launch_template.api["single"].tag_specifications).tags.KuuttiGroup == aws_autoscaling_group.api["single"].name &&
      one(aws_iam_role_policy.address).role == var.role_name &&
      toset([for grant in jsondecode(one(aws_iam_role_policy.address).policy).Statement : jsonencode(grant)]) == toset([
        jsonencode({
          Effect   = "Allow"
          Action   = "ec2:AssociateAddress"
          Resource = "arn:aws:ec2:eu-central-1:123456789012:elastic-ip/${var.allocation_id}"
        }),
        jsonencode({
          Effect    = "Allow"
          Action    = "ec2:AssociateAddress"
          Resource  = "arn:aws:ec2:eu-central-1:123456789012:network-interface/*"
          Condition = { StringEquals = { "aws:ResourceTag/KuuttiGroup" = aws_autoscaling_group.api["single"].name } }
        })
      ])
    )
    error_message = "Grant only association of this address to interfaces tagged for this group."
  }
}

run "reject_mutable_image_tag" {
  command = plan
  variables { initial_image = "ghcr.io/kuutti-ry/kuutti-api:latest" }
  expect_failures = [aws_ssm_parameter.image]
}

run "reject_unpinned_ami" {
  command = plan
  variables { ami = "ami-latest" }
  expect_failures = [aws_launch_template.api]
}

run "reject_repeated_subnet" {
  command = plan
  variables { public_subnet_ids = ["subnet-0123456789abcdef0", "subnet-0123456789abcdef0"] }
  expect_failures = [var.public_subnet_ids]
}

run "warm_one_per_zone" {
  command = plan
  variables {
    mode     = "on"
    capacity = "warm"
  }
  assert {
    condition = (
      length(aws_autoscaling_group.api) == 2 &&
      alltrue([for k, group in aws_autoscaling_group.api :
        group.desired_capacity == 1 &&
        one(group.vpc_zone_identifier) == var.public_subnet_ids[k == "a" ? 0 : 1] &&
        aws_ssm_parameter.image[k].name == "/kuutti/staging/api-image-${k}" &&
        aws_cloudwatch_metric_alarm.unavailable[k].dimensions.Slot == k &&
        aws_cloudwatch_metric_alarm.unavailable[k].metric_name == "ApiLive" &&
        floor(length(trim(aws_launch_template.api[k].user_data, "=")) * 3 / 4) <= 16384
      ]) && length(aws_iam_role_policy.address) == 1
    )
    error_message = "Each warm contender needs a separate subnet, approval and liveness alarm, sharing the EIP."
  }
}
