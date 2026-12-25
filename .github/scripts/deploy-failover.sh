#!/usr/bin/env bash
# ADR-079, #741. The caller attests IMAGE and serialises deployments per
# environment. PutParameter has no atomic compare-and-set. Check the version
# before each write, including a rollback, and never retry an uncertain write.
set -euo pipefail
export LC_ALL=C AWS_MAX_ATTEMPTS=1 AWS_PAGER=
: "${ENVIRONMENT:?}" "${IMAGE:?}" "${AWS_REGION:?}" "${API_URL:?}" "${COMMIT:?}"
here=$(cd "$(dirname "$0")" && pwd)

refuse() {
  echo "::error::$1" >&2
  exit 1
}

[[ "$ENVIRONMENT" == prod || "$ENVIRONMENT" == staging ]] || refuse "Unknown environment"
[[ "$AWS_REGION" == eu-central-1 ]] || refuse "Unexpected AWS region"
[[ "$COMMIT" =~ ^[0-9a-f]{7}$ ]] || refuse "Expected the short commit from Build"
[[ "$API_URL" =~ ^https://[a-z0-9.-]+$ ]] || refuse "Expected an HTTPS API origin"
pattern='^ghcr[.]io/kuutti-ry/kuutti-api@sha256:[0-9a-f]{64}$'
[[ "$IMAGE" =~ $pattern ]] || refuse "Expected the approved API image by digest"
base="/kuutti/$ENVIRONMENT/api-image"
case "${API_CAPACITY:-single}" in
  single) names=("$base") ;;
  warm) names=("$base-a" "$base-b") ;;
  *) refuse "Unknown API capacity" ;;
esac

aws_json() {
  aws "$@" --region "$AWS_REGION" --output json --cli-connect-timeout 4 --cli-read-timeout 8
}

# Only return a version and a validated, non-secret digest reference.
snapshot() {
  local name=${names[$1]}
  aws_json ssm get-parameter --name "$name" |
    jq -er --arg name "$name" '
      .Parameter | select(.Name == $name and .Type == "String")
      | select(.Version | type == "number" and . > 0 and floor == .)
      | select(.Value | test("\\Aghcr[.]io/kuutti-ry/kuutti-api@sha256:[0-9a-f]{64}\\z"))
      | "\(.Version) \(.Value)"'
}

unchanged() {
  local i actual
  for i in "${!names[@]}"; do
    actual=$(snapshot "$i") || refuse "Cannot verify the approved image. Stopping writes."
    [[ "$actual" == "${expected[$i]}" ]] || refuse "Concurrent change to ${names[$i]}. Stopping writes."
  done
}

approve() {
  local i=$1 value=$2 version
  unchanged
  if [[ "${expected[$i]#* }" == "$value" ]]; then return 0; fi
  echo "Setting ${names[$i]} to $value"
  version=$(aws_json ssm put-parameter --name "${names[$i]}" --type String --value "$value" --overwrite |
    jq -er '.Version') || return 1
  [[ "$version" == "$(( ${expected[$i]%% *} + 1 ))" ]] || refuse "Unexpected parameter version. Stopping writes."
  expected[$i]="$version $value"
}

