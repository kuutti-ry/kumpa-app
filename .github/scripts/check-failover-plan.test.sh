#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
check="$here/check-failover-plan.sh"
trial() {
  local answer=deny
  if jq -nc --arg from "$2" --arg to "$3" --arg capacity "${4:-single}" '
    {output_changes:{api_recovery:{
      before:(if $from=="missing" then null else {phase:$from,capacity:"single"} end),
      after:{phase:$to,capacity:$capacity}
    }}}' | "$check" ${release_flag:+"$release_flag"} 2>/dev/null; then answer=allow; fi
  [[ "$answer" == "$1" ]] || { echo "unexpected $answer for $*"; exit 1; }
}
trial allow missing off
trial allow missing standby warm
trial allow off standby
trial allow standby elect
trial allow elect live
trial allow live live
trial allow elect drain
trial allow drain standby
trial allow standby off
trial deny missing live
trial deny off elect
trial deny standby live
trial deny elect standby
trial deny live off
trial deny elect live warm
trial deny off invalid
trial deny off standby invalid
release_flag=--prod-release trial allow missing off
release_flag=--prod-release trial allow live live
release_flag=--prod-release trial deny elect live
release_flag=--prod-release trial deny standby standby
release_flag=--prod-release trial deny off standby
if echo '{"secret":"never shown"}' | "$check" 2>/dev/null; then exit 1; fi
echo 'API recovery transitions passed'

# The manual production path only accepts the reviewed phase and exact
# actions for one host. The generic tag path keeps the full plan.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
manual() {
  local expected=$1 from=$2 to=$3 result=deny
  shift 3
  jq -cn --arg phase "${phase:-$to}" --arg capacity "${capacity:-single}" \
    '{phase:$phase,capacity:$capacity}' >api-failover.json
  if jq -cn --arg from "$from" --arg to "$to" --args '
    {output_changes:{api_recovery:{
       before:{phase:$from,capacity:"single"},after:{phase:$to,capacity:"single"}}},
     resource_changes:[$ARGS.positional[] | split(" ") |
       {mode:"managed",address:.[1],change:{actions:(.[0]|split("+"))}}]}' "$@" |
     "$check" --prod-dispatch 2>/dev/null; then result=allow; fi
  [[ "$expected" == "$result" ]] || { echo "unexpected $result for $from -> $to ($*)"; exit 1; }
}
group='module.failover[0]'
alarm=module.observability.aws_cloudwatch_metric_alarm
address='module.compute.aws_eip_association.api[0]'
grant="$group.aws_iam_role_policy.address[0]"
mode="$group.aws_ssm_parameter.mode"
health="$group.aws_cloudwatch_metric_alarm.unavailable[\"single\"]"
resources=("$mode" "$health" "$group.aws_autoscaling_group.api[\"single\"]"
  "$group.aws_launch_template.api[\"single\"]" "$group.aws_ssm_parameter.image[\"single\"]")
elect=("delete $address" "update $mode" "update $health" "create $grant")
manual allow off standby "${resources[@]/#/create }"
manual allow standby elect "${elect[@]}"
manual allow elect live 'delete module.compute.aws_instance.api[0]' "delete $alarm.instance_reboot[0]" \
  "update $alarm.instance_status" "update $alarm.instance_credits"
manual allow elect drain "delete $grant" "update $mode" "update $health"
manual allow drain standby "create $address"
manual allow standby off "${resources[@]/#/delete }"
manual allow live live "no-op $mode"
manual deny off elect "${elect[@]}"
manual deny standby elect "delete $address"
manual deny standby elect "${elect[@]}" 'delete aws_route53_record.extra_box["dokploy.kuutti.app"]'
manual deny standby elect "${elect[@]}" 'update module.network.aws_security_group.api'
manual deny drain standby "delete+create $address"
manual deny live live 'delete module.compute.aws_instance.api[0]'
phase=live manual deny standby elect "${elect[@]}"
capacity=warm manual deny standby elect "${elect[@]}"
workflow="$here/../workflows/infra-prod.yml"
grep -Fxq '    tags: ["v*"]' "$workflow"
grep -Fxq '  workflow_dispatch:' "$workflow"
grep -Fxq "    if: github.event_name == 'push' || github.ref == 'refs/heads/main'" "$workflow"
grep -Fxq '    environment: prod' "$workflow"
grep -Fxq '  group: infra-prod' "$workflow"
grep -Fxq '            tofu show -json plan.bin | ../../../.github/scripts/check-failover-plan.sh --prod-dispatch' "$workflow"
grep -Fxq '  depends_on = [module.failover]' "$here/../../infra/envs/prod/failover.tf"
echo 'Production API dispatch actions passed'

