# The mail consumer trusts the queue. Exercise the planned AWS contract in
# both environments without an AWS session, state or a real address.
mock_provider "aws" {
  mock_resource "aws_sqs_queue" {
    defaults = {
      arn = "arn:aws:sqs:eu-central-1:123456789012:example"
      url = "https://sqs.eu-central-1.amazonaws.com/123456789012/example"
    }
  }
  mock_resource "aws_cloudwatch_event_rule" {
    defaults = { arn = "arn:aws:events:eu-central-1:123456789012:rule/example" }
  }
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
}

mock_provider "aws" {
  alias = "us_east_1"
}

variables {
  github_owner_id      = "1"
  github_repository_id = "2"
  billing_alert_email  = "alerts@example.invalid"
}

run "mail_feedback" {
  command = plan
  plan_options {
    target = [aws_ssm_parameter.mail_feedback_queue_url]
  }

  assert {
    condition = alltrue([for env in ["staging", "prod"] :
      aws_ssm_parameter.mail_feedback_queue_url[env].value == aws_sqs_queue.feedback[env].url &&
      aws_sqs_queue.feedback[env].sqs_managed_sse_enabled &&
      aws_sqs_queue.feedback[env].name == "kuutti-${env}-mail" &&
      aws_ssm_parameter.mail_feedback_queue_url[env].name == "/kuutti/${env}/mail-feedback-queue-url" &&
      aws_sesv2_configuration_set_event_destination.feedback[env].configuration_set_name == aws_sqs_queue.feedback[env].name &&
      aws_sesv2_configuration_set_event_destination.feedback[env].event_destination[0].enabled &&
      aws_sesv2_configuration_set_event_destination.feedback[env].event_destination[0].matching_event_types == toset(["BOUNCE", "COMPLAINT"])
    ])
    error_message = "Each encrypted queue must name the SES set that publishes its feedback."
  }

  assert {
    condition = alltrue([for config in aws_sesv2_configuration_set.mail :
      length(config.delivery_options) == 1
    ])
    error_message = "Keep the delivery options block that SES returns even with default settings."
  }

  assert {
    condition = alltrue([for env in ["staging", "prod"] :
      jsondecode(aws_cloudwatch_event_rule.feedback[env].event_pattern) == {
        account = ["123456789012"]
        source  = ["aws.ses"]
        region  = ["eu-central-1"]
        detail = {
          "$or" = [
            { eventType = ["Complaint"] },
            { eventType = ["Bounce"], bounce = { bounceType = ["Permanent"] } },
          ]
          mail = {
            tags = {
              "ses:configuration-set" = ["kuutti-${env}-mail"]
            }
          }
        }
      }
    ])
    error_message = "Only complaints and permanent bounces from this account, region and configuration set may reach the queue."
  }

  assert {
    condition = alltrue([for env in ["staging", "prod"] :
      aws_cloudwatch_event_target.feedback[env].arn == aws_sqs_queue.feedback[env].arn &&
      aws_cloudwatch_event_target.feedback[env].rule == "kuutti-${env}-mail" &&
      aws_cloudwatch_event_target.feedback[env].input_transformer[0].input_paths == tomap({
        kind = "$.detail.eventType"
        hash = "$.detail.mail.tags.suppression[0]"
      }) &&
      jsondecode(aws_cloudwatch_event_target.feedback[env].input_transformer[0].input_template) == {
        kind = "<kind>"
        hash = "<hash>"
      }
    ])
    error_message = "SQS must receive only the suppression tag and event kind, never the SES envelope or headers."
  }

  assert {
    condition = alltrue([for env, rules in {
      for key, policy in aws_sqs_queue_policy.feedback : key => {
        for rule in jsondecode(policy.policy).Statement : rule.Sid => rule
      }
      } : length(rules) == 3 &&
      alltrue([for rule in rules : rule.Resource == aws_sqs_queue.feedback[env].arn]) &&
      rules.FromOwnRule.Effect == "Allow" && rules.FromOwnRule.Principal.Service == "events.amazonaws.com" &&
      rules.FromOwnRule.Action == "sqs:SendMessage" &&
      rules.FromOwnRule.Condition.ArnEquals["aws:SourceArn"] == aws_cloudwatch_event_rule.feedback[env].arn &&
      rules.NoOtherSender.Effect == "Deny" && rules.NoOtherSender.Principal == "*" &&
      rules.NoOtherSender.Action == "sqs:SendMessage" &&
      rules.NoOtherSender.Condition.ArnNotEquals["aws:SourceArn"] == aws_cloudwatch_event_rule.feedback[env].arn &&
      rules.OnlyOwnBoxConsumes.Effect == "Deny" && rules.OnlyOwnBoxConsumes.Principal == "*" &&
      toset(rules.OnlyOwnBoxConsumes.Action) == toset(["sqs:ReceiveMessage", "sqs:DeleteMessage"]) &&
      rules.OnlyOwnBoxConsumes.Condition.ArnNotEquals["aws:PrincipalArn"] == "arn:aws:iam::123456789012:role/kuutti/kuutti-api-${env}"
    ])
    error_message = "A broader role must be unable to forge or consume feedback."
  }
}
