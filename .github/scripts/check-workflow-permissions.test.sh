#!/usr/bin/env bash
# What check-workflow-permissions.py says of Saiga (ADR-052 §2), against
# stand-ins: a copy of the script in a folder of its own reads that folder's
# workflows and actions, never this repository's. Each way a line could name
# the typeface's fetch is refused, in a step's script, in a checkout's
# `repository` and in an action: the repository under the name
# scripts/saiga.json gives and under the one it had before the rename of
# 16/11/2026, which GitHub still redirects, the token, the cache and the
# command, in any case of letters. The fetch's self-test and check-fonts, the
# guard, are let through. Then what it says of the right to write the
# registry and of the right to attest (#25): held by no job a pull request
# can start, and by no job that installs or runs a dependency of the
# checkout. Then what it says of the key that signs the app's updates
# (ADR-088 §4). Run by the workflows job of ci.yml.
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
shouted=$(printf %s "$repository" | tr '[:lower:]' '[:upper:]')

failed=0
# check <what> <run|checkout|action> <refused|allowed> <text>: the text in the
# one step of a stand-in that holds every other invariant (a step's script in
# a .yml workflow, a checkout's repository in a .yaml one, a step's script in
# an action), and the script's whole answer: the file and the line with
# Saiga's reason, or that the invariants hold.
check() {
  rm -rf "$work/.github/workflows" "$work/.github/actions"
  mkdir -p "$work/.github/workflows" "$work/.github/actions/stand-in"
  local file number count want code=0 out
  local job='name: stand-in\non: push\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n'
  case "$2" in
    run)
      file=workflows/stand-in.yml number=10 count=1
      printf "$job"'      - run: |\n          %s\n' "$4" >"$work/.github/$file"
      ;;
    checkout)
      file=workflows/stand-in.yaml number=11 count=1
      printf "$job"'      - uses: actions/checkout@%040d\n        with:\n          repository: %s\n          persist-credentials: false\n' 0 "$4" >"$work/.github/$file"
      ;;
    action)
      file=actions/stand-in/action.yml number=6 count=0
      printf 'name: stand-in\nruns:\n  using: composite\n  steps:\n    - run: |\n        %s\n      shell: bash\n' "$4" >"$work/.github/$file"
      ;;
  esac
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

for kind in run action; do
  check "the repository scripts/saiga.json names" "$kind" refused "gh repo clone \"\$OWNER/$repository\""
  check "that repository in capitals" "$kind" refused "git clone https://github.com/kuutti-ry/$shouted"
  check "the repository's name before the rename" "$kind" refused 'gh repo clone kuutti-ry/kuutti-app-fonts'
  check "the token" "$kind" refused 'token=${{ secrets.FONTS_TOKEN }}'
  check "the token in small letters" "$kind" refused 'token=${{ secrets.fonts_token }}'
  check "the cache" "$kind" refused 'ls ~/.cache/kuutti-fonts'
  check "pnpm fonts" "$kind" refused 'pnpm fonts -- --check'
  check "pnpm run fonts" "$kind" refused 'pnpm run fonts'
  check "the fetch" "$kind" refused 'node scripts/fonts.ts'
  check "the fetch with a flag" "$kind" refused 'node scripts/fonts.ts --soft'
  check "the fetch's self-test" "$kind" allowed 'node scripts/fonts.ts --self-test'
  check "check-fonts, the guard" "$kind" allowed 'node scripts/check-fonts.ts --range "$range"'
  check "pnpm check:fonts" "$kind" allowed 'pnpm check:fonts'
done
check "the repository scripts/saiga.json names" checkout refused "kuutti-ry/$repository"
check "another repository of the association" checkout allowed 'kuutti-ry/kumpa-app-demo-photos'

# The right to write the registry. holds <what> <allowed | the problem's words>
# <triggers> <the job's if, or none> <scope> <a step>: a stand-in build.yml
# with one job that holds the scope, and the script's whole answer.
holds() {
  rm -rf "$work/.github/workflows" "$work/.github/actions"
  mkdir -p "$work/.github/workflows"
  local condition="" want code=0 out
  if [ "$4" != none ]; then condition="    if: $4"$'\n'; fi
  printf 'name: stand-in\non: %s\npermissions:\n  contents: read\njobs:\n  a:\n%s    runs-on: ubuntu-latest\n    permissions:\n      contents: read\n      %s: write\n    steps:\n      - %s\n' \
    "$3" "$condition" "$5" "$6" >"$work/.github/workflows/build.yml"
  out=$(python3 "$work/.github/scripts/check-workflow-permissions.py" 2>&1) || code=$?
  if [ "$2" = allowed ]; then want="0 workflow invariants hold across 1 workflows"; else want="1 build.yml/a: $2"; fi
  if [ "$code $out" = "$want" ]; then
    echo "ok - $1"
  else
    echo "not ok - $1"
    printf '    %s\n' "$code $out" "wanted: $want"
    failed=$((failed + 1))
  fi
}
on_push="github.event_name == 'push'"
by_a_pull_request="packages: write or attestations: write in a job a pull request can start; its \`if\` must require $on_push"
both='[push, pull_request]'
step='run: echo pushed'

