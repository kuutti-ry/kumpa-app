#!/usr/bin/env bash
# ADR-079. Exercise the GitHub -> STS -> deploy boundary without credentials.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$here/failover-aws-oidc.sh" "$work/"

cat >"$work/curl" <<'STUB'
#!/usr/bin/env bash
set -eu
printf c >>"$work/steps"
[[ "$1" == -fsS && "$2" == -H && "$3" == "Authorization: bearer sentinel-request" ]] || exit 1
[[ "$4" == "https://actions.example/token?run=741&audience=sts.amazonaws.com" && $# == 4 ]] || exit 1
case "$scenario" in
  github_failure) exit 22 ;;
  empty_token) echo '{"value":""}' ;;
  invalid_token) echo '{"value":123}' ;;
  *) echo '{"value":"sentinel-jwt"}' ;;
esac
STUB

cat >"$work/aws" <<'STUB'
#!/usr/bin/env bash
set -eu
if [[ "$1 $2" == 'cloudwatch describe-alarms' ]]; then
  printf a >>"$work/steps"
  [[ "$ENVIRONMENT" == prod && "$AWS_ACCESS_KEY_ID" == sentinel-id && "$AWS_SESSION_TOKEN" == sentinel-session ]] || exit 1
  [[ -z "${ACTIONS_ID_TOKEN_REQUEST_TOKEN+x}${AWS_ROLE_ARN+x}" ]] || exit 1
  shift 2
  while (( $# )); do
    case "$1" in
      --alarm-names) names="$2 $3"; shift 3; continue ;;
      --alarm-types) types=$2 ;;
      --no-paginate) paging=off; shift; continue ;;
      --region) region=$2 ;;
      --output) format=$2 ;;
      --cli-connect-timeout|--cli-read-timeout) ;;
      *) exit 1 ;;
    esac
    shift 2
  done
  [[ "$names" == "kuutti-prod-instance-status-check-failed kuutti-prod-instance-rebooted" ]] || exit 1
  [[ "$paging" == off && "$region" == eu-central-1 && "$types" == MetricAlarm && "$format" == json ]] || exit 1
  case "$scenario" in
    describe_failed) exit 1 ;;
    malformed) echo 'not JSON'; exit 0 ;;
  esac
  jq -cn --arg scenario "$scenario" '
    {MetricAlarms:[{
      AlarmName:"kuutti-prod-instance-status-check-failed",
      AlarmArn:"arn:aws:cloudwatch:eu-central-1:123456789012:alarm:kuutti-prod-instance-status-check-failed",
      Namespace:"AWS/EC2", MetricName:"StatusCheckFailed",
      Dimensions:[{Name:"AutoScalingGroupName",Value:"kuutti-prod-failover"}]
    }]}
    | if $scenario=="warm" or $scenario=="warm_as_single" then .MetricAlarms[0].Dimensions[0].Value += "-a"
      elif $scenario=="legacy" then .MetricAlarms[0].Dimensions = [{Name:"InstanceId",Value:"i-0123456789abcdef0"}]
      elif $scenario=="extra_dimension" then .MetricAlarms[0].Dimensions += [{Name:"Slot",Value:"a"}]
      elif $scenario=="wrong_group" then .MetricAlarms[0].Dimensions[0].Value = "kuutti-staging-failover"
      elif $scenario=="wrong_metric" then .MetricAlarms[0].MetricName = "StatusCheckFailed_Instance"
      elif $scenario=="wrong_namespace" then .MetricAlarms[0].Namespace = "Kuutti/prod/box"
      elif $scenario=="wrong_alarm" then .MetricAlarms[0].AlarmName = "kuutti-prod-instance-rebooted"
      elif $scenario=="wrong_arn" then .MetricAlarms[0].AlarmArn = "arn:aws:cloudwatch:eu-central-1:000000000000:alarm:kuutti-prod-instance-status-check-failed"
      elif $scenario=="reboot" then .MetricAlarms += [{AlarmName:"kuutti-prod-instance-rebooted"}]
      elif $scenario=="missing" then .MetricAlarms = []
      elif $scenario=="more_pages" then .NextToken = "next"
      else . end'
  exit 0
fi
printf s >>"$work/steps"
[[ "$AWS_REGION" == eu-central-1 && "$1 $2" == 'sts assume-role-with-web-identity' ]] || exit 1
shift 2
while (( $# )); do
  case "$1" in
    --no-sign-request) unsigned=yes; shift; continue ;;
    --role-arn) role=$2 ;;
    --role-session-name) session=$2 ;;
    --web-identity-token) jwt=$2 ;;
    --policy) policy=$2 ;;
    --output) format=$2 ;;
    *) exit 1 ;;
  esac
  shift 2
done
[[ "$unsigned" == yes && "$role" == "$AWS_ROLE_ARN" && "$session" == gha-failover-741 ]] || exit 1
[[ "$jwt" == sentinel-jwt && "$format" == json ]] || exit 1
# Reject any extra permissions, including cross-environment and cross-region access.
jq -e --arg p "arn:aws:ssm:eu-central-1:123456789012:parameter/kuutti/$ENVIRONMENT/api-image" \
  --arg capacity "$API_CAPACITY" --arg env "$ENVIRONMENT" '
  (if $capacity == "warm" then [$p+"-a",$p+"-b"] else [$p] end) as $allowed |
  . == {Version:"2012-10-17",Statement:[
    {Effect:"Allow",Action:["ssm:GetParameter","ssm:PutParameter"],Resource:$allowed},
    {Effect:"Allow",Action:"cloudwatch:GetMetricData",Resource:"*",
      Condition:{StringEquals:{"aws:RequestedRegion":"eu-central-1"}}},
    (if $env == "prod" then {Effect:"Allow",Action:"cloudwatch:DescribeAlarms",Resource:[
      "arn:aws:cloudwatch:eu-central-1:123456789012:alarm:kuutti-prod-instance-status-check-failed",
      "arn:aws:cloudwatch:eu-central-1:123456789012:alarm:kuutti-prod-instance-rebooted"
    ]} else empty end)
  ]}' <<<"$policy" >/dev/null
