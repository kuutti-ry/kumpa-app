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
  --arg scenario "$scenario" '
  (if $scenario == "warm" then [$p+"-a",$p+"-b"] else [$p] end) as $allowed |
  . == {Version:"2012-10-17",Statement:[
    {Effect:"Allow",Action:["ssm:GetParameter","ssm:PutParameter"],Resource:$allowed},
    {Effect:"Allow",Action:"cloudwatch:GetMetricData",Resource:"*",
      Condition:{StringEquals:{"aws:RequestedRegion":"eu-central-1"}}}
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

run prod 0 csd
run staging 0 csd ENVIRONMENT=staging AWS_ROLE_ARN="$staging"
run warm 0 csd API_CAPACITY=warm
run invalid_capacity reject '' API_CAPACITY=unknown
run deploy_failure 27 csd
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
