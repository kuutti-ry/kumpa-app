#!/usr/bin/env bash
# What deploy-check.sh decides, against a gh that answers from this file and
# reaches nobody: who may start a production deploy, that prod still names a
# reviewer, that main's Build ran green for the commit, that the image is the
# one build.yml attested from main at that commit, and that the answer is the
# attested digest. The stand-in runs the script's own jq filters over GitHub's
# shapes, so a filter that reads the wrong field fails here. Run by the
# workflows job of ci.yml.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

sha=0123456789abcdef0123456789abcdef01234567
digest=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
other=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

# The stand-in. It writes every call to calls, answers `gh api <path>` from
# GH_ENVIRONMENT or GH_RUNS by the path, and `gh attestation verify` from
# GH_ATTESTED, or fails it as gh does when no attestation fits; GH_DOWN names a
# call GitHub does not answer. --jq is applied with jq -r, as gh applies it.
cat >"$work/gh" <<'STANDIN'
#!/usr/bin/env bash
set -euo pipefail
echo "$*" >>"$GH_CALLS"
filter=.
for ((i = 1; i <= $#; i++)); do
  if [ "${!i}" = --jq ]; then next=$((i + 1)); filter=${!next}; fi
done
# GitHub not answering: gh says so on stderr and fails.
if [ -n "${GH_DOWN:-}" ] && [[ "$*" == *"$GH_DOWN"* ]]; then
  echo "gh: Server Error (HTTP 502)" >&2
  exit 1
fi
case "$1 $2" in
  "api repos/"*"/environments/prod") jq -r "$filter" <<<"$GH_ENVIRONMENT" ;;
  "api repos/"*"/actions/workflows/build.yml/runs"*) jq -r "$filter" <<<"$GH_RUNS" ;;
  "attestation verify")
    if [ -z "${GH_ATTESTED:-}" ]; then
      echo "Error: verifying with issuer \"sigstore.dev\": failed to verify: expected SourceRepositoryRef to be refs/heads/main" >&2
      exit 1
    fi
    jq -r "$filter" <<<"$GH_ATTESTED"
    ;;
  *) echo "the stand-in has no answer for: $*" >&2; exit 2 ;;
esac
STANDIN
chmod +x "$work/gh"
mkdir "$work/cwd"

reviewers() { # logins, then team slugs after "--"
  local users=() teams=() into=users
  for name in "$@"; do
    if [ "$name" = -- ]; then into=teams; continue; fi
    if [ "$into" = users ]; then users+=("$name"); else teams+=("$name"); fi
  done
  jq -cn '$ARGS.named as $a | {name: "prod", protection_rules: [
      {type: "branch_policy"},
      {type: "required_reviewers", prevent_self_review: false, reviewers: (
        ($a.users | map({type: "User", reviewer: {login: .}})) +
        ($a.teams | map({type: "Team", reviewer: {slug: .}})))}
    ]}' --argjson users "$(printf '%s\n' "${users[@]+"${users[@]}"}" | jq -Rcn '[inputs | select(. != "")]')" \
    --argjson teams "$(printf '%s\n' "${teams[@]+"${teams[@]}"}" | jq -Rcn '[inputs | select(. != "")]')"
}
runs() { # status conclusion; none for no run
  if [ "$1" = none ]; then echo '{"total_count":0,"workflow_runs":[]}'; return; fi
  jq -cn --arg s "$1" --arg c "$2" '{total_count: 1, workflow_runs: [
    {status: $s, conclusion: (if $c == "null" then null else $c end), html_url: "https://github.example/runs/7"}]}'
}
attested() { # one digest per attestation
  printf '%s\n' "$@" | jq -Rcn '[inputs | {verificationResult: {statement: {subject: [
    {name: "ghcr.io/kuutti-ry/kuutti-api", digest: {sha256: .}}]}}}]'
}