select_step="$here/select-api-step.sh"
digest="ghcr.io/kuutti-ry/kuutti-api@sha256:$(printf 'a%.0s' {1..64})"
jq -cn --arg img "$digest" '{phase:"live",capacity:"single",initial_image:$img,ami:"ami-0123456789abcdef0"}' > target.json
for next in standby elect drain off live; do
  cp target.json api-failover.json
  "$select_step" "$next"
  jq -e --arg next "$next" --slurpfile approved target.json '. == ($approved[0] | .phase=$next)' api-failover.json >/dev/null
done
if "$select_step" unknown; then exit 1; fi
if "$select_step" mail; then exit 1; fi
echo '{"phase":"off","capacity":"single"}' > api-failover.json
"$select_step" mail
if "$select_step" standby; then exit 1; fi

# Keep sender conditions and unrelated rights unchanged, including when AWS
# returns the conditions or actions in a different order.
mail_plan() {
  jq -cn --argjson extra "$1" '
    {Sid:"SesSendAsNoreply",Effect:"Allow",Action:"ses:SendEmail",Resource:["a","b"],
      Condition:{StringEquals:{"ses:FromAddress":["one","two"]}}} as $sender |
    ($sender|.Resource+=["arn:aws:ses:eu-central-1:438298963814:configuration-set/kuutti-prod-mail"]
      |.Condition.StringEquals["ses:FromAddress"]=["two","one"]) as $new |
    {Sid:"OwnMailFeedback",Effect:"Allow",Action:(["sqs:ReceiveMessage","sqs:DeleteMessage"]+$extra),
      Resource:"arn:aws:sqs:eu-central-1:438298963814:kuutti-prod-mail"} as $receive |
    {role:"kuutti-api-prod",name:"own-resources"} as $role |
    {output_changes:{api_recovery:{before:null,after:{phase:"off",capacity:"single"}}},
     resource_changes:[{mode:"managed",address:"module.compute.aws_iam_role_policy.api",
       change:{actions:["update"],before:($role+{policy:({Statement:[$sender]}|tojson)}),
         after:($role+{policy:({Statement:[$new,$receive]}|tojson)})}}]}'
}
mail_plan '[]' | API_STEP=mail "$check" --prod-dispatch
if mail_plan '["sqs:SendMessage"]' | API_STEP=mail "$check" --prod-dispatch 2>/dev/null; then exit 1; fi
if mail_plan '[]' | API_STEP=off "$check" --prod-dispatch 2>/dev/null; then exit 1; fi
echo 'Protected phase selection and mail prerequisites passed'

# The live mail step can create either missing alarm, never alter the API
# group (included for the recovery output) or reroute notifications.
cp target.json api-failover.json
jq -cn --arg base "$alarm.mail_feedback_" '
  ["arn:aws:sns:eu-central-1:438298963814:kuutti-prod-alerts"] as $topic |
  {phase:"live",capacity:"single"} as $live |
  {output_changes:{api_recovery:{actions:["no-op"],before:$live,after:$live}},
   resource_changes:[("failed","waiting") as $kind |
     {mode:"managed",address:($base+$kind),
      change:{actions:["create"],after:{
        alarm_name:("kuutti-prod-mail-feedback-"+$kind),actions_enabled:true,
        alarm_actions:$topic,ok_actions:(if $kind=="waiting" then $topic else null end)}}}]}' > alarms.json
