# Session Manager's preferences are the account's, not an environment's: they
# govern a shell on production's box as on staging's. Staging declared them until
# ADR-083; whoever may edit them can switch off the record of a session, so they
# live where neither apply role of CI may write.

import {
  to = aws_cloudwatch_log_group.ssm_sessions
  id = "/kuutti/ssm-sessions"
}

resource "aws_cloudwatch_log_group" "ssm_sessions" {
  name              = "/${var.project}/ssm-sessions"
  retention_in_days = 90
}

import {
  to = aws_ssm_document.session_preferences
  id = "SSM-SessionManagerRunShell"
}

resource "aws_ssm_document" "session_preferences" {
  name            = "SSM-SessionManagerRunShell"
  document_type   = "Session"
  document_format = "JSON"

  content = jsonencode({
    schemaVersion = "1.0"
    description   = "Session Manager preferences: every shell is streamed to CloudWatch Logs (#7)."
    sessionType   = "Standard_Stream"
    inputs = {
      cloudWatchLogGroupName      = aws_cloudwatch_log_group.ssm_sessions.name
      cloudWatchEncryptionEnabled = false
      cloudWatchStreamingEnabled  = true
      idleSessionTimeout          = "20"
      maxSessionDuration          = "120"
      runAsEnabled                = false
      # Sessions run as ssm-user; `sudo -i` for root. Every keystroke and
      # every line of output is streamed, so never echo a secret in one.
      shellProfile = {
        linux = "bash"
      }
    }
  })
}
