#!/usr/bin/env bash
# Asks IAM what the apply roles and staging's box may do, against the table
# below (ADR-083): staging's apply role acts on staging alone, neither apply
# role can widen itself or the other, and the box's boundary lets through what
# the API needs and nothing of production's.
#
# IAM simulates the roles as they are now, so a policy changed in
# infra/bootstrap and not yet applied is judged once it is. Nothing is called
# but iam:SimulatePrincipalPolicy, which the plan role may do and which runs
# nothing. What it cannot judge, who may assume a role, is the gate job's
# (infra-oidc.yml).
#
# A row: role | allow or refuse | actions | one resource | context. A refused
# row carries the context an attempt would have, so that it is refused for what
# it is and not for a value left out. A write added to staging's policy gets a
# row here (apply-roles.test.sh holds it), and so does the same write on
# production.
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
alarm=arn:aws:cloudwatch:$here:alarm:kuutti
db=arn:aws:rds:$here
ec2=arn:aws:ec2:$here
cf=arn:aws:cloudfront::$account
role=arn:aws:iam::$account:role/kuutti/kuutti
policy=arn:aws:iam::$account:policy/kuutti/kuutti
zone=arn:aws:route53:::hostedzone/Z004088624ZDOS9GD322O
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
ci-apply-staging|allow|logs:CreateLogGroup logs:PutMetricFilter logs:DeleteMetricFilter logs:PutRetentionPolicy logs:TagResource logs:UntagResource|$logs/staging/api:*|
ci-apply-staging|allow|sns:Subscribe sns:SetTopicAttributes sns:TagResource sns:UntagResource|$topic-staging-alerts|
ci-apply-staging|allow|cloudwatch:DeleteAlarms cloudwatch:TagResource cloudwatch:UntagResource|$alarm-staging-api-5xx|
ci-apply-staging|allow|cloudwatch:PutMetricAlarm|$alarm-staging-api-5xx|cloudwatch:AlarmActions=$topic-staging-alerts,
ci-apply-staging|allow|rds:ModifyDBInstance rds:RebootDBInstance rds:AddTagsToResource rds:RemoveTagsFromResource|$db:db:kuutti-staging|
ci-apply-staging|allow|rds:ModifyDBSubnetGroup|$db:subgrp:kuutti-staging|
ci-apply-staging|allow|rds:CreateDBParameterGroup rds:ModifyDBParameterGroup rds:ResetDBParameterGroup rds:DeleteDBParameterGroup|$db:pg:kuutti-staging-postgres17-0|
ci-apply-staging|allow|wafv2:UpdateWebACL|arn:aws:wafv2:$global:global/webacl/kuutti-staging-edge/0|
ci-apply-staging|allow|wafv2:CreateIPSet wafv2:UpdateIPSet wafv2:DeleteIPSet wafv2:TagResource wafv2:UntagResource|arn:aws:wafv2:$global:global/ipset/kuutti-staging-edge-unlimited/0|
ci-apply-staging|allow|cloudfront:UpdateFunction cloudfront:PublishFunction cloudfront:DeleteFunction|$cf:function/kuutti-staging-origin-proof|
ci-apply-staging|allow|cloudfront:UpdateDistribution cloudfront:CreateInvalidation cloudfront:GetInvalidation|$cf:distribution/E0|$staging
ci-apply-staging|allow|cloudfront:UpdateResponseHeadersPolicy|$cf:response-headers-policy/fce3ce87-1518-41c4-8e4f-35fcf2c3852c|
ci-apply-staging|allow|cloudfront:UpdateCachePolicy|$cf:cache-policy/bd5ed15f-2820-4d56-b412-880cdd5a9173|
ci-apply-staging|allow|cloudfront:UpdateOriginRequestPolicy|$cf:origin-request-policy/2c0e0ca6-1333-4dac-a0dc-5fb81fdf5488|
ci-apply-staging|allow|route53:UpdateHealthCheck route53:ChangeTagsForResource|arn:aws:route53:::healthcheck/b07485ec-37f1-4dbe-9637-40709a71d054|
ci-apply-staging|allow|route53:ChangeResourceRecordSets|$zone|$names=api.staging.kuutti.app,_0.admin.staging.kuutti.app
ci-apply-staging|allow|acm:RequestCertificate|*|acm:DomainNames=api.staging.kuutti.app,api.staging.kumpa.fi
ci-apply-staging|allow|acm:DeleteCertificate acm:AddTagsToCertificate acm:RemoveTagsFromCertificate|arn:aws:acm:$global:certificate/0|$staging
ci-apply-staging|allow|acm:AddTagsToCertificate|arn:aws:acm:$global:certificate/0|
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
ci-apply-staging|allow|logs:PutQueryDefinition cloudfront:CreateCachePolicy cloudfront:CreateOriginRequestPolicy cloudfront:CreateResponseHeadersPolicy cloudfront:CreateFunction ec2:DescribeInstances rds:DescribeDBInstances cloudfront:GetDistributionConfig|*|

