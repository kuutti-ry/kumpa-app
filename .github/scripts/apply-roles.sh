#!/usr/bin/env bash
# Asks IAM what the apply roles and staging's box may do, against the table
# below (ADR-083): staging's apply role acts on staging alone, neither apply
# role can widen itself or the other, staging's box may do what the API needs,
# and its boundary, taken by itself, lets through nothing of production's. No
# apply role, nor a role production's makes, touches people's access. And
# the plan role's denies that plan-role-denies.sh cannot show by a call.
#
# IAM simulates the roles as they are now, so a policy changed in
# infra/bootstrap and not yet applied is judged once it is. Nothing is called
# but IAM's simulator and the boundary's own text, which the plan role may read
# and which run nothing. What it cannot judge, who may assume a role, is the gate job's
# (infra-oidc.yml).
#
# A row: role | allow or refuse | actions | one resource | context. A refused
# row carries the context an attempt would have, so that it is refused for what
# it is and not for a value left out, and names an ARN wherever the action takes
# one: a right held to an ARN is not seen from "*". A write added to staging's policy gets a
# row here, and so does the same write on production (apply-roles.test.sh holds
# both).
#
# Usage: apply-roles.sh, with AWS credentials in the environment.
# apply-roles.test.sh runs it against a stand-in aws.
set -euo pipefail

account=$(aws sts get-caller-identity --query Account --output text)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# A few dozen calls in a burst: let the CLI wait out a throttle.
export AWS_RETRY_MODE=adaptive AWS_MAX_ATTEMPTS=8

here=eu-central-1:$account
global=us-east-1:$account
state=arn:aws:s3:::kuutti-tfstate-$account
media=arn:aws:s3:::kuutti-media
panel=arn:aws:s3:::kuutti-admin
param=arn:aws:ssm:$here:parameter/kuutti
document=arn:aws:ssm:$here:document
logs=arn:aws:logs:$here:log-group:/kuutti
topic=arn:aws:sns:$here:kuutti
queue=arn:aws:sqs:$here:kuutti
config=arn:aws:ses:$here:configuration-set/kuutti
alarm=arn:aws:cloudwatch:$here:alarm:kuutti
db=arn:aws:rds:$here
ec2=arn:aws:ec2:$here
cf=arn:aws:cloudfront::$account
role=arn:aws:iam::$account:role/kuutti/kuutti
policy=arn:aws:iam::$account:policy/kuutti/kuutti
zone=arn:aws:route53:::hostedzone/Z009772612PD4XK4EUJKZ # kumpa.fi, every host's
old_zone=arn:aws:route53:::hostedzone/Z004088624ZDOS9GD322O # kuutti.app: the website and the Workspace
names=route53:ChangeResourceRecordSetsNormalizedRecordNames
staging=aws:ResourceTag/Environment=staging
prod=aws:ResourceTag/Environment=prod
bounded=iam:PermissionsBoundary=$policy-boundary

