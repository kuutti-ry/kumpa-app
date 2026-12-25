#!/usr/bin/env bash
# ADR-079. Local SSM, CloudWatch and public health fakes. Only sleep advances time.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export work
export PATH="$work:$PATH"
cp "$here/deploy-failover.sh" "$work/"

cat >"$work/wait-healthy.sh" <<'STUB'
#!/usr/bin/env bash
set -eu
[[ "$API_URL" == "https://api.example" && "$COMMIT" == 0123abc ]] || exit 1
touch "$work/public"
if [[ "$scenario" == public_race || "$scenario" == public_swapped ]]; then echo "9 $IMAGE" >"$work/parameter"; fi
[[ "$scenario" != public_failed && "$scenario" != public_race ]]
STUB
cat >"$work/date" <<'STUB'
#!/usr/bin/env bash
cat "$work/now"
STUB
cat >"$work/sleep" <<'STUB'
#!/usr/bin/env bash
now=$(cat "$work/now")
[[ "$1" == 15 && "$now" -lt 1800001800 ]] || exit 1
echo "$((now + 60))" >"$work/now"
STUB

cat >"$work/aws" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
cd "$work"
echo "$*" >> calls
action="$1 $2"
file=parameter
prefix=
shift 2
while (( $# )); do
  case "$1" in
    --region) [[ "$2" == eu-central-1 ]] || exit 1 ;;
    --output) [[ "$2" == json ]] || exit 1 ;;
    --cli-*-timeout) ;;
    --name)
      name=$2
      if [[ "$API_CAPACITY" == warm ]]; then
        [[ "$name" == "/kuutti/$ENVIRONMENT/api-image-"[ab] ]] || exit 1
        file=${name##*-}
        prefix="$file "
      else
        [[ "$name" == "/kuutti/$ENVIRONMENT/api-image" ]] || exit 1
      fi ;;
    --type) [[ "$2" == String ]] || exit 1 ;;
    --value) value=$2 ;;
    --overwrite|--no-paginate) shift; continue ;;
    --metric-data-queries) queries=$2 ;;
    --scan-by) [[ "$2" == TimestampDescending ]] || exit 1 ;;
    --start-time) start=$2 ;;
    --end-time) finish=$2 ;;
    *) exit 1 ;;
  esac
  shift 2
