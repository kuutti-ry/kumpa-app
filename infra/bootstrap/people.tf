# ---------------------------------------------------------------------------
# What a person may do in this account (ADR-001, Admin access, #192). One group
# of Identity Center, three levels, and the level is chosen at each sign-in or
# by the profile (infra/scripts/aws-login): Read for the day, Operate for a
# box or a database that needs a hand, AdministratorAccess for the rest. Who is
# in the group is by hand and not here: a name is a person's data, and this
# repository is public.
#
# AdministratorAccess is by hand too, the set and the group's hold on it: an
# apply runs under it, so a mistake or a revert here would lock out everybody
# but root (docs/runbooks/aws-account-setup.md §5).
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

# ReadOnlyAccess is broader than its name (main.tf, ci_plan_deny_data): without
# these, and the denies of kms:Decrypt in each level below, it reads every
# secret, every photo and the waiting list. The list is
# that one's, less what a person needs and a pull request's plan does not: the
# API's logs, which carry no personal data but an account's id, and the event
# history. A read added to one is considered for the other.
data "aws_iam_policy_document" "person_deny_data" {
  source_policy_documents = [data.aws_iam_policy_document.ci_plan_waitlist.json]

  statement {
    sid    = "NoSecretsNoPersonalData"
    effect = "Deny"
    actions = [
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
      "sqs:ReceiveMessage", # Mail feedback holds address hashes (#196).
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

  # kms:Decrypt opens every SecureString of SSM and every object under a KMS key.
  # Then what was run on a box and what it printed, and the website's app: its
  # environment variables and its build logs.
  statement {
    sid    = "NoDecryptionNoOutput"
    effect = "Deny"
    actions = [
      "kms:Decrypt",
      "ssm:ListCommands",
      "ssm:ListCommandInvocations",
      "ssm:GetCommandInvocation",
      "amplify:Get*",
      "amplify:List*",
    ]
    resources = ["*"]
  }
}

# A shell on a box is root on it, and so its instance role, which reads that
# environment's parameters and photos: on production Operate is trusted with
# people's data as AdministratorAccess is. What it lacks is a way to change
# rights in AWS, to delete a resource of AWS's, or to write a secret there.
data "aws_iam_policy_document" "operate" {
  source_policy_documents = [data.aws_iam_policy_document.person_deny_data.json]

  # Left to EC2, which starts a box on its encrypted volume with it.
  statement {
    sid       = "NoDecryptionOfOurs"
    effect    = "Deny"
    actions   = ["kms:Decrypt"]
    resources = ["*"]

    condition {
      test     = "StringNotEquals"
      variable = "kms:ViaService"
      values   = ["ec2.${var.region}.amazonaws.com"]
    }
  }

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
      # The website's visitor counts (infra/scripts/site-traffic.sh).
      "amplify:GenerateAccessLogs",
    ]
    resources = ["*"]
  }

  # The addresses staging's rate rule does not count, for a load test
  # (docs/runbooks/capacity.md).
  statement {
    sid       = "LoadTestAddress"
    effect    = "Allow"
    actions   = ["wafv2:UpdateIPSet"]
    resources = ["arn:aws:wafv2:us-east-1:${local.account_id}:global/ipset/${var.project}-staging-edge-unlimited/*"]
  }
}

locals {
  levels = {
    Read = {
      description = "Look at everything but secrets and the data of the people of the app"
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
  for_each = local.levels

  instance_arn       = local.sso_instance
  permission_set_arn = aws_ssoadmin_permission_set.level[each.key].arn
  principal_type     = "GROUP"
  principal_id       = data.aws_identitystore_group.admins.group_id
  target_type        = "AWS_ACCOUNT"
  target_id          = local.account_id

  # Nobody gets a level before its denies are on it.
  depends_on = [aws_ssoadmin_permission_set_inline_policy.level]
}
