#!/usr/bin/env bash
# Puts a signed update into production's bucket (ADR-087 §3 and §4): what
# packages/signed-updates wrote to the folder it is given, for updates.yml.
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
# Named by their hash, so they never change.
forever='public, max-age=31536000, immutable'

put() { # <folder> <aws s3 cp options...>: a rollback has no files of its own
  local folder=$1
  shift
  [ -d "$out/$folder" ] || return 0
  aws s3 cp "$out/$folder" "s3://$UPDATES_BUCKET/$folder" --recursive --only-show-errors "$@"
}

put assets --cache-control "$forever"
put bundles --cache-control "$forever" --content-type application/javascript --content-encoding gzip
put history --cache-control no-store --content-type "$type"
put manifest --cache-control 'public, max-age=60' --content-type "$type"
echo "in the bucket: $(cd "$out" && find assets bundles manifest -type f 2>/dev/null | wc -l | tr -d ' ') files"