alarm_trial() {
  local result=deny
  if jq "$2" alarms.json | API_STEP=mail-alarms "$check" --prod-dispatch 2>/dev/null; then result=allow; fi
  [[ "$1" == "$result" ]] || { echo "unexpected $result for mail-alarms $2"; exit 1; }
}
alarm_trial allow '.'
alarm_trial allow '.resource_changes[1].change.actions=["no-op"]'
alarm_trial allow '.resource_changes[].change.actions=["no-op"]'
alarm_trial deny 'del(.resource_changes[0])'
alarm_trial deny '.resource_changes[0].change.actions=["delete","create"]'
alarm_trial deny '.resource_changes[1].change.actions=["update"]'
alarm_trial deny '.resource_changes[0].change.after.alarm_name="kuutti-staging-mail-feedback-failed"'
alarm_trial deny '.resource_changes[0].change.after.alarm_actions=["another-topic"]'
alarm_trial deny '.resource_changes[1].change.after.ok_actions=[]'
alarm_trial deny '.resource_changes[0].change.after.insufficient_data_actions=["another-topic"]'
alarm_trial deny '.resource_changes[1].change.after.actions_enabled=false'
alarm_trial deny '.resource_changes+=[{mode:"managed",address:"module.failover[0].aws_ssm_parameter.mode",change:{actions:["update"]}}]'
alarm_trial deny '.output_changes.api_recovery.before.phase="elect"'
alarm_trial deny 'del(.output_changes.api_recovery)'
alarm_trial deny '.output_changes.other.actions=["create"]'
"$select_step" mail-alarms
cmp target.json api-failover.json
for config in '.phase="off"' '.capacity="warm"'; do
  jq "$config" target.json >api-failover.json
  if "$select_step" mail-alarms; then exit 1; fi
  alarm_trial deny '.'
done
grep -Fq 'mail-alarms' "$workflow"
for kind in failed waiting; do
  grep -Fq -- "-target=$alarm.mail_feedback_$kind" "$workflow"
done
echo 'Production mail alarm checks passed'

# A live deployment has no Dokploy UI. Only remove the two former A
# records and the obsolete output, including retries after a partial apply.
cp target.json api-failover.json
jq -cn '
  {phase:"live",capacity:"single"} as $live |
  {output_changes:{
     api_recovery:{actions:["no-op"],before:$live,after:$live},
     dokploy_url:{actions:["update"],before:"https://dokploy.kumpa.fi",after:null,after_unknown:false}},
   resource_changes:[
     (["box[\"dokploy\"]","dokploy.kumpa.fi"],
      ["extra_box[\"dokploy.kuutti.app\"]","dokploy.kuutti.app"]) |
     {mode:"managed",address:("aws_route53_record."+.[0]),
      change:{actions:["delete"],before:{name:.[1],fqdn:.[1],type:"A"},after:null}}]}' > dns.json
dns_trial() {
  local result=deny
  if jq "$2" dns.json | API_STEP=retire-dokploy "$check" --prod-dispatch 2>/dev/null; then result=allow; fi
  [[ "$1" == "$result" ]] || { echo "unexpected $result for retire-dokploy $2"; exit 1; }
}
dns_trial allow '.'
dns_trial allow 'del(.resource_changes[1])'
dns_trial allow 'del(.resource_changes[0],.output_changes.dokploy_url)'
dns_trial allow '.resource_changes=[] | del(.output_changes.dokploy_url)'
dns_trial deny '.resource_changes[1].address="aws_route53_record.extra_box[\"api.kuutti.app\"]"'
dns_trial deny '.resource_changes[0].change.before.name="api.kumpa.fi"'
dns_trial deny '.resource_changes[1].change.before.fqdn="dokploy.staging.kuutti.app"'
dns_trial deny '.resource_changes[0].change.before.type="AAAA"'
dns_trial deny '.resource_changes[1].change.actions=["delete","create"]'
dns_trial deny '.resource_changes[0].change.actions=["update"]'
dns_trial deny '.resource_changes += [{mode:"managed",address:"module.failover[0].aws_ssm_parameter.mode",change:{actions:["update"]}}]'
dns_trial deny '.output_changes.api_recovery.before.phase="elect"'
dns_trial deny '.output_changes.dokploy_url.before="https://dokploy.staging.kumpa.fi"'
dns_trial deny '.output_changes.dokploy_url.after="https://another.example"'
dns_trial deny '.output_changes.dokploy_url.after_unknown=true'
dns_trial deny '.output_changes.api_url.actions=["delete"]'
"$select_step" retire-dokploy
cmp target.json api-failover.json
for config in '.phase="off"' '.capacity="warm"'; do
  jq "$config" target.json >api-failover.json
  if "$select_step" retire-dokploy; then exit 1; fi
  dns_trial deny '.'
done
grep -Fq 'retire-dokploy' "$workflow"
grep -Fq -- '-target=aws_route53_record.box["dokploy"]' "$workflow"
grep -Fq -- '-target=aws_route53_record.extra_box["dokploy.kuutti.app"]' "$workflow"
echo 'Production Dokploy retirement checks passed'
