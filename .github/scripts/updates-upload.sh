#!/usr/bin/env bash
# Puts a signed update into production's bucket (ADR-088 §3 and §4): what
# packages/signed-updates wrote to the folder it is given, for deploy.yml and
# updates-rollback.yml.
# The files go first and the manifests last, so that no phone is told of a file
# that is not there yet, and a run that fails half-way changes nothing for
# anybody. Nothing is ever removed: an earlier update can be published again.
#
#   UPDATES_BUCKET=<bucket> .github/scripts/updates-upload.sh <folder>
set -euo pipefail

out="${1:?usage: updates-upload.sh <folder>}"
: "${UPDATES_BUCKET:?UPDATES_BUCKET must be set in the GitHub environment (infra/README.md, App updates)}"

# The multipart boundary is part of the type: without it no phone finds the parts.
type=$(cat "$out/content-type")
# Named by their hash, so the edge keeps them for a day. A phone is told to ask
# again: it stores an update by itself, and Android's updates library goes on
# reading a damaged file from its HTTP cache for as long as the header allows,
# after the file in the bucket has been repaired (ADR-088, The trial).
file='public, max-age=0, s-maxage=86400'

put() { # <folder> <aws s3 cp options...>: a rollback has no files of its own
  local folder=$1
  shift
  [ -d "$out/$folder" ] || return 0
  aws s3 cp "$out/$folder" "s3://$UPDATES_BUCKET/$folder" --recursive --only-show-errors "$@"
}

put assets --cache-control "$file"
put bundles --cache-control "$file" --content-type application/javascript --content-encoding gzip
put history --cache-control no-store --content-type "$type"
# The edge may keep it for a minute; a phone never does, or it would hear of a
# new update, or of a rollback, a start later.
put manifest --cache-control 'public, max-age=0, s-maxage=60' --content-type "$type"
echo "in the bucket: $(cd "$out" && find assets bundles manifest -type f 2>/dev/null | wc -l | tr -d ' ') files"