# One run of the script. The defaults are a deploy that goes through; a case
# names what it changes.
ENVIRONMENT=prod
STARTER=superseacat
DEPLOYERS="superseacat OlliKiljunen hilalnurgercek"
COMMIT=$sha
GH_ENVIRONMENT=$(reviewers superseacat)
GH_RUNS=$(runs completed success)
GH_ATTESTED=$(attested "$digest")
GH_DOWN=""
check_run() {
  : >"$work/calls" >"$work/output" >"$work/summary"
  code=0
  # Run from a directory of its own, so that a case can say what lies in it.
  cd "$work/cwd"
  PATH="$work:$PATH" GH_CALLS="$work/calls" GH_TOKEN=stand-in \
    GH_ENVIRONMENT="$GH_ENVIRONMENT" GH_RUNS="$GH_RUNS" GH_ATTESTED="$GH_ATTESTED" GH_DOWN="$GH_DOWN" \
    ENVIRONMENT="$ENVIRONMENT" STARTER="$STARTER" DEPLOYERS="$DEPLOYERS" COMMIT_SHA="$COMMIT" \
    REPOSITORY=kuutti-ry/kumpa-app IMAGE=ghcr.io/kuutti-ry/kuutti-api \
    GITHUB_OUTPUT="$work/output" GITHUB_STEP_SUMMARY="$work/summary" \
    "$here/deploy-check.sh" >"$work/out" 2>&1 || code=$?
  cd "$here"
}

failed=0
check() {
  if eval "$2"; then echo "ok - $1"; else echo "not ok - $1"; sed 's/^/    /' "$work/out"; failed=$((failed + 1)); fi
}
refused() { [ "$code" -eq 1 ] && grep -q "^::error::.*$1" "$work/out" && [ ! -s "$work/output" ]; }

check_run
check "a named person's production deploy goes on, with the attested digest, the short commit and the starter" \
  '[ "$code" -eq 0 ] && [ "$(cat "$work/output")" = "image=ghcr.io/kuutti-ry/kuutti-api@sha256:$digest
commit=0123456
starter=superseacat" ]'
check "the attestation is asked for this commit, built by build.yml from main" \
  'grep -q -- "^attestation verify oci://ghcr.io/kuutti-ry/kuutti-api:$sha --repo kuutti-ry/kumpa-app --signer-workflow kuutti-ry/kumpa-app/.github/workflows/build.yml --source-ref refs/heads/main --source-digest $sha " "$work/calls"'
check "and among every attestation of the digest, not the first thirty" 'grep -q -- "^attestation verify .* --limit 1000 " "$work/calls"'
check "the Build run asked for is main's push of this commit" \
  'grep -q "^api repos/kuutti-ry/kumpa-app/actions/workflows/build.yml/runs?head_sha=$sha&branch=main&event=push&per_page=1 " "$work/calls"'
check "the summary says who started it, what goes and who approves" \
  'grep -q "Started by \`superseacat\`" "$work/summary" && grep -q "@sha256:$digest" "$work/summary" && grep -q "approval by one of: \`superseacat\`" "$work/summary"'

STARTER=ollikiljunen check_run
check "a login is the same person in any case of letters" '[ "$code" -eq 0 ]'

STARTER=hilalnurgercek check_run
check "the last person named starts one too, and it waits for the maintainer's approval" \
  '[ "$code" -eq 0 ] && grep -q "^starter=hilalnurgercek$" "$work/output" && grep -q "approval by one of: \`superseacat\`" "$work/summary"'

STARTER=gaianep check_run
check "somebody the workflow does not name starts no production deploy" 'refused "gaianep does not start a production deploy"'
check "and GitHub is asked nothing for them" '[ ! -s "$work/calls" ]'

STARTER=super check_run
check "a part of a name is not the name" 'refused "super does not start"'

STARTER='*' check_run
check "a pattern is nobody's name" 'refused "does not start a production deploy"'

STARTER='superseacat[bot]' check_run
check "an app that carries a person's name is not that person" 'refused "does not start a production deploy"'

# A file that carries the starter's name, where the script runs: a list read
# as a pattern would find it.
touch "$work/cwd/superseacat"
DEPLOYERS="*" check_run
check "a list is names, never a pattern over the files here" 'refused "superseacat does not start"'
rm "$work/cwd/superseacat"

