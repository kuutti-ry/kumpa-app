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
policy=$(jq -cn --arg prefix "$prefix" --arg capacity "$API_CAPACITY" '{
  Version:"2012-10-17",Statement:[
    {Effect:"Allow", Action:["ssm:GetParameter","ssm:PutParameter"],Resource:(if $capacity == "warm" then [$prefix+"-a",$prefix+"-b"] else [$prefix] end)},
    {Effect:"Allow", Action:"cloudwatch:GetMetricData",Resource:"*",
      Condition:{StringEquals:{"aws:RequestedRegion":"eu-central-1"}}}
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
exec "$(dirname "$0")/deploy-failover.sh"
