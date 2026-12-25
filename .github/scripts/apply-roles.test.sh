#!/usr/bin/env bash
# What apply-roles.sh decides, against an aws that answers from this file and
# reaches nobody: the run passes when IAM answers as the table says, one answer
# off fails it by its role, action and resource, a call that fails or leaves an
# action out is no proof, and every write of staging's policy has a row. Run by
# the workflows job of ci.yml.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The stand-in. AWS_SAYS is a decision for every action, or "table": allowed for
# the lines of $AWS_ALLOWED ("role: action on resource with context"), as the
# script itself writes them, and implicitDeny for the rest. AWS_FAIL is an
# action whose call fails, AWS_OMIT one that is left out of the answer, and
# AWS_THROTTLE one that is throttled the first AWS_TIMES times it is asked.
cat >"$work/aws" <<'STANDIN'
#!/usr/bin/env bash
set -euo pipefail
[ "$1 $2" = "sts get-caller-identity" ] && { echo 123456789012; exit 0; }
case "$1 $2" in
  "iam get-policy") echo v1; exit 0 ;;
  "iam get-policy-version") echo "{\"boundary\":\"$4\"}"; exit 0 ;;
  "iam simulate-principal-policy" | "iam simulate-custom-policy") ;;
  *) echo "unexpected: $*" >&2; exit 2 ;;
