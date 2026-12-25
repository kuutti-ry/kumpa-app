#!/usr/bin/env bash
# The push of the API image (build.yml): the image that was built and
# smoke-tested, handed to GHCR by its digest, under the names its ref gives
# it. Nothing is built here and nothing is run: the bytes are copied from
# SOURCE, the registry the image job's storage is served from
# (local-registry.sh), and a digest names them, so what GHCR holds afterwards
# is what the smoke test ran or the copy fails.
#
# The names are decided here, from the ref and the commit, and by nobody
# before:
#
# - main: the commit's full hash and `main`. The commit's tag is main's name
#   for its image: the deploy button and a release's retag ask for it
#   (attested-digest.sh).
# - a release tag whose commit main never built, such as a hotfix: the release
#   tag alone. Never the commit's tag, and never `latest`, which nothing
#   reads.
# - any other ref: refused. A pull request's image is never pushed (ADR-070).
#
# The digest it answers with is the one it was handed, once GHCR holds it:
# asked by that digest, never read back from a name. push-image.test.sh holds
# each line of this, against a docker that answers from files.
set -euo pipefail
: "${IMAGE:?}" "${SOURCE:?}" "${DIGEST:?}" "${REF:?}" "${COMMIT_SHA:?}"

refuse() {
  echo "::error::$1"
  exit 1
}

[[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || refuse "an image is pushed by the digest that was tested, not from $DIGEST"
[[ "$COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]] || refuse "the commit must be a full hash, not $COMMIT_SHA"

case "$REF" in
  refs/heads/main) names=("$IMAGE:$COMMIT_SHA" "$IMAGE:main") ;;
  refs/tags/v*)
    tag=${REF#refs/tags/}
    # What a registry takes as a tag; a git tag may be more.
    [[ "$tag" =~ ^v[A-Za-z0-9_.-]{0,127}$ ]] || refuse "the release tag $tag is not a name an image can carry"
    names=("$IMAGE:$tag")
    ;;
  *) refuse "main's image and a release tag's own are pushed, and nothing of $REF" ;;
esac

named=()
for name in "${names[@]}"; do named+=(-t "$name"); done
docker buildx imagetools create "${named[@]}" "$SOURCE@$DIGEST"

docker buildx imagetools inspect "$IMAGE@$DIGEST" >/dev/null ||
  refuse "$IMAGE does not hold $DIGEST after the push, so nothing is handed on"

echo "digest=$DIGEST" >>"${GITHUB_OUTPUT:-/dev/null}"
echo "pushed $SOURCE@$DIGEST as ${names[*]}"
