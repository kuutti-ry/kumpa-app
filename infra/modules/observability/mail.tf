# The bootstrap owns the EventBridge rule and the SQS queue (#196). A failed
# delivery and a stopped consumer need different responses (infra/README.md).
resource "aws_cloudwatch_metric_alarm" "mail_feedback_failed" {
  alarm_name          = "${local.name}-mail-feedback-failed"
  alarm_description   = "EventBridge failed to deliver a bounce or complaint. Check the target and queue policy."
  namespace           = "AWS/Events"
  metric_name         = "FailedInvocations"
  dimensions          = { RuleName = "${local.name}-mail" }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "mail_feedback_waiting" {
  alarm_name          = "${local.name}-mail-feedback-waiting"
  alarm_description   = "Mail feedback has been pending for five minutes. Check the API consumer and its instance role."
  evaluation_periods  = 5
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"

  # AgeOfOldestMessage excludes repeatedly retried messages. Count both
  # waiting and in-flight ones so a malformed message also trips the alarm.
  metric_query {
    id          = "pending"
    expression  = "visible + inflight"
    return_data = true
  }

  dynamic "metric_query" {
    for_each = {
      visible  = "ApproximateNumberOfMessagesVisible"
      inflight = "ApproximateNumberOfMessagesNotVisible"
    }
    content {
      id = metric_query.key
      metric {
        namespace   = "AWS/SQS"
        metric_name = metric_query.value
        dimensions  = { QueueName = "${local.name}-mail" }
        stat        = "Maximum"
        period      = 60
      }
    }
  }

  treat_missing_data = "notBreaching"
  alarm_actions      = [aws_sns_topic.alerts.arn]
  ok_actions         = [aws_sns_topic.alerts.arn]
}