done
read -r version image <"$file"
writes=$(wc -l <writes)
case "$action" in
  'ssm get-parameter')
    type=String
    case "$scenario" in
      bad_second) if [[ "$file" == b ]]; then type=SecureString; fi ;;
      secret) type=SecureString ;;
      bad_old) image+=$'\n' ;;
      bad_name) name+=-wrong ;;
      bad_version) version=0 ;;
      unreadable) if [[ -s writes ]]; then exit 1; fi ;;
      preempted) echo "$((version+1)) $image" >parameter ;;
    esac
    jq -cn --arg name "$name" --arg image "$image" --arg type "$type" --argjson version "$version" \
      '{Parameter:{Name:$name,Type:$type,Value:$image,Version:$version}}' ;;
  'ssm put-parameter')
    [[ "$AWS_MAX_ATTEMPTS" == 1 && -n "$name" ]] || exit 1
    if [[ "$scenario" == skew_start && $(cat now) == 1800000001 ]]; then exit 1; fi
    if [[ "$scenario" == rejected || ( "$scenario" == rollback_failed && -s writes ) ]]; then exit 1; fi
    if [[ "$scenario" == denied_active && "$file" == a ]]; then exit 1; fi
    version=$((version+1))
    if [[ "$scenario" == raced ]]; then version=$((version+1)); fi
    echo "$version $value" >"$file"
    echo "$prefix$value" >>writes
    if [[ "$scenario" == uncertain ]]; then exit 1; fi
    echo "{\"Version\":$version}" ;;
  'cloudwatch get-metric-data')
    now=$(cat now)
    (( finish == now && start == now - 120 )) || exit 1
    at=$now skew=0 active=1 status=Complete
    leader=a delay=none
    read -r va a <a
    read -r vb b <b
    case "$scenario" in
      reverse) leader=b ;;
      skew_start) if [[ "$now" == 1800000001 ]]; then skew=60; fi ;;
      split|none) leader=$scenario ;;
      moved) if (( writes )); then leader=b; fi ;;
      alone) if (( writes )); then leader=b; delay=a; fi ;;
      old_standby) if (( writes )); then delay=b; fi ;;
      failed_active) if (( writes == 2 )); then delay=a; fi ;;
      failed_recovery) if (( writes >= 2 )); then delay=both; fi ;;
      warm_concurrent) if (( writes == 1 )); then echo "$((vb+1)) $b" >b; fi ;;
      changed_leader) if (( writes == 2 )); then leader=b; fi ;;
      rollback_race) if (( writes == 1 )); then echo "$((va+1)) $a" >a; delay=b; fi ;;
      retry) if [[ ! -e missed ]]; then touch missed; exit 1; fi ;;
      inactive) active=0 ;;
      partial) status=PartialData ;;
      stale) at=$((now-120)) ;;
      before_write) at=1800000000 ;;
      future) at=$((now+60)) ;;
      skew) skew=60 ;;
      wrong_digest|rollback_failed) image=older ;;
      concurrent) echo "$((version+1)) $image" >parameter ;;
    esac
    # Return the series in reverse order. CloudWatch numbers are doubles.
    jq -ecn --argjson q "$queries" --arg ns "Kuutti/$ENVIRONMENT/box" \
       --argjson at "$at" --argjson active "$active" --argjson skew "$skew" \
       --arg capacity "$API_CAPACITY" --arg leader "$leader" --arg delay "$delay" \
       --arg a "${a##*:}" --arg b "${b##*:}" \
       --arg image "${image##*:}" --arg status "$status" '
      def stamp: (floor / 60 | floor * 60) | todateiso8601 | sub("Z$";"+00:00");
      {MetricDataResults: [ $q[] |
        .MetricStat.Metric as $m | ($m.MetricName == "ApiCurrent") as $current |
        select(.MetricStat.Period == 60 and .MetricStat.Stat == "Maximum" and $m.Namespace == $ns)
        | select($current or $m.MetricName == "ApiActive")
        | ($capacity == "warm") as $warm
        | ($m.Dimensions|from_entries|.Slot) as $s
        | select(if $warm then $s=="a" or $s=="b" else $s==null end)
        | (if $warm then (if $s=="a" then $a else $b end) else $image end) as $digest
        | select($m.Dimensions == ((if $warm then [{Name:"Slot",Value:$s}] else [] end) +
                                  (if $current then [{Name:"Image",Value:$digest}] else [] end)))
        | {Id:.Id, StatusCode:$status,
           Timestamps:[(if $warm and $current and ($s==$delay or $delay=="both") then $at-60
                        elif ($warm and $s=="b") or (($warm|not) and $current) then $at-$skew
                        else $at end | stamp)],
           Values:[(if $current then 1.0 elif ($warm|not) then $active
                    elif $leader=="split" or $leader==$s then 1.0 else 0.0 end)]}
      ] | reverse}' ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$work/aws" "$work/date" "$work/sleep" "$work/wait-healthy.sh"

base=ghcr.io/kuutti-ry/kuutti-api@sha256:
old=$base$(printf 'a%.0s' {1..64})
old_b=$base$(printf 'c%.0s' {1..64})
new=$base$(printf 'b%.0s' {1..64})
restored="$new
$old"

fail() {
  echo "FAIL $scenario: $*" >&2
  cat "$work/out" "$work/writes" >&2
  exit 1
}

