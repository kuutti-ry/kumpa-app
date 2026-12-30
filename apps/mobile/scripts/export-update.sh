#!/usr/bin/env bash
# Exports the app's JavaScript for both phones, as `eas update` does, and
# beside it what signing has to know and cannot work out without the app's
# dependencies: the public configuration, which the update carries, and each
# platform's runtime version (ADR-088 §4). deploy.yml runs it for production,
# with the addresses from GitHub's environment `prod`; the trial runs it by hand.
#
#   apps/mobile/scripts/export-update.sh <folder>
#
# Writes <folder>/dist, <folder>/app.json and <folder>/runtime.json.
set -euo pipefail

out="${1:?usage: export-update.sh <folder>}"
mkdir -p "$out"
out=$(cd "$out" && pwd)
cd "$(dirname "$0")/.."

# No file of this computer's own decides what an update says: eas-cli sets the
# same when it exports with an environment of EAS's.
export EXPO_NO_DOTENV=1

pnpm exec expo export --output-dir "$out/dist" --source-maps --platform ios --platform android
pnpm exec expo config --type public --json >"$out/app.json"
for platform in ios android; do
  pnpm exec expo-updates runtimeversion:resolve --platform "$platform" |
    jq -e --arg platform "$platform" '{ ($platform): .runtimeVersion | strings }'
done | jq -es 'add' >"$out/runtime.json"
echo "exported for $(jq -r 'to_entries | map("\(.key) \(.value)") | join(", ")' "$out/runtime.json")"