# The supervisor publishes both metrics together once a minute. Only compare
# hosts in the same fresh minute. A missing digest report is never ready.
observe() {
  local now queries report
  now=$(date -u +%s) || return 1
  queries=$(jq -cn --arg ns "Kuutti/$ENVIRONMENT/box" --args '
    $ARGS.positional as $refs |
    [ ($refs|keys[]) as $i |
      (if ($refs|length) == 1 then [] else [{Name:"Slot",Value:["a","b"][$i]}] end) as $slot |
      ["active","current"][] as $kind |
      {Id:($kind + ($i|tostring)), MetricStat:{Period:60, Stat:"Maximum", Metric:{
        Namespace:$ns, MetricName:(if $kind == "active" then "ApiActive" else "ApiCurrent" end),
        Dimensions:($slot + if $kind == "current" then [{Name:"Image",Value:($refs[$i]|split(":")|last)}] else [] end)
      }}} ]' "${expected[@]}") || return 1
  report=$(aws_json cloudwatch get-metric-data --metric-data-queries "$queries" \
    --start-time "$((now - 120))" --end-time "$now" --scan-by TimestampDescending --no-paginate |
    jq -er --argjson now "$now" --argjson queries "$queries" '
      def timestamp: sub("(\\.[0-9]+)?\\+00:00$"; "Z") | fromdateiso8601;
      select(.NextToken == null)
      | .MetricDataResults
      | select((map(.Id)|sort) == ($queries|map(.Id)|sort))
      | select(all(.[]; .StatusCode == "Complete" and (.Values|length) == (.Timestamps|length)))
      | map({key:.Id, value:{at:(.Timestamps[0] | if . then timestamp else 0 end), n:.Values[0]}})
      | from_entries
      | .active0.at as $at
      | select($at > $now-120 and $at <= $now)
      | select(if .active1 then .active1.at == $at and ([.active0.n,.active1.n]|sort) == [0,1]
               else .active0.n == 1 end)
      | [ (if .active1.n == 1 then 1 else 0 end), $at,
          (.current0.at == $at and .current0.n == 1),
          (.active1 == null or (.current1.at == $at and .current1.n == 1)) ] | @tsv') || return 1
  read -r leader minute ready_a ready_b <<<"$report"
}

# A point from the minute of the write might predate the change. Give each
# update up to six minutes for a fresh acknowledgement of its exact digest.
wait_current() {
  local target=$1 after now poll
  after=$(date -u +%s) || return 1
  for ((poll = 0; poll < 24; poll++)); do
    now=$(date -u +%s) || return 1
    (( now < after + 360 )) || return 1
    if observe && (( minute > after )); then
      if [[ "$target" == all && "$ready_a" == true && "$ready_b" == true ]] ||
         [[ "$target" == 0 && "$ready_a" == true ]] ||
         [[ "$target" == 1 && "$ready_b" == true ]]; then
        unchanged
        return 0
      fi
    fi
    sleep 15 || return 1
  done
  return 1
}

# Restore only our own changes. If we wrote both approvals, restore the
# current standby first. With no leader report undo the latest change first.
abort_deploy() {
  local i first=$active
  echo "::error::$1" >&2
  if (( ${#names[@]} == 2 )) && [[ "${expected[0]}" != "${original[0]}" && "${expected[1]}" != "${original[1]}" ]]; then
    if observe; then first=$((1 - leader)); fi
    approve "$first" "${original[$first]#* }" || refuse "Could not confirm write during rollback"
    wait_current "$first" || refuse "Could not safely finish rollback"
  fi
  for i in "${!names[@]}"; do
    approve "$i" "${original[$i]#* }" || refuse "Could not confirm write during rollback"
  done
  unchanged
  refuse "Deployment failed. Previous image approval verified."
}

for i in "${!names[@]}"; do
  original[$i]=$(snapshot "$i") || refuse "Cannot verify the previous image approval"
done
expected=("${original[@]}")
active=0
if (( ${#names[@]} == 2 )); then
  # The two reports for this minute may arrive a few seconds apart.
  for attempt in 1 2 3 4; do
    if observe; then break; fi
    (( attempt < 4 )) || refuse "Expected fresh slot reports with exactly one active API"
    sleep 15
  done
  active=$leader
  passive=$((1 - active))
  approve "$passive" "$IMAGE" || refuse "Could not confirm write to ${names[$passive]}"
  wait_current "$passive" || abort_deploy "Standby did not confirm the approved image"
  if [[ "$leader" != "$active" ]]; then
    [[ "$ready_a" == true && "$ready_b" == true ]] ||
      refuse "Leadership moved and the former leader is unavailable. Holding the serving image."
    abort_deploy "Leadership moved during the standby update"
  fi
fi
approve "$active" "$IMAGE" || abort_deploy "Could not confirm write to ${names[$active]}"
wait_current all || abort_deploy "API did not confirm the approved image"
"$here/wait-healthy.sh" || abort_deploy "Public API did not confirm the deployed commit"
unchanged
echo "API confirmed $IMAGE in $ENVIRONMENT."