holds "a job that writes the registry, for a push alone" allowed "$both" "$on_push" packages "$step"
holds "one with no condition, in a workflow a pull request triggers" "$by_a_pull_request" "$both" none packages "$step"
holds "the same for the right to attest" "$by_a_pull_request" "$both" none attestations "$step"
holds "the right to attest, for a push alone" allowed "$both" "$on_push && needs.push.outputs.digest != ''" attestations "$step"
holds "a push among other conditions that must all hold" allowed "$both" "vars.ON == 'true' && $on_push && (startsWith(github.ref, 'refs/tags/v') || github.ref == 'refs/heads/main')" packages "$step"
holds "the same written as an expression" allowed "$both" "\${{ $on_push && github.ref == 'refs/heads/main' }}" packages "$step"
holds "a push or something else" "$by_a_pull_request" "$both" "$on_push || startsWith(github.ref, 'refs/tags/v')" packages "$step"
holds "a push and something, or something else" "$by_a_pull_request" "$both" "$on_push && github.ref == 'refs/heads/main' || vars.ON == 'true'" packages "$step"
holds "a push only inside brackets with an or" "$by_a_pull_request" "$both" "($on_push || vars.ON == 'true') && github.ref == 'refs/heads/main'" packages "$step"
holds "anything but a pull request, which is not a push" "$by_a_pull_request" "$both" "github.event_name != 'pull_request'" packages "$step"
holds "a push named only between the quotes of a string" "$by_a_pull_request" "$both" "vars.WHY == 'x && $on_push && y'" packages "$step"
holds "a status function before the push" allowed "$both" "\${{ !cancelled() && $on_push }}" packages "$step"
holds "a push only inside an index's brackets" "$by_a_pull_request" "$both" "vars.ON[true && $on_push && 'a'] == 'true'" packages "$step"
# What GitHub reads as a text, which is always true, holds no condition.
holds "an expression with a space after it, in quotes" "$by_a_pull_request" "$both" "\"\${{ $on_push }} \"" packages "$step"
holds "an expression with words before it, the push its last part" "$by_a_pull_request" "$both" "\"x && \${{ true && $on_push }}\"" packages "$step"
holds "an expression with words after it, the push its first part" "$by_a_pull_request" "$both" "\"\${{ $on_push && true }} or\"" packages "$step"
holds "an expression in a block, with the line end a block keeps" "$by_a_pull_request" "$both" $'|\n      ${{ '"$on_push"$' }}' packages "$step"
holds "two expressions, the second empty" "$by_a_pull_request" "$both" "\${{ $on_push && true }}\${{ '' }}" packages "$step"
holds "a condition with no expression marks, in a block" allowed "$both" $'|\n      '"$on_push"$' &&\n      github.ref == \'refs/heads/main\'' packages "$step"
holds "an or inside a string, beside the push" allowed "$both" "$on_push && vars.WHY != 'a || b'" packages "$step"
holds "a workflow a pull request triggers, written as a map" "$by_a_pull_request" $'\n  push:\n    branches: [main]\n  pull_request:' none packages "$step"
holds "a workflow no pull request triggers needs no condition" allowed "push" none packages "$step"
holds "nor does one for tags alone" allowed $'\n  push:\n    tags: ["v*"]' none packages "$step"
holds "a job with another scope is not held to a push" allowed "$both" none pull-requests "$step"

installs() { echo "holds ${2:-packages}: write and runs $1; a job that may write the registry or attest an image installs nothing"; }
uses() { echo "holds packages: write and uses $1; a job that may write the registry or attest an image installs nothing"; }
for command in "pnpm install --frozen-lockfile" "pnpm i18n:check --release" "npm ci" "npx zx build.mjs" "yarn" "corepack enable" "node scripts/build.ts"; do
  holds "a job that writes the registry and runs '$command'" "$(installs "${command%% *}")" "$both" "$on_push" packages "run: $command"
