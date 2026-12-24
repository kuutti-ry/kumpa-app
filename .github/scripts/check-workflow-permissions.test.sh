#!/usr/bin/env bash
# What check-workflow-permissions.py says of Saiga (ADR-052 §2), against
# stand-ins: a copy of the script in a folder of its own reads that folder's
# workflows and actions, never this repository's. Each way a line could name
# the typeface's fetch is refused, in a workflow and in an action: the
# repository under the name scripts/saiga.json gives and under the one it had
# before the rename of 16/11/2026, which GitHub still redirects, the token, the
# cache and the command. The fetch's self-test and check-fonts, the guard, are
# let through. Run by the workflows job of ci.yml.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/.github/scripts"
cp "$here/check-workflow-permissions.py" "$work/.github/scripts/"

# The repository's name as the fetch reads it, so a rename that reaches
# scripts/saiga.json and not the script's pattern fails here.
repository=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["repository"].split("/")[1])' "$root/scripts/saiga.json")

failed=0
# check <what> <workflow|action> <refused|allowed> <line>: the line as the one
# step of a stand-in that holds every other invariant, and the script's whole
# answer: the file and the line with Saiga's reason, or that the invariants hold.
check() {
  rm -rf "$work/.github/workflows" "$work/.github/actions"
  mkdir -p "$work/.github/workflows" "$work/.github/actions/stand-in"
  local file number count want code=0 out
  if [ "$2" = workflow ]; then
    file=workflows/stand-in.yml number=10 count=1
    printf 'name: stand-in\non: push\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          %s\n' "$4" >"$work/.github/$file"
  else
    file=actions/stand-in/action.yml number=6 count=0
    printf 'name: stand-in\nruns:\n  using: composite\n  steps:\n    - run: |\n        %s\n      shell: bash\n' "$4" >"$work/.github/$file"
  fi
  out=$(python3 "$work/.github/scripts/check-workflow-permissions.py" 2>&1) || code=$?
  if [ "$3" = refused ]; then
    want="1 $file:$number: names Saiga's fetch, credential or cache; no workflow ever has the typeface (ADR-052)"
  else
    want="0 workflow invariants hold across $count workflows"
  fi
  if [ "$code $out" = "$want" ]; then
    echo "ok - $2: $1 is $3"
  else
    echo "not ok - $2: $1 is $3"
    printf '    %s\n' "$code $out"
    failed=$((failed + 1))
  fi
}

for kind in workflow action; do
  check "the repository scripts/saiga.json names" "$kind" refused "git clone https://github.com/kuutti-ry/$repository"
  check "the repository's name before the rename" "$kind" refused "gh repo clone kuutti-ry/kuutti-app-fonts"
  check "the token" "$kind" refused 'test -n "$FONTS_TOKEN"'
  check "the cache" "$kind" refused 'ls ~/.cache/kuutti-fonts'
  check "pnpm fonts" "$kind" refused 'pnpm fonts -- --check'
  check "pnpm run fonts" "$kind" refused 'pnpm run fonts'
  check "the fetch" "$kind" refused 'node scripts/fonts.ts --soft'
  check "the fetch's self-test" "$kind" allowed 'node scripts/fonts.ts --self-test'
  check "check-fonts, the guard" "$kind" allowed 'node scripts/check-fonts.ts --range "$range"'
  check "pnpm check:fonts" "$kind" allowed 'pnpm check:fonts'
done

if [ "$failed" -gt 0 ]; then
  echo "$failed failed"
  exit 1
fi
echo "what the workflow invariants say of Saiga holds"
