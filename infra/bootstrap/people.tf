# ---------------------------------------------------------------------------
# What a person may do in this account (ADR-001, Admin access, #192). One group
# of Identity Center, three levels, and the level is chosen at each sign-in or
# by the profile (infra/scripts/aws-login): Read for the day, Operate for a
# box or a database that needs a hand, AdministratorAccess for the rest. Who is
# in the group is by hand and not here: a name is a person's data, and this
# repository is public.
# ---------------------------------------------------------------------------

data "aws_ssoadmin_instances" "this" {}

locals {
  sso_instance   = data.aws_ssoadmin_instances.this.arns[0]
  identity_store = data.aws_ssoadmin_instances.this.identity_store_ids[0]
}

data "aws_identitystore_group" "admins" {
  identity_store_id = local.identity_store

  alternate_identifier {
    unique_attribute {
      attribute_path  = "DisplayName"
      attribute_value = "admins"
    }
  }
}

# Made by hand with the instance and never managed here: an apply runs under it,
# and a mistake in it would lock out everybody but root.
data "aws_ssoadmin_permission_set" "admin" {
  instance_arn = local.sso_instance
  name         = "AdministratorAccess"
}

# ReadOnlyAccess is broader than its name (main.tf, ci_plan_deny_data): without
# these it reads every secret, every photo and the waiting list. The list is
# that one's, less what a person needs and a pull request's plan does not: the
# API's logs, which carry no personal data but an account's id, and the event
# history. A read added to one is considered for the other.
data "aws_iam_policy_document" "person_deny_data" {
  source_policy_documents = [data.aws_iam_policy_document.ci_plan_waitlist.json]

  statement {
    sid    = "NoSecretsNoPersonalData"
    effect = "Deny"
    actions = [
      # Every SecureString of SSM and every object under a KMS key.
      "kms:Decrypt",
      "secretsmanager:GetSecretValue",
      "rds:DownloadDBLogFilePortion",
      "rds:DownloadCompleteDBLogFile",
      "cloudfront-keyvaluestore:Get*",
      "cloudfront-keyvaluestore:List*",
      "cloudfront:TestFunction",
      "wafv2:GetRateBasedStatementManagedKeys",
      "wafv2:GetSampledRequests",
      "ses:GetSuppressedDestination",
      "ses:ListSuppressedDestinations",
      "pi:Get*",
      "pi:Describe*",
    ]
    resources = ["*"]
  }

  # What was typed and shown in every shell on a box (sessions.tf).
  statement {
    sid    = "NoSessionRecords"
    effect = "Deny"
    actions = [
      "logs:GetLogEvents",
      "logs:FilterLogEvents",
      "logs:StartQuery",
      "logs:StartLiveTail",
    ]
    resources = [
      aws_cloudwatch_log_group.ssm_sessions.arn,
      "${aws_cloudwatch_log_group.ssm_sessions.arn}:*",
    ]
  }

  # Of every bucket, the state files alone, for a plan without a lock: not the
  # photos, and not the Dokploy backups beside the state.
  statement {
    sid           = "StateFilesOnly"
    effect        = "Deny"
    actions       = ["s3:GetObject", "s3:GetObjectVersion"]
    not_resources = ["${aws_s3_bucket.state.arn}/*.tfstate"]
  }
}

data "aws_iam_policy_document" "read" {
  source_policy_documents = [data.aws_iam_policy_document.person_deny_data.json]

  # The website's app: its environment variables and its build logs.
  statement {
    sid       = "NoWebsiteApp"
    effect    = "Deny"
    actions   = ["amplify:Get*", "amplify:List*"]
    resources = ["*"]
  }
}

# A shell on a box is root on it, and so its instance role, which reads that
# environment's parameters and photos: on production Operate is trusted with
# people's data as AdministratorAccess is. What it lacks is a way to change who
# may do what, to delete, or to write a secret.
data "aws_iam_policy_document" "operate" {
  source_policy_documents = [data.aws_iam_policy_document.person_deny_data.json]

  statement {
    sid    = "BoxesAndDatabases"
    effect = "Allow"
    actions = [
      "ssm:StartSession",
      "ssm:ResumeSession",
      "ssm:TerminateSession",
      "ssm:SendCommand",
      "ssm:CancelCommand",
      "ssmmessages:OpenDataChannel",
      "ec2:RebootInstances",
      "ec2:StartInstances",
      "ec2:StopInstances",
      "rds:RebootDBInstance",
      "rds:CreateDBSnapshot",
      # The addresses the edge's rate rule does not count (capacity.md).
      "wafv2:UpdateIPSet",
      # The website's visitor counts (infra/scripts/site-traffic.sh).
      "amplify:GenerateAccessLogs",
    ]
    resources = ["*"]
  }
}

locals {
  levels = {
    Read = {
      description = "Look at everything but secrets and personal data"
      session     = "PT8H"
      policy      = data.aws_iam_policy_document.read.json
    }
    Operate = {
      description = "Read, and a shell on the boxes, restarts and snapshots"
      session     = "PT4H"
      policy      = data.aws_iam_policy_document.operate.json
    }
  }
}

resource "aws_ssoadmin_permission_set" "level" {
  for_each = local.levels

  instance_arn     = local.sso_instance
  name             = each.key
  description      = each.value.description
  session_duration = each.value.session
}

resource "aws_ssoadmin_managed_policy_attachment" "read_only" {
  for_each = local.levels

  instance_arn       = local.sso_instance
  permission_set_arn = aws_ssoadmin_permission_set.level[each.key].arn
  managed_policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_ssoadmin_permission_set_inline_policy" "level" {
  for_each = local.levels

  instance_arn       = local.sso_instance
  permission_set_arn = aws_ssoadmin_permission_set.level[each.key].arn
  inline_policy      = each.value.policy
}

resource "aws_ssoadmin_account_assignment" "admins" {
  for_each = merge(
    { for name, set in aws_ssoadmin_permission_set.level : name => set.arn },
    { AdministratorAccess = data.aws_ssoadmin_permission_set.admin.arn },
  )

  instance_arn       = local.sso_instance
  permission_set_arn = each.value
  principal_type     = "GROUP"
  principal_id       = data.aws_identitystore_group.admins.group_id
  target_type        = "AWS_ACCOUNT"
  target_id          = local.account_id

  # Nobody gets a level before its denies are on it.
  depends_on = [aws_ssoadmin_permission_set_inline_policy.level]
}
