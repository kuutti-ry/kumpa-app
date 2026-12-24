#!/usr/bin/env bash
# What deploy-button.yml asks before the commit it was started on goes to an
# environment (ADR-049 §7). It holds no secret and deploys nothing: it answers
# with the image, by its digest, or refuses.
#
# - Production is started by the people DEPLOYERS names and nobody else, and
#   only while the environment prod still names a reviewer: without one,
#   nothing would wait for an approval.
# - main's Build run for the commit ended green: staging runs these bytes and
#   its /health said so.
# - The image under the commit's tag is the one build.yml attested from
#   refs/heads/main at this very commit. A pull request's own copy of build.yml
#   can push any tag (docs/architecture/delivery.md, Open); its attestation
#   names another ref and another commit. The answer is the attested digest,
#   so a tag moved while the run waits for its approval changes nothing.
#
# - It answers with the starter too. deploy-button.yml runs its later jobs
#   only for that person, so a re-run of one job by somebody else, which
#   re-uses this answer without asking again, deploys nothing.
#
# Reads GitHub with GH_TOKEN, through gh. deploy-check.test.sh holds each line
# of this, against a gh that answers from files.
set -euo pipefail
: "${ENVIRONMENT:?}" "${STARTER:?}" "${COMMIT_SHA:?}" "${REPOSITORY:?}" "${IMAGE:?}"

refuse() {
  echo "::error::$1"
  exit 1
}

case "$ENVIRONMENT" in
  staging | prod) ;;
  *) refuse "the environment is staging or prod, not $ENVIRONMENT" ;;
esac
[[ "$COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]] || refuse "the commit must be a full hash, not $COMMIT_SHA"
short=${COMMIT_SHA:0:7}

approvers=""
if [ "$ENVIRONMENT" = prod ]; then
  # GitHub reads a login without regard to its case. Both sides are quoted:
  # a name is compared as it is written, never as a pattern.
  named=false
  read -r -a logins <<<"${DEPLOYERS:-}"
  shopt -s nocasematch
  for login in "${logins[@]+"${logins[@]}"}"; do
    if [[ "$login" == "$STARTER" ]]; then named=true; fi
  done
  shopt -u nocasematch
  $named || refuse "$STARTER does not start a production deploy; the workflow names ${DEPLOYERS:-nobody}"

  approvers=$(gh api "repos/$REPOSITORY/environments/prod" \
    --jq '[.protection_rules[]? | select(.type == "required_reviewers") | .reviewers[]? | .reviewer | (.login // .slug)] | join(" ")')
  [ -n "$approvers" ] || refuse "the environment prod names no reviewer, so this deploy would wait for nobody"
fi

# The starter becomes an output that later jobs compare: a login and nothing
# else, whoever GitHub says it is.
login_shape='^[A-Za-z0-9][A-Za-z0-9-]*(\[bot\])?$'
[[ "$STARTER" =~ $login_shape ]] || refuse "the starter is not a GitHub login"

run=$(gh api "repos/$REPOSITORY/actions/workflows/build.yml/runs?head_sha=$COMMIT_SHA&branch=main&event=push&per_page=1" \
  --jq '.workflow_runs[0] // empty | "\(.status) \(.conclusion) \(.html_url)"')
[ -n "$run" ] || refuse "main has no Build run for $short: the button deploys a commit that main built and staging ran"
read -r state result url <<<"$run"
[ "$state" = completed ] || refuse "Build is $state for $short, so staging does not run it yet: $url"
[ "$result" = success ] || refuse "Build ended in $result for $short; a commit goes on from a green Build: $url"

# --limit: gh reads thirty attestations of a digest unless told otherwise, and
# anybody who can run a workflow here can attest main's digest from a branch
# as often as they like; with main's own among the unread, this would refuse.
digest=$(gh attestation verify "oci://$IMAGE:$COMMIT_SHA" --repo "$REPOSITORY" \
  --signer-workflow "$REPOSITORY/.github/workflows/build.yml" \
  --source-ref refs/heads/main --source-digest "$COMMIT_SHA" \
  --limit 1000 --format json \
  --jq '[.[].verificationResult.statement.subject[].digest.sha256] | unique | if length == 1 then .[0] else empty end') ||
  refuse "no attestation says build.yml made $IMAGE:$COMMIT_SHA from this commit of main"
[[ "$digest" =~ ^[0-9a-f]{64}$ ]] || refuse "the attestation of $IMAGE:$COMMIT_SHA does not name one digest"

{
  echo "image=$IMAGE@sha256:$digest"
  echo "commit=$short"
  echo "starter=$STARTER"
} >>"${GITHUB_OUTPUT:-/dev/null}"

{
  echo "### $ENVIRONMENT: \`$short\`"
  echo
  echo "- Started by \`$STARTER\`."
  echo "- The image is \`$IMAGE@sha256:$digest\`, attested by \`build.yml\` from \`main\` at this commit."
  echo "- Staging ran it: $url"
  if [ -n "$approvers" ]; then echo "- It waits for an approval by one of: \`$approvers\`."; fi
} >>"${GITHUB_STEP_SUMMARY:-/dev/null}"

echo "$ENVIRONMENT may take $IMAGE@sha256:$digest ($short), started by $STARTER"
