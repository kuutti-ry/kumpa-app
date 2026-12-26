#!/usr/bin/env bash
# Read "tofu show -json plan.bin" on stdin. The plan can contain sensitive
# values. Keep it off disk and never print it on failure.
set -euo pipefail
dispatch=null
step=${API_STEP:-configured}
if (( $# )); then
  [[ $# == 1 ]] || exit 1
  case "$1" in
    --prod-dispatch)
      dispatch=$(jq -ec 'select(.capacity == "single") | {phase,capacity}' api-failover.json) ;;
    --prod-release) dispatch='"release"' ;;
    *) exit 1 ;;
  esac
fi
if ! jq -e --arg step "$step" --argjson dispatch "$dispatch" '
  # Production manual runs have a finite set of expected changes. Even a
  # dependency of a target needs an explicit entry. Never accept a replace.
  def expected($from; $to):
    "module.failover[0]." as $group |
    "module.observability.aws_cloudwatch_metric_alarm." as $alarm |
    "module.compute.aws_eip_association.api[0]" as $address |
    ($group + "aws_iam_role_policy.address[0]") as $grant |
    ($group + "aws_ssm_parameter.mode") as $mode |
    ($group + "aws_cloudwatch_metric_alarm.unavailable[\"single\"]") as $health |
    if $from == $to then []
    elif $from == "off" or $to == "off" then
      [$mode, $health, ($group + "aws_ssm_parameter.image[\"single\"]"),
       ($group + "aws_launch_template.api[\"single\"]"),
       ($group + "aws_autoscaling_group.api[\"single\"]")]
      | map([., (if $from == "off" then "create" else "delete" end)])
    elif $to == "elect" then
      [[$mode,"update"], [$health,"update"], [$grant,"create"], [$address,"delete"]]
    elif $to == "drain" then
      [[$mode,"update"], [$health,"update"], [$grant,"delete"]]
    elif $from == "drain" then [[$address,"create"]]
    elif $to == "live" then
      [["module.compute.aws_instance.api[0]","delete"], [($alarm + "instance_reboot[0]"),"delete"],
       [($alarm + "instance_status"),"update"], [($alarm + "instance_credits"),"update"]]
    else error("unknown transition") end;
  def changes:
    [.resource_changes[] | select(.mode != "data" and .change.actions != ["no-op"])
     | [.address] + .change.actions];
  # The policy prerequisite is #845. Preserve every
  # existing permission, sender condition and resource except these additions.
  # AWS can reorder policy lists on read. Compare the same entries,
  # including nested condition values, irrespective of list order.
  def canonical: walk(if type == "array" then sort else . end);
  def mail:
    "arn:aws:ses:eu-central-1:438298963814:configuration-set/kuutti-prod-mail" as $set |
    "arn:aws:sqs:eu-central-1:438298963814:kuutti-prod-mail" as $queue |
    .resource_changes[] | select(.address == "module.compute.aws_iam_role_policy.api") | .change |
    (.before.policy | fromjson) as $old | (.after.policy | fromjson) as $new |
    .after.role == "kuutti-api-prod" and .after.name == "own-resources" and
    (.before | del(.policy)) == (.after | del(.policy)) and
    ($old | .Statement |=
      (map(if .Sid == "SesSendAsNoreply" then .Resource += [$set] else . end)
       + [{Sid:"OwnMailFeedback",Effect:"Allow",Action:["sqs:DeleteMessage","sqs:ReceiveMessage"],Resource:$queue}]
       | canonical)) ==
    ($new | .Statement |= canonical);
  # Only create missing alarms. Require both in the plan even on a retry.
  def mail_alarms:
    "module.observability.aws_cloudwatch_metric_alarm.mail_feedback_" as $prefix |
    ["arn:aws:sns:eu-central-1:438298963814:kuutti-prod-alerts"] as $topic |
    .resource_changes as $alarms |
    all(.output_changes[]; .actions == ["no-op"]) and
    (changes | all(. == [($prefix + "failed"),"create"] or . == [($prefix + "waiting"),"create"])) and
    all(("failed","waiting"); . as $kind |
      $alarms | map(select(.mode == "managed" and .address == ($prefix + $kind))) |
      length == 1 and (.[0].change.after |
        .alarm_name == ("kuutti-prod-mail-feedback-" + $kind) and .actions_enabled == true and
        .alarm_actions == $topic and ((.insufficient_data_actions // []) == []) and
        ((.ok_actions // []) == (if $kind == "waiting" then $topic else [] end))));
  # The live API no longer runs Dokploy (ADR-079 §4). A partial apply
  # may already have removed either record. Match state keys AND DNS names.
  def retire_dokploy:
    {"aws_route53_record.box[\"dokploy\"]":"dokploy.kumpa.fi",
     "aws_route53_record.extra_box[\"dokploy.kuutti.app\"]":"dokploy.kuutti.app"} as $records |
    all(.resource_changes[] | select(.mode != "data" and .change.actions != ["no-op"]);
      $records[.address] as $host |
      .mode == "managed" and $host != null and .change.actions == ["delete"] and
      .change.before.type == "A" and .change.before.name == $host and .change.before.fqdn == $host)
    and all(.output_changes | to_entries[];
      .value.actions == ["no-op"] or
      (.key == "dokploy_url" and .value.actions == ["update"] and
       .value.before == "https://dokploy.kumpa.fi" and .value.after == null and .value.after_unknown == false));
  def valid:
    type == "object" and
    (.phase as $phase | ["off","standby","elect","drain","live"] | index($phase) != null) and
    (.capacity == "single" or .capacity == "warm");
  .output_changes.api_recovery as $change
  | ($change.before // {phase:"off",capacity:"single"}) as $old
  | $change.after as $new
  | ($old | valid) and ($new | valid)
  and ($old.phase == "off" or $old.capacity == $new.capacity)
  and ($old.phase == $new.phase or
    ([$old.phase, $new.phase] as $transition |
     [["off","standby"], ["standby","elect"], ["elect","live"],
      ["elect","drain"], ["drain","standby"], ["standby","off"]] | index([$transition]) != null))
  # A release must never retire a server in the middle of a handover.
  and ($dispatch == null or
       ($dispatch == "release" and $old.phase == $new.phase and
        ($new.phase == "live" or $new.phase == "off")) or
       ($new == $dispatch and $old.capacity == "single" and
        (if $step == "mail" then
           $new.phase == "off" and $old.phase == "off" and
           changes == [["module.compute.aws_iam_role_policy.api","update"]] and mail
         elif $step == "mail-alarms" then
           $new.phase == "live" and $old == $new and mail_alarms
         elif $step == "retire-dokploy" then
           $new.phase == "live" and $old == $new and retire_dokploy
         else
           ($step == "configured" or $step == $new.phase) and
           (changes | sort) == (expected($old.phase; $new.phase) | sort)
         end)))
' >/dev/null 2>&1; then
  echo 'Unsafe API recovery transition. See infra/README.md, Automatic API replacement.' >&2
  exit 1
fi