run() {
  scenario=$1
  rm -f "$work/public" "$work/missed"
  : >"$work/writes"
  : >"$work/calls"
  echo "7 ${initial:-$old}" >"$work/parameter"
  echo "7 ${A:-$old}" >"$work/a"
  echo "15 ${B:-$old_b}" >"$work/b"
  echo 1800000001 >"$work/now"
  code=0
  ENVIRONMENT="${env:-prod}" IMAGE="${image:-$new}" AWS_REGION="${region:-eu-central-1}" \
    API_URL="${origin:-https://api.example}" COMMIT="${commit:-0123abc}" \
    API_CAPACITY="${capacity:-single}" scenario="$scenario" "$BASH" "$work/deploy-failover.sh" >"$work/out" 2>&1 || code=$?
  [[ "$code" == "$2" ]] || fail "exit $code, expected $2"
  [[ "$(cat "$work/writes")" == "${3:-}" ]] || fail 'wrong writes or order'
  if [[ -n "${4:-}" ]]; then grep -Fq "$4" "$work/out" || fail "missing diagnostic $4"; fi
  if (( code == 0 )); then
    [[ -f "$work/public" ]] || fail 'no public commit check'
    (( $(cat "$work/now") > 1800000001 )) || fail 'accepted report before approval'
  fi
  echo "ok - ${capacity:-single} $scenario"
}

run first 0 "$new" 'in prod'
env=staging run retry 0 "$new" 'in staging'
initial=$new run unchanged 0
for invalid in "$new:" "$new"$'\n' "$old/extra" "${new%?}" "other/$new" "ghcr.io/kuutti-ry/kuutti-api:main"; do
  image=$invalid run bad_image 1
  [[ ! -s "$work/calls" ]] || fail 'contacted AWS'
done
env=production run wrong_environment 1
[[ ! -s "$work/calls" ]] || fail 'contacted AWS'
region=us-east-1 run wrong_region 1
[[ ! -s "$work/calls" ]] || fail 'contacted AWS'
origin=http://api.example run bad_origin 1
[[ ! -s "$work/calls" ]] || fail 'contacted AWS'
commit=main run bad_commit 1
[[ ! -s "$work/calls" ]] || fail 'contacted AWS'
for bad in secret bad_old bad_name bad_version; do run "$bad" 1 "" 'previous image'; done
for bad in inactive stale before_write future skew partial wrong_digest; do
  run "$bad" 1 "$restored" 'Previous image approval verified'
  [[ ! -e "$work/public" && $(cat "$work/now") == 1800000361 ]] || fail 'incorrect timeout'
done
run public_failed 1 "$restored" 'Public API did not confirm'
initial=$new run public_failed 1 "" 'Public API did not confirm'
run public_race 1 "$new" 'Concurrent change'
run public_swapped 1 "$new" 'Concurrent change'
run preempted 1 "" 'Concurrent change'
run concurrent 1 "$new" 'Concurrent change'
run unreadable 1 "$new" 'Cannot verify'
run raced 1 "$new" 'Unexpected parameter version'
run rejected 1 "" 'Could not confirm write'
run uncertain 1 "$new" 'Could not confirm write'
run rollback_failed 1 "$new" 'Could not confirm write'
capacity=wrong run invalid_capacity 1 "" 'Unknown API capacity'
[[ ! -s "$work/calls" ]] || fail 'contacted AWS'

capacity=warm
ba="b $new
a $new"
rollback_b="b $new
b $old_b"
rollback_both="$ba
b $old_b
a $old"
run first 0 "$ba"
run changed_leader 0 "$ba"
env=staging run reverse 0 "a $new
b $new"
run skew_start 0 "$ba"
run retry 0 "$ba"
A=$new B=$new run unchanged 0
A=$new run active_current 0 "b $new"
B=$new run standby_current 0 "a $new"
run bad_second 1 "" 'previous image'
for bad in split none stale future partial; do run "$bad" 1 "" 'fresh slot reports'; done
run old_standby 1 "$rollback_b" 'Standby did not confirm'
run moved 1 "$rollback_b" 'Leadership moved'
run alone 1 "b $new" 'Holding the serving image'
run denied_active 1 "$rollback_b" 'Could not confirm write'
run failed_active 1 "$rollback_both" 'Previous image approval verified'
run public_failed 1 "$rollback_both" 'Public API did not confirm'
run failed_recovery 1 "$ba
b $old_b" 'Could not safely finish rollback'
run warm_concurrent 1 "b $new" 'Concurrent change'
run rollback_race 1 "b $new" 'Concurrent change'