done
holds "two of them in one step, each named once" "$(installs "corepack, pnpm")" "$both" "$on_push" packages 'run: corepack enable && pnpm install && pnpm build'
holds "one at the end of a pipe" "$(installs node)" "$both" "$on_push" packages 'run: cat build.js | node'
holds "one in a subshell" "$(installs pnpm)" "$both" "$on_push" packages 'run: version=$(pnpm --version)'
holds "the pnpm action of this repository" "$(uses ./.github/actions/pnpm)" "$both" "$on_push" packages 'uses: ./.github/actions/pnpm'
holds "any action of this repository, whose steps are not read" "$(uses ./.github/actions/anything)" "$both" "$on_push" packages 'uses: ./.github/actions/anything'
holds "setup-node" "$(uses actions/setup-node)" "$both" "$on_push" packages "uses: actions/setup-node@$(printf '%040d' 0)"
holds "an action that is none of those" allowed "$both" "$on_push" packages "uses: docker/login-action@$(printf '%040d' 0)"
holds "one by its whole path" "$(installs node)" "$both" "$on_push" packages 'run: /usr/bin/node build.js'
holds "one out of the checkout's own folder" "$(installs pnpm)" "$both" "$on_push" packages 'run: ./node_modules/.bin/pnpm install'
for harmless in "docker pull ghcr.io/kuutti-ry/kuutti-api:node-22" "ls node_modules/.bin" "ls /usr/lib/node/" "echo kuutti-node pnpm-lock.yaml .npmrc" "tar -xf nodejs.tar"; do
  holds "a word that only contains one of them ('$harmless')" allowed "$both" "$on_push" packages "run: $harmless"
done
holds "a comment that names one" allowed "$both" "$on_push" packages $'run: |\n          # pnpm is not run here\n          echo pushed'
holds "the same commands in a job that does not write the registry" allowed "$both" none pull-requests 'run: corepack enable && pnpm install'
holds "the right to attest is held to it too: its word is believed in place of a tag" "$(installs pnpm attestations)" "$both" "$on_push" attestations 'run: pnpm install'
holds "and so is its use of this repository's pnpm action" "holds attestations: write and uses ./.github/actions/pnpm; a job that may write the registry or attest an image installs nothing" "$both" "$on_push" attestations 'uses: ./.github/actions/pnpm'

# A script of .github/scripts that a step names is read as the step is.
printf '#!/usr/bin/env bash\n# pnpm is named in a comment alone\ndocker buildx imagetools create "$@"\n' >"$work/.github/scripts/copies.sh"
printf '#!/usr/bin/env bash\ncd apps/api\n  pnpm install --frozen-lockfile\n' >"$work/.github/scripts/installs.sh"
holds "a script that installs nothing, with a comment that says pnpm" allowed "$both" "$on_push" packages 'run: .github/scripts/copies.sh -t a b'
holds "a script that installs" "$(installs pnpm)" "$both" "$on_push" packages 'run: .github/scripts/installs.sh'
holds "a script that installs, named among other words" "$(installs pnpm)" "$both" "$on_push" packages 'run: DIGEST="$d" bash .github/scripts/installs.sh --now'
holds "a script that is not there is nothing to read" allowed "$both" "$on_push" packages 'run: .github/scripts/gone.sh'
# One script calls its neighbour through its own directory, as
# reuse-main-image.sh calls attested-digest.sh: the neighbour is read too.
printf '#!/usr/bin/env bash\n"$(dirname "$0")/installs.sh"\n' >"$work/.github/scripts/calls.sh"
printf '#!/usr/bin/env bash\n. "$(dirname "$0")/calls.sh"\n"$(dirname "$0")/twice.sh"\n' >"$work/.github/scripts/twice.sh"
printf '#!/usr/bin/env bash\n# installs.sh is named in a comment alone\n"$(dirname "$0")/copies.sh" "$@"\n' >"$work/.github/scripts/harmless.sh"
holds "a script whose neighbour installs" "$(installs pnpm)" "$both" "$on_push" packages 'run: .github/scripts/calls.sh'
holds "a script whose neighbour's neighbour installs, and that names itself" "$(installs pnpm)" "$both" "$on_push" packages 'run: .github/scripts/twice.sh'
holds "a script that names the installing one in a comment alone" allowed "$both" "$on_push" packages 'run: .github/scripts/harmless.sh'
rm "$work/.github/scripts/copies.sh" "$work/.github/scripts/installs.sh" "$work/.github/scripts/calls.sh" "$work/.github/scripts/twice.sh" "$work/.github/scripts/harmless.sh"

