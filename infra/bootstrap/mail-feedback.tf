# SES publishes to the region's default bus, shared by staging and production.
# Whoever can write its rules and targets could copy a production message's
# headers. Keep both paths here, beyond staging's apply role (ADR-083, #196).
locals {
  mail_feedback = { for env in ["staging", "prod"] : env => "${var.project}-${env}-mail" }
}

# Inherit the account's suppression settings (mail.tf) in both environments.
resource "aws_sesv2_configuration_set" "mail" {
  for_each = local.mail_feedback

  configuration_set_name = each.value

  # SES returns empty delivery options even with all defaults. Keep the
  # block so each refresh agrees with AWS without setting a delivery limit.
  delivery_options {}
}

resource "aws_sesv2_configuration_set_event_destination" "feedback" {
  for_each = aws_sesv2_configuration_set.mail

  configuration_set_name = each.value.configuration_set_name
  event_destination_name = "feedback"

  event_destination {
    enabled              = true
    matching_event_types = ["BOUNCE", "COMPLAINT"]

    event_bridge_destination {
      event_bus_arn = "arn:aws:events:${var.region}:${local.account_id}:event-bus/default"
    }
  }
}

# SES adds the configuration set tag itself. Each role may send through
# only its own set, and staging's permissions boundary holds that line.
resource "aws_cloudwatch_event_rule" "feedback" {
  for_each = local.mail_feedback

  name = each.value
  event_pattern = jsonencode({
    source  = ["aws.ses"]
    account = [local.account_id]
    region  = [var.region]
    detail = {
      # SES also reports auto-replies and temporary delivery problems as
      # bounces. Complaints have no bounce object and always count (ADR-084).
      "$or" = [
        { eventType = ["Complaint"] },
        { eventType = ["Bounce"], bounce = { bounceType = ["Permanent"] } },
      ]
      mail = {
        tags = {
          "ses:configuration-set" = [aws_sesv2_configuration_set.mail[each.key].configuration_set_name]
        }
      }
    }
  })
}

resource "aws_sqs_queue" "feedback" {
  for_each = local.mail_feedback

  name                      = each.value
  sqs_managed_sse_enabled   = true
  message_retention_seconds = 1209600 # 14 days to recover a stopped consumer
}

resource "aws_sqs_queue_policy" "feedback" {
  for_each = aws_sqs_queue.feedback

  queue_url = each.value.url
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "FromOwnRule"
        Effect    = "Allow"
        Principal = { Service = "events.amazonaws.com" }
        Action    = "sqs:SendMessage"
        Resource  = each.value.arn
        Condition = { ArnEquals = { "aws:SourceArn" = aws_cloudwatch_event_rule.feedback[each.key].arn } }
      },
      # An allow in a same-account role would otherwise admit a forged event.
      {
        Sid       = "NoOtherSender"
        Effect    = "Deny"
        Principal = "*"
        Action    = "sqs:SendMessage"
        Resource  = each.value.arn
        Condition = { ArnNotEquals = { "aws:SourceArn" = aws_cloudwatch_event_rule.feedback[each.key].arn } }
      },
      {
        Sid       = "OnlyOwnBoxConsumes"
        Effect    = "Deny"
        Principal = "*"
        Action    = ["sqs:ReceiveMessage", "sqs:DeleteMessage"]
        Resource  = each.value.arn
        Condition = { ArnNotEquals = { "aws:PrincipalArn" = "arn:aws:iam::${local.account_id}:role${local.iam_path}${var.project}-api-${each.key}" } }
      },
    ]
  })
}

# One recipient per send. Its suppression tag is already a digest. Neither
# the address nor any header (including the unsubscribe secret) goes to SQS.
# A target DLQ would keep the original event, so alarm instead (observability).
resource "aws_cloudwatch_event_target" "feedback" {
  for_each = aws_sqs_queue.feedback

  rule      = aws_cloudwatch_event_rule.feedback[each.key].name
  target_id = "suppression"
  arn       = each.value.arn

  input_transformer {
    input_paths = {
      hash = "$.detail.mail.tags.suppression[0]"
      kind = "$.detail.eventType"
    }
    input_template = <<-JSON
      {"hash":"<hash>","kind":"<kind>"}
    JSON
  }

  depends_on = [aws_sqs_queue_policy.feedback]
}

# The API gets the queue URL at boot. Its last segment names the configuration
# set too. Publish the parameter only once the route is in place.
resource "aws_ssm_parameter" "mail_feedback_queue_url" {
  for_each = aws_sqs_queue.feedback

  name  = "/${var.project}/${each.key}/mail-feedback-queue-url"
  type  = "String"
  value = each.value.url

  depends_on = [aws_cloudwatch_event_target.feedback, aws_sesv2_configuration_set_event_destination.feedback]
}
