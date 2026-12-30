#!/usr/bin/env bash
# Fetches one earlier update's signed files from production's bucket, for
# updates-rollback.yml (ADR-088 §7). The name comes from the person who starts
# the rollback: another shape is refused before AWS sees it, and a name the
# bucket does not have is answered with the newest ones it does.
#
#   UPDATES_BUCKET=<bucket> .github/scripts/updates-fetch.sh <name> <folder>
set -euo pipefail

name="${1:?usage: updates-fetch.sh <name> <folder>}"
into="${2:?usage: updates-fetch.sh <name> <folder>}"
: "${UPDATES_BUCKET:?UPDATES_BUCKET must be set in the GitHub environment (infra/README.md, App updates)}"

if [[ ! "$name" =~ ^[0-9]{8}T[0-9]{6}Z-[0-9]+\.[0-9]+\.[0-9]+-[0-9a-f]{7}$ ]]; then
  echo "::error::not an update's name; one looks like 20261230T101112Z-0.166.0-abc1234"
  exit 1
fi

mkdir -p "$into"
aws s3 cp "s3://$UPDATES_BUCKET/history/$name" "$into" --recursive --only-show-errors
if [ -z "$(ls -A "$into")" ]; then
  echo "::error::the bucket has no update $name; the newest it has:"
  aws s3 ls "s3://$UPDATES_BUCKET/history/" | awk '{ print $2 }' | tr -d / | sort | tail -15
  exit 1
fi