# signs <what> <file> <environment line> <step> <answer|allowed>: a job with
# the key of the app's updates in one step, and one step more.
signs() {
  rm -rf "$work/.github/workflows"
  mkdir -p "$work/.github/workflows"
  local code=0 out want="1 $5"
  [ "$5" = allowed ] && want="0 workflow invariants hold across 1 workflows"
  cat >"$work/.github/workflows/$2" <<YAML
name: stand-in
on: push
permissions:
  contents: read
jobs:
  a:
    runs-on: ubuntu-latest
    $3
    steps:
      - run: node packages/signed-updates/src/main.ts sign --from export
        env:
          KEY: \${{ secrets.${key_name:-UPDATES_SIGNER} }}
      - $4
YAML
  out=$(python3 "$work/.github/scripts/check-workflow-permissions.py" 2>&1) || code=$?
  if [ "$code $out" = "$want" ]; then
    echo "ok - the updates' key: $1"
  else
    echo "not ok - the updates' key: $1"
    printf '  want: %s\n  got:  %s\n' "$want" "$code $out"
    failed=$((failed + 1))
  fi
}
beside() { echo "deploy.yml/a: holds the key of the app's updates and runs $1; beside it only packages/signed-updates runs"; }
prod="environment: prod"
signs "beside the package that signs, and nothing else" deploy.yml "$prod" 'run: node packages/signed-updates/src/main.ts days' allowed
signs "in the rollback too" updates-rollback.yml "$prod" 'run: ls' allowed
signs "in no other workflow" build.yml "$prod" 'run: ls' "build.yml/a: the key of the app's updates belongs only in deploy.yml and updates-rollback.yml"
signs "never outside an environment" deploy.yml "timeout-minutes: 5" 'run: ls' "deploy.yml/a: holds the key of the app's updates outside an environment"
signs "never beside an install" deploy.yml "$prod" 'run: corepack enable && pnpm install' "$(beside "corepack, pnpm")"
signs "nor beside another script of Node's" deploy.yml "$prod" 'run: node scripts/places.ts' "$(beside node)"
signs "nor beside an action of this repository, whose steps are not read" deploy.yml "$prod" 'uses: ./.github/actions/pnpm' "$(beside ./.github/actions/pnpm)"
sha=0123456789012345678901234567890123456789
signs "nor beside somebody else's action, pinned or not" deploy.yml "$prod" "uses: somebody/action@$sha" "$(beside "somebody/action@$sha")"
unpacks="deploy.yml/a: holds the key of the app's updates and unpacks an artifact outside a folder of its own in runner.temp"
signs "never beside an artifact unpacked over the checkout" deploy.yml "$prod" "uses: actions/download-artifact@$sha" "$unpacks"
signs "nor in a folder of the checkout" deploy.yml "$prod" "{uses: actions/download-artifact@$sha, with: {path: packages}}" "$unpacks"
signs "but beside one in a folder of its own" deploy.yml "$prod" "{uses: actions/download-artifact@$sha, with: {path: '\${{ runner.temp }}/x'}}" allowed
key_name=updates_signer
signs "in no other workflow, however its name is written" build.yml "$prod" 'run: ls' "build.yml/a: the key of the app's updates belongs only in deploy.yml and updates-rollback.yml"

# The token of the App that passes main's review (ADR-087). mints <what>
# <allowed | refused> <the workflow's file> <triggers>.
mints() {
  rm -rf "$work/.github/workflows" "$work/.github/actions"
  mkdir -p "$work/.github/workflows"
  local want code=0 out
  printf 'name: stand-in\non: %s\npermissions:\n  contents: read\njobs:\n  a:\n    runs-on: ubuntu-latest\n    permissions:\n      id-token: write\n    steps:\n      - uses: actions/create-github-app-token@%040d\n' \
    "$4" 0 >"$work/.github/workflows/$3"
  out=$(python3 "$work/.github/scripts/check-workflow-permissions.py" 2>&1) || code=$?
  if [ "$2" = allowed ]; then want="0 workflow invariants hold across 1 workflows"; else
    want="1 $3/a: asks for an App's token; only dependabot-merge.yml does, by its schedule or by hand (ADR-087)"
  fi
  if [ "$code $out" = "$want" ]; then
    echo "ok - $1"
  else
    echo "not ok - $1"
    printf '    %s\n' "$code $out" "wanted: $want"
    failed=$((failed + 1))
  fi
}
mints "the App's token in dependabot-merge.yml, by schedule or by hand" allowed dependabot-merge.yml '[schedule, workflow_dispatch]'
mints "the App's token there, in a workflow a pull request starts" refused dependabot-merge.yml '[schedule, pull_request]'
mints "the App's token in another workflow" refused other.yml '[schedule]'

if [ "$failed" -gt 0 ]; then
  echo "$failed failed"
  exit 1
fi
echo "what the workflow invariants say of Saiga, of the registry, of the updates' key and of the App holds"