# The same writes on production, and on what is the account's.
ci-apply-staging|refuse|s3:GetObject s3:PutObject s3:DeleteObject|$state/prod/terraform.tfstate|
ci-apply-staging|refuse|s3:GetObject s3:PutObject|$state/bootstrap/terraform.tfstate|
ci-apply-staging|refuse|s3:GetObject s3:PutObject|$state/dokploy-backup/staging/0|
ci-apply-staging|refuse|s3:PutBucketPolicy s3:PutBucketVersioning s3:DeleteBucket|$state|
ci-apply-staging|refuse|s3:PutBucketPolicy s3:PutBucketPublicAccessBlock|$media-prod-$account|
ci-apply-staging|refuse|s3:GetObject s3:PutObject s3:DeleteObject|$media-prod-$account/media/0|
ci-apply-staging|refuse|s3:PutObject s3:DeleteObject|$panel-prod-$account/index.html|
ci-apply-staging|refuse|ssm:PutParameter ssm:DeleteParameter ssm:AddTagsToResource|$param/prod/push|$prod
ci-apply-staging|refuse|ssm:UpdateDocument ssm:DeleteDocument|$document/kuutti-prod-headroom|
ci-apply-staging|refuse|ssm:UpdateDocument ssm:UpdateDocumentDefaultVersion ssm:DeleteDocument|$document/SSM-SessionManagerRunShell|
ci-apply-staging|refuse|logs:PutRetentionPolicy logs:DeleteLogGroup logs:PutSubscriptionFilter|$logs/prod/api:*|
ci-apply-staging|refuse|logs:PutRetentionPolicy logs:DeleteLogGroup logs:DeleteLogStream|$logs/ssm-sessions:*|
ci-apply-staging|refuse|sns:Subscribe sns:Unsubscribe sns:SetTopicAttributes|$topic-prod-alerts|
ci-apply-staging|refuse|cloudwatch:DeleteAlarms cloudwatch:DisableAlarmActions|$alarm-prod-api-5xx|
ci-apply-staging|refuse|cloudwatch:PutMetricAlarm|$alarm-prod-api-5xx|cloudwatch:AlarmActions=$topic-staging-alerts,
ci-apply-staging|refuse|rds:ModifyDBInstance rds:RebootDBInstance rds:DeleteDBInstance|$db:db:kuutti-prod|
ci-apply-staging|refuse|wafv2:UpdateWebACL|arn:aws:wafv2:$global:global/webacl/kuutti-prod-edge/0|
ci-apply-staging|refuse|cloudfront:UpdateFunction cloudfront:PublishFunction|$cf:function/kuutti-prod-origin-proof|
ci-apply-staging|refuse|cloudfront:UpdateDistribution cloudfront:DeleteDistribution cloudfront:CreateInvalidation|$cf:distribution/E0|$prod
ci-apply-staging|refuse|cloudfront:UpdateResponseHeadersPolicy|$cf:response-headers-policy/1e13b075-9667-4b72-a29b-bbafcca1ce3c|
ci-apply-staging|refuse|route53:UpdateHealthCheck|arn:aws:route53:::healthcheck/b071668c-99e7-4c73-9e7c-8d18c0eaead4|
ci-apply-staging|refuse|route53:ChangeResourceRecordSets|$zone|$names=api.kuutti.app,
ci-apply-staging|refuse|route53:ChangeResourceRecordSets|$zone|$names=api.staging.kuutti.app,api.kumpa.fi
ci-apply-staging|refuse|route53:ChangeResourceRecordSets|$zone|$names=kuutti.app,_acme-challenge.api.kuutti.app
ci-apply-staging|refuse|route53:DeleteHostedZone route53:ChangeTagsForResource|$zone|
ci-apply-staging|refuse|acm:RequestCertificate|*|acm:DomainNames=api.staging.kuutti.app,api.kumpa.fi
ci-apply-staging|refuse|acm:DeleteCertificate acm:AddTagsToCertificate acm:ExportCertificate|arn:aws:acm:$global:certificate/0|$prod
ci-apply-staging|refuse|ec2:AuthorizeSecurityGroupIngress ec2:RevokeSecurityGroupIngress ec2:DeleteSecurityGroup|$ec2:security-group/sg-0|$prod
ci-apply-staging|refuse|ec2:CreateSubnet ec2:ModifyVpcAttribute|$ec2:vpc/vpc-0|$prod
ci-apply-staging|refuse|ec2:StopInstances ec2:RebootInstances ec2:TerminateInstances ec2:ModifyInstanceAttribute|$ec2:instance/i-0|$prod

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
ci-apply-staging|refuse|ec2:CreateSnapshot ec2:CreateVolume ec2:CreateImage ec2:RunInstances|*|$staging aws:RequestTag/Environment=staging
ci-apply-staging|refuse|cloudfront:CreateDistribution cloudfront:UpdateKeyGroup cloudfront:CreateKeyGroup cloudfront:CreatePublicKey cloudfront:UpdatePublicKey|*|
ci-apply-staging|refuse|ssm:SendCommand ssm:StartSession|$ec2:instance/i-0|$staging
ci-apply-staging|refuse|kms:Decrypt|arn:aws:kms:$here:key/0|kms:ViaService=ssm.eu-central-1.amazonaws.com
ci-apply-staging|refuse|kms:Decrypt secretsmanager:GetSecretValue logs:GetLogEvents logs:StartLiveTail logs:StartQuery ses:ListSuppressedDestinations ses:SendEmail|*|
ci-apply-staging|refuse|dynamodb:Scan dynamodb:PutItem|arn:aws:dynamodb:$here:table/kuutti-prod-launch-waitlist|
ci-apply-staging|refuse|lambda:UpdateFunctionCode lambda:InvokeFunction|arn:aws:lambda:$here:function:kuutti-prod-launch-waitlist|
ci-apply-staging|refuse|iam:PutRolePolicy iam:AttachRolePolicy iam:PutRolePermissionsBoundary|$role-api-staging|$bounded
ci-apply-staging|refuse|iam:DeleteRolePermissionsBoundary iam:UpdateAssumeRolePolicy iam:PassRole iam:DeleteRole|$role-api-staging|$bounded-staging iam:PassedToService=ec2.amazonaws.com
ci-apply-staging|refuse|iam:PutRolePolicy iam:AttachRolePolicy iam:PutRolePermissionsBoundary iam:CreateRole iam:PassRole|$role-api-prod|$bounded-staging iam:PassedToService=ec2.amazonaws.com
ci-apply-staging|refuse|iam:PutRolePolicy iam:AttachRolePolicy iam:UpdateAssumeRolePolicy sts:AssumeRole|$role-ci-apply|$bounded-staging
ci-apply-staging|refuse|iam:PutRolePolicy iam:AttachRolePolicy iam:UpdateAssumeRolePolicy|$role-ci-apply-staging|$bounded-staging
ci-apply-staging|refuse|iam:CreatePolicyVersion iam:SetDefaultPolicyVersion iam:DeletePolicy|$policy-boundary-staging|
ci-apply-staging|refuse|iam:CreateUser iam:CreateAccessKey iam:CreateRole organizations:LeaveOrganization|*|