esac
shift 2
who='' resource='' given='' actions=() reading=''
while [ $# -gt 0 ]; do
  case "$1" in
    --policy-source-arn) who=${2##*/}; reading=''; shift ;;
    --permissions-boundary-policy-input-list)
      # A boundary's rows are judged by its own text or not at all.
      who=$(grep -oE 'kuutti-boundary[a-z-]*' "${2#file://}" | head -n 1)
      reading=''; shift ;;
    --resource-arns) resource=$2; reading=''; shift ;;
    --action-names) reading=actions ;;
    --context-entries) reading=entries ;;
    --*) reading=''; shift ;;
    *)
      if [ "$reading" = actions ]; then actions+=("$1"); fi
      if [ "$reading" = entries ]; then
        entry=${1#ContextKeyName=}
        value=${entry#*,ContextKeyValues=}
        type=${value##*,ContextKeyType=}
        value=${value%,ContextKeyType=*}
        [[ $type = stringList && $value != *,* ]] && value="$value,"
        given="$given${entry%%,ContextKeyValues=*}=$value "
      fi ;;
  esac
  shift
done
for action in "${actions[@]}"; do
  if [ -z "$who" ] || [ "$action" = "${AWS_FAIL:-}" ]; then
    echo "An error occurred (NoSuchEntity) when calling the SimulatePrincipalPolicy operation" >&2
    exit 254
  fi
  if [ "$action" = "${AWS_THROTTLE:-}" ]; then
    echo asked >>"$AWS_ASKED"
    if [ "$(wc -l <"$AWS_ASKED")" -le "$AWS_TIMES" ]; then
      echo "An error occurred (Throttling) when calling the SimulatePrincipalPolicy operation (reached max retries: 7): Rate exceeded" >&2
      exit 254
    fi
  fi
  [ "$action" = "${AWS_OMIT:-}" ] && continue
  says=$AWS_SAYS
  if [ "$says" = table ]; then
    says=implicitDeny
    grep -qxF -- "$who: $action on $resource ${given:+with $given}" "$AWS_ALLOWED" && says=allowed
  fi
  printf '%s\t%s\n' "$action" "$says"
done
STANDIN
chmod +x "$work/aws"

failed=0
check() {
  if eval "$2"; then echo "ok - $1"; else echo "not ok - $1"; failed=$((failed + 1)); fi
}
# Runs the script into $work/$1.out, the stand-in's variables after it.
judges() {
  local out=$work/$1.out
  shift
  status=0
  env PATH="$work:$PATH" AWS_ALLOWED="$work/allowed" "$@" "$here/apply-roles.sh" >"$out" 2>&1 || status=$?
}
errors() { grep -c '^::error::' "$work/$1.out" || true; }

touch "$work/allowed"
judges deny AWS_SAYS=implicitDeny
check "with everything refused, the run fails on what is to be allowed" '[ "$status" -eq 1 ] && [ "$(errors deny)" -gt 0 ] && ! grep "^::error::" "$work/deny.out" | grep -qv "the table says allow$"'
judges explicit AWS_SAYS=explicitDeny
check "an explicit deny is a refusal like an implicit one" '[ "$(errors explicit)" -eq "$(errors deny)" ]'
judges allow AWS_SAYS=allowed
check "with everything allowed, the run fails on what is to be refused" '[ "$status" -eq 1 ] && [ "$(errors allow)" -gt 0 ] && ! grep "^::error::" "$work/allow.out" | grep -qv "the table says refuse$"'

sed -nE 's/^::error::(.*)is implicitDeny, and the table says allow$/\1/p' "$work/deny.out" >"$work/allowed"
judges pass AWS_SAYS=table
check "answered as the table says, the run passes" '[ "$status" -eq 0 ] && [ "$(errors pass)" -eq 0 ]'
check "every action of the table is judged" 'grep -q "^$(($(errors deny) + $(errors allow))) actions in " "$work/pass.out"'

echo "kuutti-ci-apply-staging: s3:PutObject on arn:aws:s3:::kuutti-tfstate-123456789012/prod/terraform.tfstate " >>"$work/allowed"
judges one AWS_SAYS=table
check "one right too many fails the run by its name" '[ "$status" -eq 1 ] && [ "$(errors one)" -eq 1 ] && grep -q "^::error::kuutti-ci-apply-staging: s3:PutObject on .*/prod/terraform.tfstate is allowed, and the table says refuse$" "$work/one.out"'
sed -i.bak '$d' "$work/allowed"

judges fail AWS_SAYS=table AWS_FAIL=cloudwatch:DisableAlarmActions
check "a call that fails is no refusal" '[ "$status" -eq 1 ] && [ "$(errors fail)" -eq 1 ] && grep -q "could not be simulated on .*cloudwatch:DisableAlarmActions.*NoSuchEntity" "$work/fail.out"'
judges throttled AWS_SAYS=table AWS_THROTTLE=cloudwatch:DisableAlarmActions AWS_TIMES=1 AWS_ASKED="$work/asked-once"
check "a row throttled in the burst is asked again" '[ "$status" -eq 0 ] && [ "$(wc -l <"$work/asked-once")" -eq 2 ]'
judges choked AWS_SAYS=table AWS_THROTTLE=cloudwatch:DisableAlarmActions AWS_TIMES=99 AWS_ASKED="$work/asked-often"
check "one throttled again is no refusal" '[ "$status" -eq 1 ] && [ "$(errors choked)" -eq 1 ] && grep -q "could not be simulated on .*Throttling" "$work/choked.out"'
judges omit AWS_SAYS=table AWS_OMIT=kms:Decrypt
check "an action left out of the answer is no refusal" '[ "$status" -eq 1 ] && grep -q "kms:Decrypt on .* is not answered, and the table says refuse$" "$work/omit.out"'

# Every write of staging's policy is allowed somewhere in the table, or a wrong
# resource in the policy is found by a red apply; and refused somewhere, or one
# held to nothing passes for held. Not s3:Put*, a pattern, and not
# sns:Unsubscribe among the allowed, which IAM's reference holds to a topic and
# its simulator does not know as such.
awk '/data "aws_iam_policy_document" "ci_apply_staging_write"/,/^}/' "$root/infra/bootstrap/apply-staging.tf" |
  awk '/actions *= *\[/,/\]/' | grep -v '^ *#' | grep -oE '"[a-z0-9-]+:[A-Za-z*]+"' | tr -d '"' | sort -u |
  grep -vx -e 's3:Put\*' >"$work/writes"
sed -nE 's/^kuutti-ci-apply-staging: ([^ ]+) on .*/\1/p' "$work/allowed" | sort -u >"$work/rows"
missing=$(comm -23 "$work/writes" "$work/rows" | grep -vx 'sns:Unsubscribe' || true)
check "every write of staging's policy has a row that allows it${missing:+, but not: $(tr '\n' ' ' <<<"$missing")}" '[ -s "$work/writes" ] && [ -z "$missing" ]'
sed -nE 's/^::error::kuutti-ci-apply-staging: ([^ ]+) on .*/\1/p' "$work/allow.out" | sort -u >"$work/refused"
missing=$(comm -23 "$work/writes" "$work/refused")
check "and a row that refuses it elsewhere${missing:+, but not: $(tr '\n' ' ' <<<"$missing")}" '[ -s "$work/refused" ] && [ -z "$missing" ]'

if [ "$failed" -gt 0 ]; then
  echo "$failed failed"
  exit 1
fi
echo "all passed"
