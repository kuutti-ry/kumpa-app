#!/usr/bin/env bash
# What a release tag does about the image main built for the tag's commit
# (build.yml), so that production runs the bytes staging ran. Two steps, in
# two jobs, on either side of the release gate:
#
#   reuse-main-image.sh check   which image the release takes; changes nothing
#   reuse-main-image.sh retag   names that image by the release tag
#
# check is the image job's, which waits for nobody and reads only, so every v*
# tag makes it, a rehearsal tag that the gate then stops as well: the question
# is tried in CI long before a release depends on its answer. retag is the
# push job's, which waits for the gate, so that a refused release leaves no
# vX.Y.Z image behind.
#
# The commit's tag in the registry is a name, and a branch's own copy of
# build.yml can give itself packages: write and put any image under it
# (infra/README.md, Build provenance). So check believes the name only as far
# as an attestation carries it:
#
# - No image under the commit's tag, and main has no Build run for the commit:
#   reused=false, and the job builds one from the tag's own checkout. That is
#   a tag off main, such as a hotfix.
# - No image there, or a registry that does not answer, for a commit main did
#   build or is building: refused. A release of main's commit takes main's
#   image and never one of its own, which staging never ran; the job is run
#   again once main's Build has pushed and attested it.
# - The image there is the one build.yml attested from refs/heads/main at this
#   very commit: reused=true, and digest is what the retag, the attestation,
#   the deploy and the release are then told. A tag moved after the check
#   changes nothing, since nothing later reads one.
# - Any other image there is refused, and nothing is retagged or built: a
#   release stops on an image nobody can account for. Main's own image is
#   refused too until main's attest job has signed it; the job is then run
#   again.
#
# retag takes the digest check answered and nothing else: a name that is not a
# digest is refused, so the release tag never follows another tag.
#
# check reads the registry with docker, without a login (the image is public),
# and GitHub with GH_TOKEN through gh: main's Build runs here, the attestation
# through attested-digest.sh, the one place that says which image is main's.
# Both are public facts, read without a scope of their own. retag writes to
# the registry, with the push job's login. reuse-main-image.test.sh holds each
# line of both scripts, against a docker and a gh that answer from files.
set -euo pipefail

refuse() {
  echo "::error::$1"
  exit 1
}

check() {
  : "${IMAGE:?}" "${COMMIT_SHA:?}" "${REPOSITORY:?}"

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
    echo "no image for $COMMIT_SHA, which main never built (a tag off main, such as a hotfix): the release builds its own"
    return
  fi

  # It says why itself when it refuses; this adds what a release does about it.
  digest=$("$(dirname "$0")/attested-digest.sh") ||
    refuse "the image under $IMAGE:$COMMIT_SHA is not taken for the release; if main's Build is still attesting it, run this job again once its attest job is done"

  {
    echo "reused=true"
    echo "digest=sha256:$digest"
  } >>"${GITHUB_OUTPUT:-/dev/null}"

  echo "the release takes $IMAGE@sha256:$digest: attested by build.yml from main at $COMMIT_SHA"
}

retag() {
  : "${IMAGE:?}" "${TAG:?}" "${DIGEST:?}"

  [[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || refuse "a release is retagged from a digest, not from $DIGEST"

  docker buildx imagetools create -t "$IMAGE:$TAG" "$IMAGE@$DIGEST"

  echo "retagged $IMAGE@$DIGEST as $TAG"
}

case "${1:-}" in
  check) check ;;
  retag) retag ;;
  *) refuse "reuse-main-image.sh check, or reuse-main-image.sh retag; not '${1:-}'" ;;
esac