# Production's apply role, which is wide, still cannot touch CI's own.
ci-apply|refuse|iam:PutRolePolicy iam:AttachRolePolicy iam:DeleteRole iam:UpdateAssumeRolePolicy iam:PutRolePermissionsBoundary|$role-ci-apply-staging|$bounded
ci-apply|refuse|iam:PutRolePolicy iam:DeleteRole iam:UpdateAssumeRolePolicy|$role-ci-export|$bounded
ci-apply|refuse|iam:CreatePolicyVersion iam:SetDefaultPolicyVersion iam:DeletePolicy|$policy-boundary-staging|
ci-apply|refuse|iam:CreatePolicyVersion iam:SetDefaultPolicyVersion iam:DeletePolicy|$policy-boundary|
ci-apply|allow|iam:PutRolePolicy|$role-api-prod|$bounded

# Staging's box: what the API and the box's scripts call, within the boundary.
api-staging|allow|ssm:GetParameter ssm:GetParameters ssm:GetParametersByPath|$param/staging/session-ttl|
api-staging|allow|kms:Decrypt|arn:aws:kms:$here:key/0|kms:ViaService=ssm.eu-central-1.amazonaws.com
api-staging|allow|kms:GenerateDataKey|arn:aws:kms:$here:key/0|kms:ViaService=s3.eu-central-1.amazonaws.com
api-staging|allow|s3:GetObject s3:PutObject s3:DeleteObject|$media-staging-$account/media/0|
api-staging|allow|s3:ListBucket|$media-staging-$account|s3:prefix=media/
api-staging|allow|s3:PutObject|$state/dokploy-backup/staging/0|s3:x-amz-server-side-encryption=aws:kms
api-staging|allow|ses:SendEmail|arn:aws:ses:$here:identity/kumpa.fi|ses:FromAddress=noreply@kumpa.fi ses:Recipients=nobody@kuutti.app,
api-staging|allow|logs:CreateLogStream logs:PutLogEvents|$logs/staging/api:log-stream:0|
api-staging|allow|logs:CreateLogStream logs:PutLogEvents|$logs/ssm-sessions:log-stream:0|
api-staging|allow|cloudwatch:PutMetricData|*|cloudwatch:namespace=Kuutti/staging/box
api-staging|allow|rekognition:DetectModerationLabels rekognition:DetectFaces rekognition:DetectLabels logs:DescribeLogGroups ssm:UpdateInstanceInformation ssmmessages:CreateControlChannel ssmmessages:CreateDataChannel ssmmessages:OpenControlChannel ssmmessages:OpenDataChannel ec2messages:GetMessages ec2messages:AcknowledgeMessage ec2messages:SendReply|*|
api-staging|refuse|ssm:GetParameter ssm:GetParametersByPath ssm:PutParameter|$param/prod/hetu-hmac-key|
api-staging|refuse|s3:GetObject s3:PutObject|$media-prod-$account/media/0|
api-staging|refuse|s3:GetObject s3:PutObject|$state/staging/terraform.tfstate|s3:x-amz-server-side-encryption=aws:kms
api-staging|refuse|logs:PutLogEvents|$logs/prod/api:log-stream:0|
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
  # shellcheck disable=SC2086 # the actions are words
  aws iam simulate-principal-policy --policy-source-arn "$role-$who" \
    --action-names $actions --resource-arns "$resource" \
    ${entries[@]+--context-entries "${entries[@]}"} \
    --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
}

rows=0
while IFS='|' read -r who want actions resource given; do
  case "$who" in '' | '#'*) continue ;; esac
  rows=$((rows + 1))
  printf '%s|%s|%s|%s|%s\n' "$who" "$want" "$actions" "$resource" "$given" >"$work/$rows.row"
  { simulate "$who" "$actions" "$resource" "$given" >"$work/$rows.out" 2>"$work/$rows.err" || echo failed >"$work/$rows.bad"; } &
  # Eight at a time: a burst of the whole table is throttled.
  [ $((rows % 8)) -ne 0 ] || wait
done <"$work/table"
wait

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