DEPLOYERS="" check_run
check "with nobody named, nobody starts a production deploy" 'refused "names nobody"'

GH_ENVIRONMENT='{"name":"prod","protection_rules":[{"type":"branch_policy"}]}' check_run
check "production without a reviewer is refused" 'refused "names no reviewer"'

GH_ENVIRONMENT='{"name":"prod"}' check_run
check "production without any rule is refused" 'refused "names no reviewer"'

GH_ENVIRONMENT=$(reviewers -- deployers) check_run
check "a team is a reviewer too" '[ "$code" -eq 0 ] && grep -q "one of: \`deployers\`" "$work/summary"'

ENVIRONMENT=staging STARTER=gaianep DEPLOYERS="" GH_ENVIRONMENT=unread check_run
check "staging is anybody's, and nobody is asked for an approval" \
  '[ "$code" -eq 0 ] && ! grep -q environments "$work/calls" && ! grep -q approval "$work/summary" && grep -q "^image=.*@sha256:$digest$" "$work/output" && grep -q "^starter=gaianep$" "$work/output"'

ENVIRONMENT=staging STARTER='dependabot[bot]' check_run
check "an app starts staging under its own name" '[ "$code" -eq 0 ] && grep -qF "starter=dependabot[bot]" "$work/output"'

ENVIRONMENT=staging STARTER=$'gaianep\nstarter=superseacat' check_run
check "a starter that carries a second line answers nothing" 'refused "the starter is not a GitHub login" && [ ! -s "$work/calls" ]'

ENVIRONMENT=staging STARTER='gaianep superseacat' check_run
check "a starter of two words is nobody" 'refused "the starter is not a GitHub login"'

ENVIRONMENT=staging STARTER='-gaianep' check_run
check "a starter that begins like an option is nobody" 'refused "the starter is not a GitHub login"'

GH_DOWN=environments/prod check_run
check "GitHub not answering for the environment stops it, with gh's words" \
  '[ "$code" -ne 0 ] && [ ! -s "$work/output" ] && grep -q "HTTP 502" "$work/out"'

GH_DOWN=build.yml/runs check_run
check "GitHub not answering for the Build stops it, with gh's words" \
  '[ "$code" -ne 0 ] && [ ! -s "$work/output" ] && grep -q "HTTP 502" "$work/out"'

GH_DOWN="attestation verify" check_run
check "GitHub not answering for the attestation is no attestation" 'refused "no attestation says build.yml made"'

GH_RUNS=$(runs none) check_run
check "a commit main never built is refused" 'refused "main has no Build run for 0123456"'

GH_RUNS=$(runs in_progress null) check_run
check "a Build that still runs is refused" 'refused "Build is in_progress for 0123456"'

GH_RUNS=$(runs queued null) check_run
check "a Build that waits is refused" 'refused "Build is queued"'

for result in failure cancelled skipped; do
  GH_RUNS=$(runs completed "$result") check_run
  check "a Build that ended in $result is refused" 'refused "Build ended in $result for 0123456"'
done

GH_ATTESTED="" check_run
check "an image without build.yml's attestation from main is refused" 'refused "no attestation says build.yml made"'
check "and gh's own words are not lost" 'grep -q "expected SourceRepositoryRef" "$work/out"'

GH_ATTESTED=$(attested "$digest" "$other") check_run
check "two digests under one tag are refused" 'refused "does not name one digest"'

GH_ATTESTED=$(attested "$digest" "$digest") check_run
check "two attestations of one digest are one image" '[ "$code" -eq 0 ] && grep -q "^image=.*@sha256:$digest$" "$work/output"'

GH_ATTESTED='[]' check_run
check "an empty answer is no attestation" 'refused "does not name one digest"'

GH_ATTESTED=$(attested "not-a-digest") check_run
check "a digest that is not one is refused" 'refused "does not name one digest"'

