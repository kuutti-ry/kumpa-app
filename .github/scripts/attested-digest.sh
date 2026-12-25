#!/usr/bin/env bash
# Which image is main's for a commit: the one question the deploy button
# (deploy-check.sh) and a release's retag (reuse-main-image.sh) both ask, kept
# in one place. It prints the digest, sixty-four hex digits and nothing else,
# of the image under the commit's tag, if build.yml attested it from
# refs/heads/main at this very commit; otherwise it says why on stderr and
# fails.
#
# The commit's tag in the registry is a name: a branch's own copy of
# build.yml can give itself packages: write and put any image under it
# (docs/architecture/delivery.md, Open). Its attestation names another ref and
# another commit, so it does not pass here, and whoever asks goes on with the
# digest this prints, never with the tag.
#
# Reads GitHub with GH_TOKEN, through gh. A public repository's attestations
# are read without a scope of their own. Each line of this is held by the two
# callers' tests, against a gh that answers from files.
set -euo pipefail
: "${IMAGE:?}" "${COMMIT_SHA:?}" "${REPOSITORY:?}"

refuse() {
  echo "::error::$1" >&2
  exit 1
}

[[ "$COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]] || refuse "the commit must be a full hash, not $COMMIT_SHA"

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

echo "$digest"