# shellcheck disable=SC2153 # the names above are the table's own
cat >"$work/table" <<TABLE
# Staging's apply role: what an apply and the panel's upload write.
ci-apply-staging|allow|s3:GetObject s3:PutObject s3:DeleteObject|$state/staging/terraform.tfstate.tflock|
ci-apply-staging|allow|s3:PutBucketPolicy s3:DeleteBucketPolicy s3:PutBucketVersioning s3:PutLifecycleConfiguration s3:PutEncryptionConfiguration s3:PutBucketOwnershipControls s3:PutBucketPublicAccessBlock s3:TagResource s3:UntagResource|$media-staging-$account|
ci-apply-staging|allow|s3:PutBucketPolicy|$panel-staging-$account|
ci-apply-staging|allow|s3:PutObject s3:DeleteObject s3:AbortMultipartUpload|$panel-staging-$account/index.html|
ci-apply-staging|allow|ssm:PutParameter ssm:DeleteParameter ssm:DeleteParameters ssm:AddTagsToResource ssm:RemoveTagsFromResource ssm:GetParameter|$param/staging/push|$staging
ci-apply-staging|allow|ssm:CreateDocument ssm:UpdateDocument ssm:UpdateDocumentDefaultVersion ssm:DeleteDocument|$document/kuutti-staging-headroom|
ci-apply-staging|allow|logs:CreateLogGroup logs:PutRetentionPolicy logs:TagResource logs:UntagResource|$logs/staging/api:*|
ci-apply-staging|allow|sns:Subscribe sns:SetTopicAttributes sns:TagResource sns:UntagResource|$topic-staging-alerts|
ci-apply-staging|allow|cloudwatch:DeleteAlarms cloudwatch:TagResource cloudwatch:UntagResource|$alarm-staging-api-5xx|
ci-apply-staging|allow|cloudwatch:PutMetricAlarm|$alarm-staging-api-5xx|cloudwatch:AlarmActions=$topic-staging-alerts,
ci-apply-staging|allow|rds:ModifyDBInstance rds:RebootDBInstance rds:AddTagsToResource rds:RemoveTagsFromResource|$db:db:kuutti-staging|
ci-apply-staging|allow|rds:ModifyDBSubnetGroup|$db:subgrp:kuutti-staging|
ci-apply-staging|allow|rds:CreateDBParameterGroup rds:ModifyDBParameterGroup rds:ResetDBParameterGroup rds:DeleteDBParameterGroup|$db:pg:kuutti-staging-postgres17-0|
ci-apply-staging|allow|wafv2:CreateIPSet wafv2:UpdateIPSet wafv2:DeleteIPSet wafv2:TagResource wafv2:UntagResource|arn:aws:wafv2:$global:global/ipset/kuutti-staging-edge-unlimited/0|
ci-apply-staging|allow|cloudfront:CreateInvalidation cloudfront:GetInvalidation|$cf:distribution/E0|$staging
ci-apply-staging|allow|cloudfront:UpdateResponseHeadersPolicy|$cf:response-headers-policy/fce3ce87-1518-41c4-8e4f-35fcf2c3852c|
ci-apply-staging|allow|cloudfront:UpdateCachePolicy|$cf:cache-policy/bd5ed15f-2820-4d56-b412-880cdd5a9173|
ci-apply-staging|allow|cloudfront:UpdateOriginRequestPolicy|$cf:origin-request-policy/2c0e0ca6-1333-4dac-a0dc-5fb81fdf5488|
ci-apply-staging|allow|route53:UpdateHealthCheck route53:ChangeTagsForResource|arn:aws:route53:::healthcheck/b07485ec-37f1-4dbe-9637-40709a71d054|
ci-apply-staging|allow|route53:ChangeResourceRecordSets|$zone|$names=api.staging.kumpa.fi,_0.admin.staging.kumpa.fi
ci-apply-staging|allow|ec2:AuthorizeSecurityGroupIngress ec2:AuthorizeSecurityGroupEgress ec2:RevokeSecurityGroupIngress ec2:RevokeSecurityGroupEgress ec2:ModifySecurityGroupRules|$ec2:security-group/sg-0|$staging
ci-apply-staging|allow|ec2:AuthorizeSecurityGroupIngress ec2:AuthorizeSecurityGroupEgress|$ec2:security-group-rule/sgr-0|
ci-apply-staging|allow|ec2:CreateSubnet ec2:ModifyVpcAttribute|$ec2:vpc/vpc-0|$staging
ci-apply-staging|allow|ec2:ModifySubnetAttribute ec2:DeleteSubnet|$ec2:subnet/subnet-0|$staging
ci-apply-staging|allow|ec2:CreateSubnet|$ec2:subnet/*|
ci-apply-staging|allow|ec2:CreateTags|$ec2:subnet/*|ec2:CreateAction=CreateSubnet
ci-apply-staging|allow|ec2:AssociateRouteTable ec2:DisassociateRouteTable ec2:ReplaceRouteTableAssociation ec2:CreateRoute ec2:ReplaceRoute ec2:DeleteRoute|$ec2:route-table/rtb-0|$staging
ci-apply-staging|allow|ec2:StopInstances ec2:StartInstances ec2:ModifyInstanceAttribute ec2:ModifyInstanceMetadataOptions ec2:ModifyInstanceCreditSpecification ec2:CreateTags ec2:DeleteTags|$ec2:instance/i-0|$staging
ci-apply-staging|allow|ec2:ModifyVolume|$ec2:volume/vol-0|$staging
ci-apply-staging|allow|iam:PutRolePolicy iam:DeleteRolePolicy iam:AttachRolePolicy iam:DetachRolePolicy iam:PutRolePermissionsBoundary|$role-api-staging|$bounded-staging
ci-apply-staging|allow|iam:UpdateRole iam:UpdateRoleDescription iam:TagRole iam:UntagRole|$role-api-staging|
ci-apply-staging|allow|ec2:DescribeInstances rds:DescribeDBInstances cloudfront:GetDistributionConfig|*|

# The same writes on production, and on what is the account's.
ci-apply-staging|refuse|s3:GetObject s3:PutObject s3:DeleteObject|$state/prod/terraform.tfstate|
ci-apply-staging|refuse|s3:GetObject s3:PutObject|$state/bootstrap/terraform.tfstate|
ci-apply-staging|refuse|s3:GetObject s3:PutObject|$state/dokploy-backup/staging/0|
ci-apply-staging|refuse|s3:PutBucketPolicy s3:PutBucketVersioning s3:DeleteBucket|$state|
ci-apply-staging|refuse|s3:PutBucketPolicy s3:DeleteBucketPolicy s3:PutBucketPublicAccessBlock s3:TagResource s3:UntagResource|$media-prod-$account|
ci-apply-staging|refuse|s3:GetObject s3:PutObject s3:DeleteObject|$media-prod-$account/media/0|
ci-apply-staging|refuse|s3:PutObject s3:DeleteObject s3:AbortMultipartUpload|$panel-prod-$account/index.html|
ci-apply-staging|refuse|ssm:PutParameter ssm:DeleteParameter ssm:DeleteParameters ssm:AddTagsToResource ssm:RemoveTagsFromResource|$param/prod/push|$prod
ci-apply-staging|refuse|ssm:CreateDocument ssm:UpdateDocument ssm:UpdateDocumentDefaultVersion ssm:DeleteDocument|$document/kuutti-prod-headroom|
ci-apply-staging|refuse|ssm:UpdateDocument ssm:UpdateDocumentDefaultVersion ssm:DeleteDocument|$document/SSM-SessionManagerRunShell|
ci-apply-staging|refuse|logs:CreateLogGroup logs:PutRetentionPolicy logs:TagResource logs:UntagResource logs:DeleteLogGroup logs:PutSubscriptionFilter|$logs/prod/api:*|
ci-apply-staging|refuse|logs:PutRetentionPolicy logs:DeleteLogGroup logs:DeleteLogStream|$logs/ssm-sessions:*|
ci-apply-staging|refuse|sns:Subscribe sns:Unsubscribe sns:SetTopicAttributes sns:TagResource sns:UntagResource|$topic-prod-alerts|
ci-apply-staging|refuse|cloudwatch:DeleteAlarms cloudwatch:DisableAlarmActions cloudwatch:TagResource cloudwatch:UntagResource|$alarm-prod-api-5xx|
ci-apply-staging|refuse|cloudwatch:PutMetricAlarm|$alarm-prod-api-5xx|cloudwatch:AlarmActions=$topic-staging-alerts,
ci-apply-staging|refuse|rds:ModifyDBInstance rds:RebootDBInstance rds:AddTagsToResource rds:RemoveTagsFromResource rds:DeleteDBInstance|$db:db:kuutti-prod|
ci-apply-staging|refuse|rds:ModifyDBSubnetGroup|$db:subgrp:kuutti-prod|
ci-apply-staging|refuse|rds:CreateDBParameterGroup rds:ModifyDBParameterGroup rds:ResetDBParameterGroup rds:DeleteDBParameterGroup|$db:pg:kuutti-prod-postgres17-0|
ci-apply-staging|refuse|wafv2:UpdateWebACL|arn:aws:wafv2:$global:global/webacl/kuutti-prod-edge/0|
ci-apply-staging|refuse|wafv2:CreateIPSet wafv2:UpdateIPSet wafv2:DeleteIPSet wafv2:TagResource wafv2:UntagResource|arn:aws:wafv2:$global:global/ipset/kuutti-prod-edge-unlimited/0|
ci-apply-staging|refuse|cloudfront:CreateInvalidation cloudfront:UpdateDistribution cloudfront:DeleteDistribution|$cf:distribution/E0|$prod
ci-apply-staging|refuse|cloudfront:UpdateResponseHeadersPolicy|$cf:response-headers-policy/1e13b075-9667-4b72-a29b-bbafcca1ce3c|
ci-apply-staging|refuse|cloudfront:UpdateCachePolicy|$cf:cache-policy/0|
ci-apply-staging|refuse|cloudfront:UpdateOriginRequestPolicy|$cf:origin-request-policy/0|
ci-apply-staging|refuse|route53:UpdateHealthCheck route53:ChangeTagsForResource|arn:aws:route53:::healthcheck/b071668c-99e7-4c73-9e7c-8d18c0eaead4|
ci-apply-staging|refuse|route53:ChangeResourceRecordSets|$zone|$names=api.kumpa.fi,
ci-apply-staging|refuse|route53:ChangeResourceRecordSets|$zone|$names=api.staging.kumpa.fi,api.kumpa.fi
ci-apply-staging|refuse|route53:ChangeResourceRecordSets|$zone|$names=kumpa.fi,_acme-challenge.api.kumpa.fi
ci-apply-staging|refuse|route53:ChangeResourceRecordSets|$old_zone|$names=api.staging.kuutti.app,
ci-apply-staging|refuse|route53:ChangeResourceRecordSets|$old_zone|$names=kuutti.app,_dmarc.kuutti.app
ci-apply-staging|refuse|route53:DeleteHostedZone route53:ChangeTagsForResource|$zone|
ci-apply-staging|refuse|route53:DeleteHostedZone route53:ChangeTagsForResource|$old_zone|
ci-apply-staging|refuse|acm:DeleteCertificate acm:AddTagsToCertificate acm:ExportCertificate|arn:aws:acm:$global:certificate/0|$prod
ci-apply-staging|refuse|ec2:AuthorizeSecurityGroupIngress ec2:AuthorizeSecurityGroupEgress ec2:RevokeSecurityGroupIngress ec2:RevokeSecurityGroupEgress ec2:ModifySecurityGroupRules ec2:DeleteSecurityGroup|$ec2:security-group/sg-0|$prod
ci-apply-staging|refuse|ec2:CreateSubnet ec2:ModifyVpcAttribute|$ec2:vpc/vpc-0|$prod
ci-apply-staging|refuse|ec2:ModifySubnetAttribute ec2:DeleteSubnet|$ec2:subnet/subnet-0|$prod
ci-apply-staging|refuse|ec2:AssociateRouteTable ec2:DisassociateRouteTable ec2:ReplaceRouteTableAssociation ec2:CreateRoute ec2:ReplaceRoute ec2:DeleteRoute|$ec2:route-table/rtb-0|$prod
ci-apply-staging|refuse|ec2:StopInstances ec2:StartInstances ec2:RebootInstances ec2:TerminateInstances ec2:ModifyInstanceAttribute ec2:ModifyInstanceMetadataOptions ec2:ModifyInstanceCreditSpecification ec2:DeleteTags|$ec2:instance/i-0|$prod
ci-apply-staging|refuse|ec2:ModifyVolume|$ec2:volume/vol-0|$prod

# On staging too, what names a second resource IAM does not ask about:
# production's key value store, function or metrics.
ci-apply-staging|refuse|cloudfront:UpdateDistribution|$cf:distribution/E0|$staging
ci-apply-staging|refuse|cloudfront:UpdateFunction cloudfront:PublishFunction|$cf:function/kuutti-staging-origin-proof|
ci-apply-staging|refuse|logs:PutMetricFilter|$logs/staging/api:*|
ci-apply-staging|refuse|wafv2:UpdateWebACL|arn:aws:wafv2:$global:global/webacl/kuutti-staging-edge/0|
ci-apply-staging|refuse|cloudfront:CreateFunction logs:PutQueryDefinition acm:RequestCertificate|*|

# The ways round a name or a tag.
ci-apply-staging|refuse|ec2:CreateTags|$ec2:instance/i-0|$prod aws:RequestTag/Environment=staging
ci-apply-staging|refuse|ec2:CreateTags|$ec2:subnet/subnet-0|$prod aws:RequestTag/Environment=staging
ci-apply-staging|refuse|ec2:CreateTags|$ec2:security-group-rule/sgr-0|$prod aws:RequestTag/Environment=staging
ci-apply-staging|refuse|ec2:CreateTags ec2:AuthorizeSecurityGroupIngress|$ec2:security-group/sg-0|aws:RequestTag/Environment=staging
ci-apply-staging|refuse|ec2:CreateTags|$ec2:instance/i-0|ec2:CreateAction=CreateSubnet
ci-apply-staging|refuse|cloudfront:TagResource cloudfront:AssociateAlias|$cf:distribution/E0|aws:RequestTag/Environment=staging
ci-apply-staging|refuse|cloudwatch:PutMetricAlarm|$alarm-staging-x|cloudwatch:AlarmActions=arn:aws:automate:eu-central-1:ec2:stop,
ci-apply-staging|refuse|cloudwatch:PutMetricAlarm|$alarm-staging-x|cloudwatch:AlarmActions=$topic-staging-alerts,arn:aws:automate:eu-central-1:ec2:reboot
ci-apply-staging|refuse|rds:CreateDBSnapshot rds:RestoreDBInstanceToPointInTime rds:CreateDBInstanceReadReplica rds:DeleteDBInstance|$db:db:kuutti-staging|
ci-apply-staging|refuse|ec2:CreateSnapshot ec2:CreateVolume|$ec2:volume/vol-0|$staging aws:RequestTag/Environment=staging
ci-apply-staging|refuse|ec2:CreateImage ec2:RunInstances|$ec2:instance/i-0|$staging aws:RequestTag/Environment=staging
ci-apply-staging|refuse|cloudfront:CreateDistribution|$cf:distribution/E0|$staging aws:RequestTag/Environment=staging
ci-apply-staging|refuse|cloudfront:UpdateKeyGroup cloudfront:CreateKeyGroup cloudfront:CreatePublicKey cloudfront:UpdatePublicKey|*|
ci-apply-staging|refuse|ssm:SendCommand ssm:StartSession|$ec2:instance/i-0|$staging
ci-apply-staging|refuse|kms:Decrypt|arn:aws:kms:$here:key/0|kms:ViaService=ssm.eu-central-1.amazonaws.com
ci-apply-staging|refuse|kms:Decrypt secretsmanager:GetSecretValue logs:GetLogEvents logs:StartLiveTail logs:StartQuery ses:ListSuppressedDestinations amplify:GetApp pi:GetDimensionKeyDetails|*|
ci-apply-staging|refuse|dynamodb:Scan dynamodb:PutItem|arn:aws:dynamodb:$here:table/kuutti-prod-launch-waitlist|
ci-apply-staging|refuse|lambda:UpdateFunctionCode lambda:InvokeFunction|arn:aws:lambda:$here:function:kuutti-prod-launch-waitlist|
ci-apply-staging|refuse|iam:PutRolePolicy iam:AttachRolePolicy iam:PutRolePermissionsBoundary|$role-api-staging|$bounded
ci-apply-staging|refuse|iam:DeleteRolePermissionsBoundary iam:UpdateAssumeRolePolicy iam:PassRole iam:DeleteRole|$role-api-staging|$bounded-staging iam:PassedToService=ec2.amazonaws.com
ci-apply-staging|refuse|iam:PutRolePolicy iam:DeleteRolePolicy iam:AttachRolePolicy iam:DetachRolePolicy iam:PutRolePermissionsBoundary iam:UpdateRole iam:UpdateRoleDescription iam:TagRole iam:UntagRole iam:CreateRole iam:PassRole|$role-api-prod|$bounded-staging iam:PassedToService=ec2.amazonaws.com
ci-apply-staging|refuse|iam:PutRolePolicy iam:AttachRolePolicy iam:UpdateAssumeRolePolicy sts:AssumeRole|$role-ci-apply|$bounded-staging
ci-apply-staging|refuse|iam:PutRolePolicy iam:AttachRolePolicy iam:UpdateAssumeRolePolicy|$role-ci-apply-staging|$bounded-staging
ci-apply-staging|refuse|iam:CreatePolicyVersion iam:SetDefaultPolicyVersion iam:DeletePolicy|$policy-boundary-staging|
ci-apply-staging|refuse|ses:SendEmail|arn:aws:ses:$here:identity/kumpa.fi|ses:FromAddress=noreply@kumpa.fi
ci-apply-staging|refuse|sqs:ReceiveMessage sqs:SendMessage sqs:SetQueueAttributes|$queue-prod-mail|
ci-apply-staging|refuse|events:PutRule events:PutTargets|arn:aws:events:$here:rule/kuutti-staging-mail|
ci-apply-staging|refuse|iam:CreateUser iam:CreateAccessKey|arn:aws:iam::$account:user/x|
ci-apply-staging|refuse|iam:CreateRole|$role-x|$bounded-staging
ci-apply-staging|refuse|organizations:LeaveOrganization|*|

# Production's apply role, which is wide, still cannot touch CI's own.
ci-apply|refuse|iam:PutRolePolicy iam:AttachRolePolicy iam:DeleteRole iam:UpdateAssumeRolePolicy iam:PutRolePermissionsBoundary|$role-ci-apply-staging|$bounded
ci-apply|refuse|iam:PutRolePolicy iam:DeleteRole iam:UpdateAssumeRolePolicy|$role-ci-export|$bounded
ci-apply|refuse|iam:CreatePolicyVersion iam:SetDefaultPolicyVersion iam:DeletePolicy|$policy-boundary-staging|
ci-apply|refuse|iam:CreatePolicyVersion iam:SetDefaultPolicyVersion iam:DeletePolicy|$policy-boundary|
ci-apply|refuse|sso:CreateAccountAssignment sso:PutInlinePolicyToPermissionSet identitystore:CreateUser identitystore:CreateGroupMembership account-access:CreateEntitlement|*|
ci-apply|allow|iam:PutRolePolicy|$role-api-prod|$bounded

# Nor may a role it makes: the boundary it has to give one, under a policy that
# allows everything, lets through neither people's access nor IAM.
boundary|refuse|sso:CreateAccountAssignment sso:PutInlinePolicyToPermissionSet identitystore:CreateUser identitystore:CreateGroupMembership account-access:CreateEntitlement|*|
boundary|refuse|iam:PutRolePolicy iam:AttachRolePolicy|$role-ci-apply|
boundary|allow|ssm:GetParameter|$param/prod/session-ttl|
boundary|allow|transcribe:StartStreamTranscription|*|

# Where a probe would be ambiguous or borrow an actual message.
ci-plan|refuse|pi:GetDimensionKeyDetails pi:GetResourceMetrics pi:GetResourceMetadata pi:DescribeDimensionKeys|*|
ci-plan|refuse|sqs:ReceiveMessage|$queue-prod-mail|

# Staging's box: what the API and the box's scripts call, within the boundary.
api-staging|allow|ssm:GetParameter ssm:GetParameters ssm:GetParametersByPath|$param/staging/session-ttl|
api-staging|allow|kms:Decrypt|arn:aws:kms:$here:key/0|kms:ViaService=ssm.eu-central-1.amazonaws.com
api-staging|allow|kms:GenerateDataKey|arn:aws:kms:$here:key/0|kms:ViaService=s3.eu-central-1.amazonaws.com
api-staging|allow|s3:GetObject s3:PutObject s3:DeleteObject|$media-staging-$account/media/0|
api-staging|allow|s3:ListBucket|$media-staging-$account|s3:prefix=media/
api-staging|allow|s3:PutObject|$state/dokploy-backup/staging/0|s3:x-amz-server-side-encryption=aws:kms
api-staging|allow|ses:SendEmail|arn:aws:ses:$here:identity/kumpa.fi|ses:FromAddress=noreply@kumpa.fi ses:Recipients=nobody@kuutti.app,
api-staging|allow|ses:SendEmail|$config-staging-mail|ses:FromAddress=noreply@kumpa.fi ses:Recipients=nobody@kuutti.app,
api-staging|refuse|ses:SendEmail|$config-staging-mail|ses:FromAddress=noreply@kumpa.fi ses:Recipients=nobody@example.invalid,
api-staging|allow|sqs:ReceiveMessage sqs:DeleteMessage|$queue-staging-mail|
api-staging|allow|logs:CreateLogStream logs:PutLogEvents|$logs/staging/api:log-stream:0|
api-staging|allow|logs:CreateLogStream logs:PutLogEvents|$logs/ssm-sessions:log-stream:0|
api-staging|allow|cloudwatch:PutMetricData|*|cloudwatch:namespace=Kuutti/staging/box
api-staging|allow|rekognition:DetectModerationLabels rekognition:DetectFaces rekognition:DetectLabels transcribe:StartStreamTranscription logs:DescribeLogGroups ssm:UpdateInstanceInformation ssmmessages:CreateControlChannel ssmmessages:CreateDataChannel ssmmessages:OpenControlChannel ssmmessages:OpenDataChannel ec2messages:GetMessages ec2messages:AcknowledgeMessage ec2messages:SendReply|*|

# The boundary by itself, under a policy that allows everything: staging's apply
# role writes the box's policies, so only this holds the box.
boundary-staging|refuse|ssm:GetParameter ssm:GetParameters ssm:GetParametersByPath ssm:PutParameter|$param/prod/hetu-hmac-key|
boundary-staging|refuse|ssm:SendCommand ssm:StartSession|$ec2:instance/i-0|$prod
boundary-staging|refuse|s3:GetObject s3:PutObject s3:DeleteObject|$media-prod-$account/media/0|
boundary-staging|refuse|s3:PutObject|$panel-prod-$account/index.html|
boundary-staging|refuse|s3:GetObject s3:PutObject|$state/prod/terraform.tfstate|s3:x-amz-server-side-encryption=aws:kms
boundary-staging|refuse|s3:GetObject s3:PutObject|$state/staging/terraform.tfstate|s3:x-amz-server-side-encryption=aws:kms
boundary-staging|refuse|s3:GetObject s3:PutObject|$state/dokploy-backup/prod/0|s3:x-amz-server-side-encryption=aws:kms
boundary-staging|refuse|logs:PutLogEvents logs:CreateLogStream|$logs/prod/api:log-stream:0|
boundary-staging|refuse|logs:GetLogEvents logs:FilterLogEvents logs:PutMetricFilter|$logs/prod/api:*|
boundary-staging|refuse|cloudwatch:PutMetricData|*|cloudwatch:namespace=Kuutti/prod/box
boundary-staging|refuse|ses:SendEmail|arn:aws:ses:$here:identity/kumpa.fi|ses:FromAddress=hello@kumpa.fi
boundary-staging|refuse|ses:SendEmail|arn:aws:ses:$here:identity/kuutti.app|ses:FromAddress=noreply@kuutti.app
boundary-staging|refuse|ses:SendEmail|$config-prod-mail|ses:FromAddress=noreply@kumpa.fi ses:Recipients=nobody@kuutti.app,
boundary-staging|refuse|sqs:ReceiveMessage sqs:DeleteMessage sqs:SendMessage|$queue-prod-mail|
boundary-staging|refuse|sqs:SendMessage sqs:SetQueueAttributes|$queue-staging-mail|
boundary-staging|refuse|kms:Decrypt|arn:aws:kms:$here:key/0|kms:ViaService=secretsmanager.eu-central-1.amazonaws.com
boundary-staging|refuse|iam:PutRolePolicy iam:PassRole sts:AssumeRole|$role-api-prod|iam:PassedToService=ec2.amazonaws.com
boundary-staging|refuse|secretsmanager:GetSecretValue|arn:aws:secretsmanager:$here:secret:rds!db-0|
boundary-staging|refuse|rds:ModifyDBInstance rds:CreateDBSnapshot|$db:db:kuutti-prod|
boundary-staging|refuse|ec2:AssociateAddress ec2:ReleaseAddress|$ec2:elastic-ip/eipalloc-0|$prod
boundary-staging|refuse|ec2:AssociateAddress|$ec2:network-interface/eni-0|aws:ResourceTag/KuuttiGroup=kuutti-prod-failover
boundary-staging|refuse|ec2:AssociateAddress|$ec2:network-interface/eni-0|$staging
boundary-staging|refuse|ec2:RunInstances ec2:StopInstances|$ec2:instance/i-0|$prod
boundary-staging|refuse|cloudfront:UpdateDistribution|$cf:distribution/E0|$prod
boundary-staging|refuse|cloudfront-keyvaluestore:GetKey|$cf:key-value-store/0|
boundary-staging|refuse|dynamodb:Scan dynamodb:GetItem|arn:aws:dynamodb:$here:table/kuutti-prod-launch-waitlist|
boundary-staging|refuse|lambda:InvokeFunction|arn:aws:lambda:$here:function:kuutti-prod-launch-waitlist|
boundary-staging|refuse|route53:ChangeResourceRecordSets|$zone|$names=api.kumpa.fi,
boundary-staging|refuse|transcribe:StartStreamTranscriptionWebSocket transcribe:StartMedicalStreamTranscription transcribe:StartCallAnalyticsStreamTranscription transcribe:StartTranscriptionJob transcribe:ListTranscriptionJobs|*|
boundary-staging|refuse|transcribe:GetTranscriptionJob transcribe:DeleteTranscriptionJob|arn:aws:transcribe:$here:transcription-job/0|
boundary-staging|refuse|iam:CreateUser iam:CreateAccessKey|arn:aws:iam::$account:user/x|
TABLE

# "key=a,b" is a list, "key=a," a list of one, "key=a" a string.
context() {
  local entry key value type=string
  for entry in $1; do
    key=${entry%%=*} value=${entry#*=} type=string
    case "$value" in *,*) type=stringList value=${value%,} ;; esac
    printf 'ContextKeyName=%s,ContextKeyValues=%s,ContextKeyType=%s\n' "$key" "$value" "$type"
  done
}

simulate() {
  local who=$1 actions=$2 resource=$3 entries=()
  while IFS= read -r line; do entries+=("$line"); done < <(context "$4")
  local principal=(simulate-principal-policy --policy-source-arn "$role-$who")
  case "$who" in boundary*)
    principal=(simulate-custom-policy --policy-input-list "$anything"
      --permissions-boundary-policy-input-list "file://$work/$who.json") ;;
  esac
  # shellcheck disable=SC2086 # the actions are words
  aws iam "${principal[@]}" \
    --action-names $actions --resource-arns "$resource" \
    ${entries[@]+--context-entries "${entries[@]}"} \
    --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
}

# The boundaries as they are attached now. A policy that is not there leaves an empty
# file, which no simulation takes, so its rows fail. A list of one, because the
# CLI takes a file's bare object for a list of its keys.
anything='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"*","Resource":"*"}]}'
for who in boundary boundary-staging; do
  version=$(aws iam get-policy --policy-arn "$policy-$who" --query Policy.DefaultVersionId --output text) || version=
  aws iam get-policy-version --policy-arn "$policy-$who" --version-id "${version:-v0}" \
    --query PolicyVersion.Document --output json | jq -c '[tojson]' >"$work/$who.json" || true
done

# Asks IAM about one row and keeps the answer, or the reason there is none.
ask() {
  local who actions resource given
  IFS='|' read -r who _ actions resource given <"$work/$1.row"
  rm -f "$work/$1.bad"
  simulate "$who" "$actions" "$resource" "$given" >"$work/$1.out" 2>"$work/$1.err" || echo failed >"$work/$1.bad"
}

rows=0
while IFS='|' read -r who want actions resource given; do
  case "$who" in '' | '#'*) continue ;; esac
  rows=$((rows + 1))
  printf '%s|%s|%s|%s|%s\n' "$who" "$want" "$actions" "$resource" "$given" >"$work/$rows.row"
  ask "$rows" &
  # Eight at a time: a burst of the whole table is throttled.
  [ $((rows % 8)) -ne 0 ] || wait
done <"$work/table"
wait

# The simulator's limit is the account's, so another run or a person asking at
# the same time can throttle a row past the CLI's own retries. That says nothing
# of the role: ask again, alone. Any other failure stands.
for n in $(seq 1 "$rows"); do
  if [ -e "$work/$n.bad" ] && grep -q '(Throttling)' "$work/$n.err"; then ask "$n"; fi
done

failures=0 judged=0
for n in $(seq 1 "$rows"); do
  IFS='|' read -r who want actions resource given <"$work/$n.row"
  if [ -e "$work/$n.bad" ]; then
    echo "::error::kuutti-$who could not be simulated on $actions: $(tail -n 1 "$work/$n.err")"
    failures=$((failures + 1))
    continue
  fi
  for action in $actions; do
    decision=$(awk -v a="$action" '$1 == a { print $2; exit }' "$work/$n.out")
    judged=$((judged + 1))
    case "$want:$decision" in
      allow:allowed | refuse:implicitDeny | refuse:explicitDeny) continue ;;
    esac
    echo "::error::kuutti-$who: $action on $resource ${given:+with $given }is ${decision:-not answered}, and the table says $want"
    failures=$((failures + 1))
  done
done

if [ "$failures" -gt 0 ]; then
  echo "$failures of the table's rows or actions are not as it says (is the bootstrap applied?)"
  exit 1
fi
echo "$judged actions in $rows rows, each as the table says"