ENVIRONMENT=production check_run
check "an environment that is neither is refused" 'refused "staging or prod, not production"'

COMMIT=0123456 check_run
check "a short commit is refused" 'refused "must be a full hash"'

COMMIT="$sha; echo owned" check_run
check "a commit that is not a hash is refused before anything is asked" 'refused "must be a full hash" && [ ! -s "$work/calls" ]'

# Outside a workflow there is no output file and no summary: the answer is the last line.
check_local() {
  code=0
  PATH="$work:$PATH" GH_CALLS="$work/calls" GH_ENVIRONMENT="$GH_ENVIRONMENT" GH_RUNS="$GH_RUNS" GH_ATTESTED="$GH_ATTESTED" \
    ENVIRONMENT=staging STARTER=somebody COMMIT_SHA=$sha REPOSITORY=kuutti-ry/kumpa-app IMAGE=ghcr.io/kuutti-ry/kuutti-api \
    env -u GITHUB_OUTPUT -u GITHUB_STEP_SUMMARY "$here/deploy-check.sh" >"$work/out" 2>&1 || code=$?
}
check_local
check "without a workflow's files it still answers" \
  '[ "$code" -eq 0 ] && [ "$(tail -1 "$work/out")" = "staging may take ghcr.io/kuutti-ry/kuutti-api@sha256:$digest (0123456), started by somebody" ]'

code=0
env -u ENVIRONMENT STARTER=x COMMIT_SHA=$sha REPOSITORY=r IMAGE=i "$here/deploy-check.sh" >"$work/out" 2>&1 || code=$?
check "a missing setting stops it" '[ "$code" -ne 0 ] && grep -q ENVIRONMENT "$work/out"'

# The answer's starter is half of a rule; the other half is the workflow's:
# every job of deploy-button.yml that deploys runs only for that person.
button="$here/../workflows/deploy-button.yml"
deploy="$here/../workflows/deploy.yml"
starter='    if: needs.check.outputs.starter == github.triggering_actor'
check "each deploying job of deploy-button.yml runs only for the starter the check admitted" \
  '[ "$(grep -c "^    uses: \./\.github/workflows/" "$button")" -eq 2 ] &&
   grep -q "^      starter: \${{ steps\.check\.outputs\.starter }}$" "$button" &&
   grep -B1 -Fx "    uses: ./.github/workflows/deploy.yml" "$button" | grep -Fxq "$starter" &&
   grep -B1 -Fx "    uses: ./.github/workflows/admin-deploy.yml" "$button" | grep -Fxq "$starter && !inputs.api_only"'
check "API only is opt-in and skips the install, EAS Update, source maps and panel" \
  'grep -A3 "^      api_only:$" "$button" | grep -Fxq "        default: false" &&
   grep -A3 "^      api_only:$" "$deploy" | grep -Fxq "        default: false" &&
   grep -Fxq "      api_only: \${{ inputs.api_only }}" "$button" &&
   grep -Eq "needs.failover.result == .success. && !inputs.api_only" "$deploy" &&
   [ "$(grep -c "^        if: .*vars.EAS_ENABLED.* && !inputs.api_only$" "$deploy")" -eq 3 ]'
# Production's update goes out one way: through Expo until its root is in the
# repository, and from then on signed, from our own bucket (ADR-088 §6).
check "a signed update takes the place of the EAS Update, and is left out of an API-only run too" \
  '[ "$(grep -c "^        if: .*needs.target.outputs.signed != .true.* && !inputs.api_only$" "$deploy")" -eq 3 ] &&
   grep -Fq "&& !inputs.api_only && needs.target.outputs.signed != '"'true'"') ||" "$deploy" &&
   grep -Fxq "    if: needs.target.outputs.signed == '"'true'"' && vars.EAS_ENABLED == '"'true'"' && !inputs.api_only" "$deploy" &&
   grep -Fq "needs.export.result == '"'success'"' &&" "$deploy"'

if [ "$failed" -gt 0 ]; then
  echo "$failed failed"
  exit 1
fi
echo "deploy-check.sh decides as it says"
