# Staging's apply role (ADR-083). Staging applies from main with nobody asked,
# so its role may act on staging's resources alone: the plan role's reads, and
# an allow-list of writes, each held to staging by a name, a tag, a record name
# or a pinned id. Production's role, kuutti-ci-apply, stays PowerUser behind
# prod's reviewer (main.tf).
#
# An allow-list fails closed: a write it lacks is a red `apply staging`, added
# here and applied by the maintainer. Never widen one to `*`, and never hold a
# write by aws:RequestTag except on the ARN of the thing being made: a request
# names its own tags, so on anything that exists it holds nothing.

# ARNs are written out by name, so that `tofu plan` shows each policy whole
# before it is applied.

locals {
  staging            = "${var.project}-staging"
  staging_boundary   = "arn:aws:iam::${local.account_id}:policy${local.iam_path}${var.project}-boundary-staging"
  staging_role       = "arn:aws:iam::${local.account_id}:role${local.iam_path}${var.project}-api-staging"
  staging_buckets    = [for b in ["media", "admin"] : "arn:aws:s3:::${var.project}-${b}-staging-${local.account_id}"]
  staging_parameters = "arn:aws:ssm:${var.region}:${local.account_id}:parameter/${var.project}/staging"
  staging_logs       = "arn:aws:logs:${var.region}:${local.account_id}:log-group:/${var.project}/staging/*"
  staging_topics     = "arn:aws:sns:*:${local.account_id}:${local.staging}-alerts*"
  staging_ec2        = "arn:aws:ec2:${var.region}:${local.account_id}"

  # Every host of staging in both zones, and the validation records under them.
  staging_hosts = [for z in [aws_route53_zone.main, aws_route53_zone.kumpa] : "*.staging.${z.name}"]

  # What carries neither a name in its ARN nor a tag, by id. One that staging
  # replaces gets a new id, which is a red `apply staging` until it is here.
  staging_pinned = [
    "arn:aws:cloudfront::${local.account_id}:cache-policy/bd5ed15f-2820-4d56-b412-880cdd5a9173",
    "arn:aws:cloudfront::${local.account_id}:origin-request-policy/2c0e0ca6-1333-4dac-a0dc-5fb81fdf5488",
    "arn:aws:cloudfront::${local.account_id}:response-headers-policy/fce3ce87-1518-41c4-8e4f-35fcf2c3852c",
    "arn:aws:route53:::healthcheck/b07485ec-37f1-4dbe-9637-40709a71d054",
  ]
}

data "aws_iam_policy_document" "github_assume_apply_staging" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:repository_id"
      values   = [var.github_repository_id]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:repository_owner_id"
      values   = [var.github_owner_id]
    }

    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${local.sub_prefix}:environment:staging"]
    }

    # The environment admits main alone, which is a setting of GitHub's; said
    # again here, so that the setting is not the only thing that says it.
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:ref"
      values   = ["refs/heads/main"]
    }
  }
}

