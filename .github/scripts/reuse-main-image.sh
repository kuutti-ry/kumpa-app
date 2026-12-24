#!/usr/bin/env bash
# What a release tag's image job asks before it reuses the image main built
# for the tag's commit (build.yml, "Reuse the image main built for this
# commit"), so that production runs the bytes staging ran.
#
# The commit's tag in the registry is a name, and a pull request's own copy of
# build.yml holds packages: write and can put any image under it
# (infra/README.md, Build provenance). So the name is believed only as far as
# an attestation carries it:
#
# - No image under the commit's tag, and main has no Build run for the commit:
#   reused=false, and the job builds one from the tag's own checkout. That is
#   a tag off main, such as a hotfix.
# - No image there, or a registry that does not answer, for a commit main did
#   build or is building: refused. A release of main's commit takes main's
#   image and never one of its own, which staging never ran; the job is run
#   again once main's Build has pushed and attested it.
# - The image there is the one build.yml attested from refs/heads/main at this
#   very commit: it is retagged by the attested digest, never by the commit's
#   tag, so a tag moved in between changes nothing. reused=true, and digest is
#   what the attestation, the deploy and the release are then told.
# - Any other image there is refused, and nothing is retagged or built: a
#   release stops on an image nobody can account for. Main's own image is
#   refused too until main's attest job has signed it; the job is then run
#   again.
#
# Reads the registry with docker, and GitHub with GH_TOKEN through gh: main's
# Build runs here, the attestation through attested-digest.sh, the one place
# that says which image is main's. Both are public facts, read without a scope
# of their own. reuse-main-image.test.sh holds each line of both scripts,
# against a docker and a gh that answer from files.
set -euo pipefail
: "${IMAGE:?}" "${TAG:?}" "${COMMIT_SHA:?}" "${REPOSITORY:?}"

refuse() {
  echo "::error::$1"
  exit 1
}

# Before the registry is asked anything: a name that is no commit would find
# no image and read as a hotfix.
[[ "$COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]] || refuse "the commit must be a full hash, not $COMMIT_SHA"

if ! docker buildx imagetools inspect "$IMAGE:$COMMIT_SHA" >/dev/null 2>&1; then
  # Absent, or the registry did not answer: the two are not told apart here.
  # What tells a tag off main from a commit of main is whether main ran Build
  # for it, the question deploy-check.sh asks too.
  built=$(gh api "repos/$REPOSITORY/actions/workflows/build.yml/runs?head_sha=$COMMIT_SHA&branch=main&event=push&per_page=1" \
    --jq '.workflow_runs | arrays | length') && [[ "$built" =~ ^[0-9]+$ ]] ||
    refuse "GitHub did not say whether main built $COMMIT_SHA, so nothing is built in its place"
  [ "$built" -eq 0 ] ||
    refuse "main built or is building $COMMIT_SHA, and no image stands under its tag: a release takes main's image, not one of its own. Run this job again once main's Build has pushed and attested it"
  echo "reused=false" >>"${GITHUB_OUTPUT:-/dev/null}"
  echo "no image for $COMMIT_SHA, which main never built (a tag off main, such as a hotfix): building"
  exit 0
fi

# It says why itself when it refuses; this adds what a release does about it.
digest=$("$(dirname "$0")/attested-digest.sh") ||
  refuse "the image under $IMAGE:$COMMIT_SHA is not retagged; if main's Build is still attesting it, run this job again once its attest job is done"

docker buildx imagetools create -t "$IMAGE:$TAG" "$IMAGE@sha256:$digest"

{
  echo "reused=true"
  echo "digest=sha256:$digest"
} >>"${GITHUB_OUTPUT:-/dev/null}"

echo "retagged $IMAGE@sha256:$digest as $TAG: attested by build.yml from main at $COMMIT_SHA"