[[ "$scenario" != sts_failure ]] || exit 1
jq -cn --arg scenario "$scenario" '
  {Credentials:{AccessKeyId:"sentinel-id",SecretAccessKey:"sentinel-secret",SessionToken:"sentinel-session"}}
  | if $scenario=="missing_id" then del(.Credentials.AccessKeyId)
    elif $scenario=="empty_secret" then .Credentials.SecretAccessKey=""
    elif $scenario=="invalid_session" then .Credentials.SessionToken=42
    else . end'
STUB

cat >"$work/deploy-failover.sh" <<'STUB'
#!/usr/bin/env bash
set -eu
printf d >>"$work/steps"
[[ "$AWS_ACCESS_KEY_ID" == sentinel-id && "$AWS_SECRET_ACCESS_KEY" == sentinel-secret ]] || exit 1
[[ "$AWS_SESSION_TOKEN" == sentinel-session && "$AWS_REGION" == eu-central-1 ]] || exit 1
[[ "$ENVIRONMENT" == "$scenario" || "$scenario" == deploy_failure || "$scenario" == warm ]] || exit 1
if [[ "$scenario" == warm ]]; then [[ "$API_CAPACITY" == warm ]] || exit 1
else [[ "$API_CAPACITY" == single ]] || exit 1; fi
[[ -z "${ACTIONS_ID_TOKEN_REQUEST_TOKEN+x}${ACTIONS_ID_TOKEN_REQUEST_URL+x}${AWS_ROLE_ARN+x}" ]] || exit 1
[[ -z "${token+x}${credentials+x}" ]] || exit 1
[[ "$COMMIT" == 0123abc && "$API_URL" == https://api.example && "$IMAGE" == test-image ]] || exit 1
if [[ "$scenario" == deploy_failure ]]; then exit 27; fi
STUB
chmod +x "$work/aws" "$work/curl" "$work/deploy-failover.sh"

prod=arn:aws:iam::123456789012:role/kuutti/kuutti-ci-apply
staging=$prod-staging
fail() { echo "FAIL $scenario: $*" >&2; exit 1; }
run() {
  local scenario=$1 expected=$2 steps=$3 status=0
  shift 3
  : >"$work/steps"
  env -i PATH="$work:$PATH" work="$work" scenario="$scenario" \
    ACTIONS_ID_TOKEN_REQUEST_TOKEN=sentinel-request GITHUB_RUN_ID=741 \
    ACTIONS_ID_TOKEN_REQUEST_URL='https://actions.example/token?run=741' \
    COMMIT=0123abc API_URL=https://api.example IMAGE=test-image \
    AWS_REGION=eu-central-1 AWS_ROLE_ARN="$prod" ENVIRONMENT=prod "$@" \
    "$BASH" "$work/failover-aws-oidc.sh" >"$work/output" 2>&1 || status=$?
  if grep -Fq sentinel- "$work/output"; then fail 'credential in logs'; fi
  [[ "$(cat "$work/steps")" == "$steps" ]] || fail "unexpected calls, expected '$steps'"
  if [[ "$expected" == reject ]]; then
    (( status != 0 )) || fail 'accepted invalid input'
  else
    [[ "$status" == "$expected" ]] || fail "exit $status, expected $expected"
  fi
  echo "ok - $scenario"
}

run prod 0 csad
run staging 0 csd ENVIRONMENT=staging AWS_ROLE_ARN="$staging"
run warm 0 csad API_CAPACITY=warm
run warm 0 csd ENVIRONMENT=staging AWS_ROLE_ARN="$staging" API_CAPACITY=warm
for bad in describe_failed malformed legacy extra_dimension wrong_group wrong_metric wrong_namespace \
  wrong_alarm wrong_arn reboot missing more_pages warm_as_single; do
  run "$bad" reject csa
done
run single_as_warm reject csa API_CAPACITY=warm
run invalid_capacity reject '' API_CAPACITY=unknown
run deploy_failure 27 csad
run wrong_region reject '' AWS_REGION=us-east-1
run wrong_environment reject '' ENVIRONMENT=production
run staging_role_on_prod reject '' AWS_ROLE_ARN="$staging"
run prod_role_on_staging reject '' ENVIRONMENT=staging
run malformed_account reject '' AWS_ROLE_ARN="${prod/123456789012/123}"
run unrelated_role reject '' AWS_ROLE_ARN="$prod-extra"
run missing_role reject '' AWS_ROLE_ARN=''
run missing_request_token reject '' ACTIONS_ID_TOKEN_REQUEST_TOKEN=''
run missing_request_url reject '' ACTIONS_ID_TOKEN_REQUEST_URL=''
run missing_run_id reject '' GITHUB_RUN_ID=''
for bad in github_failure empty_token invalid_token; do run "$bad" reject c; done
for bad in sts_failure missing_id empty_secret invalid_session; do run "$bad" reject cs; done