resource "aws_iam_role" "ci_apply_staging" {
  name                 = "${var.project}-ci-apply-staging"
  path                 = local.iam_path
  assume_role_policy   = data.aws_iam_policy_document.github_assume_apply_staging.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "ci_apply_staging_readonly" {
  role       = aws_iam_role.ci_apply_staging.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

# The plan role's denies (main.tf), with two differences: of the state bucket
# only staging's own state is readable, and kms:Decrypt is left to EC2, which
# starts a box on its encrypted volume with it, and to ACM.
data "aws_iam_policy_document" "ci_apply_staging_deny" {
  statement {
    sid       = "NoDataReads"
    effect    = "Deny"
    actions   = setsubtract(jsondecode(data.aws_iam_policy_document.ci_plan_deny_data.json).Statement[0].Action, ["kms:Decrypt"])
    resources = ["*"]
  }

  statement {
    sid       = "NoDecryptionOfOurs"
    effect    = "Deny"
    actions   = ["kms:Decrypt"]
    resources = ["*"]

    condition {
      test     = "StringNotEquals"
      variable = "kms:ViaService"
      values   = ["ec2.${var.region}.amazonaws.com", "acm.us-east-1.amazonaws.com"]
    }
  }

  statement {
    sid           = "NoObjectsButOwnState"
    effect        = "Deny"
    actions       = ["s3:GetObject", "s3:GetObjectVersion"]
    not_resources = ["${aws_s3_bucket.state.arn}/staging/*"]
  }
}

resource "aws_iam_role_policy" "ci_apply_staging_deny" {
  name   = "deny-data-access"
  role   = aws_iam_role.ci_apply_staging.id
  policy = data.aws_iam_policy_document.ci_apply_staging_deny.json
}

resource "aws_iam_role_policy" "ci_apply_staging_waitlist" {
  name   = "waitlist-metadata-only"
  role   = aws_iam_role.ci_apply_staging.id
  policy = data.aws_iam_policy_document.ci_plan_waitlist.json
}

data "aws_iam_policy_document" "ci_apply_staging_write" {
  statement {
    sid       = "OwnState"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.state.arn}/staging/*"]
  }

  # Held by a name in the ARN.
  statement {
    sid       = "OwnBuckets"
    actions   = ["s3:Put*", "s3:DeleteBucketPolicy", "s3:TagResource", "s3:UntagResource"]
    resources = local.staging_buckets
  }

  # The panel's build (admin-deploy.yml). Photos are the API's to write.
  statement {
    sid       = "PanelFiles"
    actions   = ["s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"]
    resources = ["${local.staging_buckets[1]}/*"]
  }

  statement {
    sid = "OwnParametersAndDocuments"
    actions = [
      "ssm:PutParameter",
      "ssm:DeleteParameter",
      "ssm:DeleteParameters",
      "ssm:CreateDocument",
      "ssm:UpdateDocument",
      "ssm:UpdateDocumentDefaultVersion",
      "ssm:DeleteDocument",
      "ssm:AddTagsToResource",
      "ssm:RemoveTagsFromResource",
    ]
    resources = [
      "${local.staging_parameters}/*",
      "arn:aws:ssm:${var.region}:${local.account_id}:document/${local.staging}-*",
    ]
  }

  statement {
    sid = "OwnLogGroups"
    actions = [
      "logs:CreateLogGroup",
      "logs:PutRetentionPolicy",
      "logs:PutMetricFilter",
      "logs:DeleteMetricFilter",
      "logs:TagResource",
      "logs:UntagResource",
    ]
    resources = [local.staging_logs]
  }

  statement {
    sid = "OwnTopics"
    actions = [
      "sns:SetTopicAttributes",
      "sns:Subscribe",
      "sns:Unsubscribe",
      "sns:TagResource",
      "sns:UntagResource",
    ]
    resources = [local.staging_topics]
  }

  statement {
    sid       = "OwnAlarms"
    actions   = ["cloudwatch:DeleteAlarms", "cloudwatch:TagResource", "cloudwatch:UntagResource"]
    resources = ["arn:aws:cloudwatch:*:${local.account_id}:alarm:${local.staging}-*"]
  }

  # An alarm acts on whatever box its dimension names, so staging's may mail and
  # nothing else: not stop a box, and not reboot one, which leaves the one alarm
  # that does (ADR-078) to the maintainer.
  statement {
    sid       = "OwnAlarmsThatMail"
    actions   = ["cloudwatch:PutMetricAlarm"]
    resources = ["arn:aws:cloudwatch:*:${local.account_id}:alarm:${local.staging}-*"]

    condition {
      test     = "ForAllValues:StringLike"
      variable = "cloudwatch:AlarmActions"
      values   = [local.staging_topics]
    }
  }

  # Verb by verb and no snapshot: a restore, a copy or a replica reads from a
  # second database, which a right on this one must never become.
  statement {
    sid = "OwnDatabase"
    actions = [
      "rds:ModifyDBInstance",
      "rds:RebootDBInstance",
      "rds:CreateDBParameterGroup",
      "rds:ModifyDBParameterGroup",
      "rds:ResetDBParameterGroup",
      "rds:DeleteDBParameterGroup",
      "rds:ModifyDBSubnetGroup",
      "rds:AddTagsToResource",
      "rds:RemoveTagsFromResource",
    ]
    resources = [
      "arn:aws:rds:${var.region}:${local.account_id}:db:${local.staging}",
      "arn:aws:rds:${var.region}:${local.account_id}:pg:${local.staging}-*",
      "arn:aws:rds:${var.region}:${local.account_id}:subgrp:${local.staging}",
    ]
  }

  statement {
    sid = "OwnFirewall"
    actions = [
      "wafv2:UpdateWebACL",
      "wafv2:CreateIPSet",
      "wafv2:UpdateIPSet",
      "wafv2:DeleteIPSet",
      "wafv2:TagResource",
      "wafv2:UntagResource",
    ]
    resources = [for kind in ["webacl", "ipset"] : "arn:aws:wafv2:us-east-1:${local.account_id}:global/${kind}/${local.staging}-*"]
  }

  statement {
    sid = "OwnFunctions"
    actions = [
      "cloudfront:UpdateFunction",
      "cloudfront:PublishFunction",
      "cloudfront:DeleteFunction",
    ]
    resources = ["arn:aws:cloudfront::${local.account_id}:function/${local.staging}-*"]
  }

  # Held by the tag every resource of envs/staging carries. No
  # cloudfront:TagResource, which could put it on production's distribution.
  statement {
    sid       = "OwnDistributions"
    actions   = ["cloudfront:UpdateDistribution", "cloudfront:CreateInvalidation"]
    resources = ["arn:aws:cloudfront::${local.account_id}:distribution/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Environment"
      values   = ["staging"]
    }
  }

  # No ec2:RunInstances and no snapshot, volume or image: the box is rebuilt by
  # the maintainer. CreateTags needs the tag to be there already.
  statement {
    sid = "OwnNetworkAndBox"
    actions = [
      "ec2:ModifyVpcAttribute",
      "ec2:CreateSubnet",
      "ec2:DeleteSubnet",
      "ec2:ModifySubnetAttribute",
      "ec2:CreateRoute",
      "ec2:ReplaceRoute",
      "ec2:DeleteRoute",
      "ec2:AssociateRouteTable",
      "ec2:DisassociateRouteTable",
      "ec2:ReplaceRouteTableAssociation",
      "ec2:AuthorizeSecurityGroupIngress",
      "ec2:AuthorizeSecurityGroupEgress",
      "ec2:RevokeSecurityGroupIngress",
      "ec2:RevokeSecurityGroupEgress",
      "ec2:ModifySecurityGroupRules",
      "ec2:StartInstances",
      "ec2:StopInstances",
      "ec2:ModifyInstanceAttribute",
      "ec2:ModifyInstanceMetadataOptions",
      "ec2:ModifyInstanceCreditSpecification",
      "ec2:ModifyVolume",
      "ec2:CreateTags",
      "ec2:DeleteTags",
    ]
    resources = ["${local.staging_ec2}:*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Environment"
      values   = ["staging"]
    }
  }

  # The new half of a create, which has no tag yet. EC2 asks for its VPC or its
  # group as well, and only the statement above allows that, by the tag.
  statement {
    sid       = "NewSubnet"
    actions   = ["ec2:CreateSubnet"]
    resources = ["${local.staging_ec2}:subnet/*"]
  }

  statement {
    sid       = "NewGroupRule"
    actions   = ["ec2:AuthorizeSecurityGroupIngress", "ec2:AuthorizeSecurityGroupEgress"]
    resources = ["${local.staging_ec2}:security-group-rule/*"]
  }

  statement {
    sid       = "TagWhatIsBeingMade"
    actions   = ["ec2:CreateTags"]
    resources = ["${local.staging_ec2}:subnet/*", "${local.staging_ec2}:security-group-rule/*"]

    condition {
      test     = "StringEquals"
      variable = "ec2:CreateAction"
      values   = ["CreateSubnet", "AuthorizeSecurityGroupIngress", "AuthorizeSecurityGroupEgress"]
    }
  }

  # Held by a host's name.
  statement {
    sid       = "OwnRecords"
    actions   = ["route53:ChangeResourceRecordSets"]
    resources = [aws_route53_zone.main.arn, aws_route53_zone.kumpa.arn]

    condition {
      test     = "ForAllValues:StringLike"
      variable = "route53:ChangeResourceRecordSetsNormalizedRecordNames"
      values   = local.staging_hosts
    }
  }

  statement {
    sid       = "OwnCertificates"
    actions   = ["acm:RequestCertificate"]
    resources = ["*"]

    condition {
      test     = "ForAllValues:StringLike"
      variable = "acm:DomainNames"
      values   = local.staging_hosts
    }
  }

  # A new certificate has no tag yet, and production's has one.
  statement {
    sid       = "TagNewCertificate"
    actions   = ["acm:AddTagsToCertificate"]
    resources = ["arn:aws:acm:us-east-1:${local.account_id}:certificate/*"]

    condition {
      test     = "Null"
      variable = "aws:ResourceTag/Environment"
      values   = ["true"]
    }
  }

  statement {
    sid       = "OwnOldCertificates"
    actions   = ["acm:DeleteCertificate", "acm:AddTagsToCertificate", "acm:RemoveTagsFromCertificate"]
    resources = ["arn:aws:acm:us-east-1:${local.account_id}:certificate/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Environment"
      values   = ["staging"]
    }
  }

  statement {
    sid = "OwnPinned"
    actions = [
      "cloudfront:UpdateCachePolicy",
      "cloudfront:UpdateOriginRequestPolicy",
      "cloudfront:UpdateResponseHeadersPolicy",
      "route53:UpdateHealthCheck",
      "route53:ChangeTagsForResource",
    ]
    resources = local.staging_pinned
  }

  # These take no resource. A new policy or function touches nothing until a
  # distribution names it, and a saved query holds no data. CloudFront's key
  # groups and public keys take none either, and are left out: whoever may
  # change staging's may change production's, and a key there signs its photos.
  statement {
    sid = "HarmlessWithoutAResource"
    actions = [
      "cloudfront:CreateCachePolicy",
      "cloudfront:CreateFunction",
      "cloudfront:CreateOriginRequestPolicy",
      "cloudfront:CreateResponseHeadersPolicy",
      "logs:PutQueryDefinition",
    ]
    resources = ["*"]
  }

  # The box's role, while it stays under staging's boundary; no iam:PassRole,
  # so no run hands a role to a box, and no new role.
  statement {
    sid = "OwnBoxRolePolicies"
    actions = [
      "iam:PutRolePolicy",
      "iam:DeleteRolePolicy",
      "iam:AttachRolePolicy",
      "iam:DetachRolePolicy",
      "iam:PutRolePermissionsBoundary",
    ]
    resources = [local.staging_role]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [local.staging_boundary]
    }
  }

  statement {
    sid       = "OwnBoxRole"
    actions   = ["iam:UpdateRole", "iam:UpdateRoleDescription", "iam:TagRole", "iam:UntagRole"]
    resources = [local.staging_role]
  }
}

resource "aws_iam_role_policy" "ci_apply_staging_write" {
  name   = "staging-write"
  role   = aws_iam_role.ci_apply_staging.id
  policy = data.aws_iam_policy_document.ci_apply_staging_write.json
}

# ---------------------------------------------------------------------------
# The boundary of staging's box. The role above edits that box's policies, so
# what holds them to staging has to be here, where it may not reach: under the
# account's boundary (main.tf) a policy naming /kuutti/prod/* would pass.
#
# It lists what modules/compute and modules/media give the box, and the calls of
# AmazonSSMManagedInstanceCore. A right added there and not here does not turn a
# run red: it fails on the box, as a refused call. So it is added here first.
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "boundary_staging" {
  statement {
    sid       = "OwnParameters"
    actions   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"]
    resources = [local.staging_parameters, "${local.staging_parameters}/*"]
  }

  statement {
    sid       = "KmsThroughSsmAndS3"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey*"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "kms:ViaService"
      values   = ["ssm.${var.region}.amazonaws.com", "s3.${var.region}.amazonaws.com"]
    }
  }

  statement {
    sid       = "OwnPhotos"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:ListBucket"]
    resources = [local.staging_buckets[0], "${local.staging_buckets[0]}/*"]
  }

  statement {
    sid       = "OwnBackups"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.state.arn}/dokploy-backup/staging/*"]

    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-server-side-encryption"
      values   = ["aws:kms"]
    }
  }

  # Whom staging may mail is the role's own policy (ADR-043 §6): the testers'
  # list is a repository variable and changes with them.
  statement {
    sid       = "MailAsNoreply"
    actions   = ["ses:SendEmail"]
    resources = [for z in [aws_route53_zone.main, aws_route53_zone.kumpa] : "arn:aws:ses:${var.region}:${local.account_id}:identity/${z.name}"]

    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [for z in [aws_route53_zone.main, aws_route53_zone.kumpa] : "noreply@${z.name}"]
    }
  }

  statement {
    sid       = "OwnLogsAndSessions"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"]
    resources = [local.staging_logs, "arn:aws:logs:${var.region}:${local.account_id}:log-group:/${var.project}/ssm-sessions:*"]
  }

  statement {
    sid       = "OwnMetrics"
    actions   = ["cloudwatch:PutMetricData"]
    resources = ["*"]

    condition {
      test     = "StringLike"
      variable = "cloudwatch:namespace"
      values   = ["Kuutti/staging/*"]
    }
  }

  # What takes no resource: the photo checks, and the Session Manager agent.
  statement {
    sid = "DetectAndAgent"
    actions = [
      "logs:DescribeLogGroups",
      "rekognition:DetectModerationLabels",
      "rekognition:DetectFaces",
      "rekognition:DetectLabels",
      "ssm:DescribeAssociation",
      "ssm:GetDeployablePatchSnapshotForInstance",
      "ssm:GetDocument",
      "ssm:DescribeDocument",
      "ssm:GetManifest",
      "ssm:ListAssociations",
      "ssm:ListInstanceAssociations",
      "ssm:PutInventory",
      "ssm:PutComplianceItems",
      "ssm:PutConfigurePackageResult",
      "ssm:UpdateAssociationStatus",
      "ssm:UpdateInstanceAssociationStatus",
      "ssm:UpdateInstanceInformation",
      "ssmmessages:CreateControlChannel",
      "ssmmessages:CreateDataChannel",
      "ssmmessages:OpenControlChannel",
      "ssmmessages:OpenDataChannel",
      "ec2messages:AcknowledgeMessage",
      "ec2messages:DeleteMessage",
      "ec2messages:FailMessage",
      "ec2messages:GetEndpoint",
      "ec2messages:GetMessages",
      "ec2messages:SendReply",
    ]
    resources = ["*"]
  }
}

resource "aws_iam_policy" "boundary_staging" {
  name   = "${var.project}-boundary-staging"
  path   = local.iam_path
  policy = data.aws_iam_policy_document.boundary_staging.json
}
