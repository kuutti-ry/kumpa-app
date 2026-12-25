#!/usr/bin/env bash
# ADR-079. The environment's existing trust, with temporary credentials for
# just the non-secret image approval and monitoring. No EAS or dependency code.
set -euo pipefail
: "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:?}" "${ACTIONS_ID_TOKEN_REQUEST_URL:?}" "${GITHUB_RUN_ID:?}"
[[ "$ENVIRONMENT" == staging || "$ENVIRONMENT" == prod ]] || exit 1
role=kuutti-ci-apply
if [[ "$ENVIRONMENT" == staging ]]; then role+=-staging; fi
[[ "$AWS_REGION" == eu-central-1 && "$AWS_ROLE_ARN" =~ ^arn:aws:iam::([0-9]{12}):role/kuutti/$role$ ]] || exit 1
account=${BASH_REMATCH[1]}
prefix="arn:aws:ssm:$AWS_REGION:$account:parameter/kuutti/$ENVIRONMENT/api-image"
export API_CAPACITY=${API_CAPACITY:-single}
[[ "$API_CAPACITY" == single || "$API_CAPACITY" == warm ]] || exit 1
alarm="arn:aws:cloudwatch:$AWS_REGION:$account:alarm"
status_alarm=kuutti-prod-instance-status-check-failed
reboot_alarm=kuutti-prod-instance-rebooted
policy=$(jq -cn --arg prefix "$prefix" --arg capacity "$API_CAPACITY" --arg env "$ENVIRONMENT" \
  --arg status "$alarm:$status_alarm" --arg reboot "$alarm:$reboot_alarm" '{
  Version:"2012-10-17",Statement:[
    {Effect:"Allow", Action:["ssm:GetParameter","ssm:PutParameter"],Resource:(if $capacity == "warm" then [$prefix+"-a",$prefix+"-b"] else [$prefix] end)},
    {Effect:"Allow", Action:"cloudwatch:GetMetricData",Resource:"*",
      Condition:{StringEquals:{"aws:RequestedRegion":"eu-central-1"}}},
    (if $env == "prod" then
      {Effect:"Allow",Action:"cloudwatch:DescribeAlarms",Resource:[$status,$reboot]}
     else empty end)
  ]}')
token=$(curl -fsS -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" | jq -er '.value | strings | select(length > 0)')
credentials=$(aws sts assume-role-with-web-identity --no-sign-request --role-arn "$AWS_ROLE_ARN" \
  --role-session-name "gha-failover-$GITHUB_RUN_ID" --web-identity-token "$token" \
  --policy "$policy" --output json)
AWS_ACCESS_KEY_ID=$(jq -er '.Credentials.AccessKeyId | strings | select(length > 0)' <<<"$credentials")
AWS_SECRET_ACCESS_KEY=$(jq -er '.Credentials.SecretAccessKey | strings | select(length > 0)' <<<"$credentials")
AWS_SESSION_TOKEN=$(jq -er '.Credentials.SessionToken | strings | select(length > 0)' <<<"$credentials")
unset ACTIONS_ID_TOKEN_REQUEST_TOKEN ACTIONS_ID_TOKEN_REQUEST_URL AWS_ROLE_ARN token credentials
export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN

# The checked-in production target says live throughout the trial. Only
# the live apply moves the status alarm to the group and retires the legacy
# reboot alarm. Check both before handing the approval to the deploy script.
if [[ "$ENVIRONMENT" == prod ]]; then
  group=kuutti-prod-failover
  if [[ "$API_CAPACITY" == warm ]]; then group+=-a; fi
  if ! aws cloudwatch describe-alarms --region "$AWS_REGION" --alarm-types MetricAlarm \
    --alarm-names "$status_alarm" "$reboot_alarm" --no-paginate --output json \
    --cli-connect-timeout 4 --cli-read-timeout 8 |
    jq -es --arg name "$status_alarm" --arg arn "$alarm:$status_alarm" --arg group "$group" '
      length == 1 and (.[0] |
        .NextToken == null and (.MetricAlarms | length) == 1 and
        (.MetricAlarms[0] |
          .AlarmName == $name and .AlarmArn == $arn and
          .Namespace == "AWS/EC2" and .MetricName == "StatusCheckFailed" and
          .Dimensions == [{Name:"AutoScalingGroupName",Value:$group}]))' >/dev/null; then
    echo "::error::Production alarms do not confirm the completed API handover. Image approval unchanged." >&2
    exit 1
  fi
fi
exec "$(dirname "$0")/deploy-failover.sh"
