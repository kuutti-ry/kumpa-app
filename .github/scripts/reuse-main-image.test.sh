#!/usr/bin/env bash
# What reuse-main-image.sh decides for a release tag, against a docker and a gh
# that answer from this file and reach nobody. Its check: that only a commit
# main never built is built, that main's image is taken only on build.yml's
# attestation from main at that commit, that any other image, or none while
# main built the commit, stops the release, and that the check itself writes
# nothing. Its retag: by the digest it is handed and never by a tag. The gh
# stand-in runs the scripts' own jq filters over GitHub's shapes, so a filter
# that reads the wrong field fails here. Then build.yml's half, job by job:
# the check is asked by a job that waits for nobody and holds nothing, the
# release gate's install is in a job of its own, the one job that writes the
# registry runs for main and for tags alone, after both, and neither installs
# nor builds, the image it pushes is the one that was smoke-tested, out of a
# file it opens only under the hash the image job answered with, and every
# job handed an image is handed that job's digest. Run by the workflows job of
# ci.yml.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

image=ghcr.io/kuutti-ry/kuutti-api
sha=0123456789abcdef0123456789abcdef01234567
digest=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
other=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

# The stand-ins. Each writes its call to calls, under its own name. docker
# finds an image under the commit's tag when REGISTRY_HAS is yes, finds none
# when it is no, gets no answer from the registry when it is silent, and
# retags unless REGISTRY_REFUSES. gh answers `api …/build.yml/runs` from
# GH_RUNS and `attestation verify` from GH_ATTESTED, or fails it as gh does
# when no attestation fits; GH_DOWN names a call GitHub does not answer. --jq
# is applied with jq -r, as gh applies it.
cat >"$work/docker" <<'STANDIN'
#!/usr/bin/env bash
set -euo pipefail
echo "docker $*" >>"$CALLS"
case "$1 $2 $3" in
  "buildx imagetools inspect")
    case "${REGISTRY_HAS:-}" in
      yes) echo "Name: $4" ;;
      no) echo "ERROR: $4: not found" >&2; exit 1 ;;
      *) echo "ERROR: failed to do request: Head \"https://ghcr.io/v2/\": dial tcp: i/o timeout" >&2; exit 1 ;;
    esac
    ;;
  "buildx imagetools create")
    if [ -n "${REGISTRY_REFUSES:-}" ]; then echo "ERROR: denied: permission_denied: write_package" >&2; exit 1; fi
    ;;
  *) echo "the stand-in has no answer for: docker $*" >&2; exit 2 ;;
esac
STANDIN
cat >"$work/gh" <<'STANDIN'
#!/usr/bin/env bash
set -euo pipefail
echo "gh $*" >>"$CALLS"
filter=.
for ((i = 1; i <= $#; i++)); do
  if [ "${!i}" = --jq ]; then next=$((i + 1)); filter=${!next}; fi
done
# GitHub not answering: gh says so on stderr and fails.
if [ -n "${GH_DOWN:-}" ] && [[ "$*" == *"$GH_DOWN"* ]]; then
  echo "gh: Server Error (HTTP 502)" >&2
  exit 1
fi
case "$1 $2" in
  "api repos/"*"/actions/workflows/build.yml/runs"*) jq -r "$filter" <<<"$GH_RUNS" ;;
  "attestation verify")
    if [ -z "${GH_ATTESTED:-}" ]; then
      echo "Error: verifying with issuer \"sigstore.dev\": failed to verify: expected SourceRepositoryRef to be refs/heads/main" >&2
      exit 1
    fi
    jq -r "$filter" <<<"$GH_ATTESTED"
    ;;
  *) echo "the stand-in has no answer for: gh $*" >&2; exit 2 ;;
esac
STANDIN
chmod +x "$work/docker" "$work/gh"

attested() { # one digest per attestation
  printf '%s\n' "$@" | jq -Rcn '[inputs | {verificationResult: {statement: {subject: [
    {name: "ghcr.io/kuutti-ry/kuutti-api", digest: {sha256: .}}]}}}]'
}
attested_subjects() { # one attestation whose statement names every digest given
  printf '%s\n' "$@" | jq -Rcn '[{verificationResult: {statement: {subject: [
    inputs | {name: "ghcr.io/kuutti-ry/kuutti-api", digest: {sha256: .}}]}}}]'
}
runs() { # main's Build runs for the commit: none, or one in the state given
  if [ "$1" = none ]; then echo '{"total_count":0,"workflow_runs":[]}'; return; fi
  jq -cn --arg s "$1" --arg c "${2:-null}" '{total_count: 1, workflow_runs: [
    {status: $s, conclusion: (if $c == "null" then null else $c end), html_url: "https://github.example/runs/7"}]}'
}

# One run of the check, as the step before the release gate makes it: no tag
# and no digest are its to know. The defaults are a release of a commit main
# built and attested; a case names what it changes.
COMMIT=$sha
REGISTRY_HAS=yes
GH_RUNS=$(runs completed success)
GH_ATTESTED=$(attested "$digest")
GH_DOWN=""
reuse_run() {
  : >"$work/calls" >"$work/output"
  code=0
  PATH="$work:$PATH" CALLS="$work/calls" GH_TOKEN=stand-in \
    REGISTRY_HAS="$REGISTRY_HAS" GH_RUNS="$GH_RUNS" GH_ATTESTED="$GH_ATTESTED" GH_DOWN="$GH_DOWN" \
    IMAGE=$image COMMIT_SHA="$COMMIT" REPOSITORY=kuutti-ry/kumpa-app \
    GITHUB_OUTPUT="$work/output" \
    "$here/reuse-main-image.sh" check >"$work/out" 2>&1 || code=$?
}

failed=0
check() {
  if eval "$2"; then echo "ok - $1"; else echo "not ok - $1"; sed 's/^/    /' "$work/out"; failed=$((failed + 1)); fi
}
# A refusal: the job fails, says why, answers nothing and retags nothing.
refused() {
  [ "$code" -eq 1 ] && grep -q "^::error::.*$1" "$work/out" && [ ! -s "$work/output" ] && ! grep -q "imagetools create" "$work/calls"
}

reuse_run
check "main's attested image is the release's, and the answer is its digest" \
  '[ "$code" -eq 0 ] && [ "$(cat "$work/output")" = "reused=true
digest=sha256:$digest" ]'
check "the check writes nothing: no image is retagged by it" '! grep -q "imagetools create" "$work/calls"'
check "the attestation is asked for this commit, built by build.yml from main" \
  'grep -q -- "^gh attestation verify oci://$image:$sha --repo kuutti-ry/kumpa-app --signer-workflow kuutti-ry/kumpa-app/.github/workflows/build.yml --source-ref refs/heads/main --source-digest $sha " "$work/calls"'
check "and among every attestation of the digest, not the first thirty" 'grep -q -- "^gh attestation verify .* --limit 1000 " "$work/calls"'
check "the registry is asked for the commit's tag first, the attestation second, and nothing after" \
  '[ "$(cut -d" " -f1-4 "$work/calls" | tr "\n" ",")" = "docker buildx imagetools inspect,gh attestation verify oci://$image:$sha," ]'
check "and main's Build is not asked about an image that is there" '! grep -q "build.yml/runs" "$work/calls"'

# No image under the commit's tag. Whether main built the commit says what that means.
built() { [ "$code" -eq 0 ] && [ "$(cat "$work/output")" = "reused=false" ] && ! grep -q -e "attestation verify" -e "imagetools create" "$work/calls"; }

REGISTRY_HAS=no GH_RUNS=$(runs none) reuse_run
check "a commit main never built is built: reused=false, no digest, nothing retagged" 'built'
check "the Build asked about is main's push of this commit" \
  'grep -q "^gh api repos/kuutti-ry/kumpa-app/actions/workflows/build.yml/runs?head_sha=$sha&branch=main&event=push&per_page=1 " "$work/calls"'

for state in "queued" "in_progress" "completed success" "completed failure" "completed cancelled"; do
  # shellcheck disable=SC2086 # two words: a status and a conclusion
  REGISTRY_HAS=no GH_RUNS=$(runs $state) reuse_run
  check "a commit main built ($state) with no image under its tag is refused, not built in its place" \
    'refused "main built or is building $sha" && grep -q "Run this job again once main.s Build has pushed and attested it" "$work/out"'
done

REGISTRY_HAS=silent GH_RUNS=$(runs none) reuse_run
check "a registry that does not answer, for a commit main never built, is a build" 'built'

REGISTRY_HAS=silent reuse_run
check "a registry that does not answer, for a commit main built, is refused" 'refused "main built or is building $sha"'

REGISTRY_HAS=no GH_DOWN=build.yml/runs reuse_run
check "GitHub not answering for main's Build builds nothing" 'refused "GitHub did not say whether main built $sha" && grep -q "HTTP 502" "$work/out"'

for answer in '{}' '{"workflow_runs":null}' '{"workflow_runs":"none"}' '{"message":"Not Found"}'; do
  REGISTRY_HAS=no GH_RUNS=$answer reuse_run
  check "an answer without a list of runs ($answer) builds nothing" 'refused "GitHub did not say whether main built $sha"'
done

GH_ATTESTED="" reuse_run
check "an image build.yml did not attest from main at this commit is refused" 'refused "no attestation says build.yml made $image:$sha"'
check "the release is told it stops there, and when to try again" 'grep -q "^::error::.*is not taken for the release; if main.s Build is still attesting it, run this job again" "$work/out"'
check "and gh's own words are not lost" 'grep -q "expected SourceRepositoryRef" "$work/out"'
check "it is not built in its place either" '! grep -q "reused=false" "$work/output"'

GH_DOWN="attestation verify" reuse_run
check "GitHub not answering for the attestation is no attestation" 'refused "no attestation says build.yml made" && grep -q "HTTP 502" "$work/out"'

GH_ATTESTED=$(attested_subjects "$digest" "$other") reuse_run
check "an attestation whose statement names two digests is refused" 'refused "does not name one digest"'

GH_ATTESTED=$(attested "$digest" "$other") reuse_run
check "two attestations of two digests are refused" 'refused "does not name one digest"'

GH_ATTESTED=$(attested "$digest" "$digest") reuse_run
check "two attestations of one digest are one image" \
  '[ "$code" -eq 0 ] && [ "$(cat "$work/output")" = "reused=true
digest=sha256:$digest" ]'

GH_ATTESTED='[]' reuse_run
check "an empty answer is no attestation" 'refused "does not name one digest"'

GH_ATTESTED=$(attested "not-a-digest") reuse_run
check "a digest that is not one is refused" 'refused "does not name one digest"'

GH_ATTESTED=$(attested "$digest -t $image:main") reuse_run
check "a digest that carries more than a digest is refused" 'refused "does not name one digest"'

COMMIT=0123456 reuse_run
check "a short commit is refused, not read as a commit main never built" 'refused "must be a full hash" && [ ! -s "$work/calls" ]'

COMMIT="$sha; echo owned" reuse_run
check "a commit that is not a hash is refused before anything is asked" 'refused "must be a full hash" && [ ! -s "$work/calls" ]'

# Outside a workflow there is no output file: the answer is the last line.
code=0
PATH="$work:$PATH" CALLS="$work/calls" REGISTRY_HAS=yes GH_ATTESTED="$(attested "$digest")" \
  IMAGE=$image COMMIT_SHA=$sha REPOSITORY=kuutti-ry/kumpa-app \
  env -u GITHUB_OUTPUT "$here/reuse-main-image.sh" check >"$work/out" 2>&1 || code=$?
check "without a workflow's file it still answers" \
  '[ "$code" -eq 0 ] && [ "$(tail -1 "$work/out")" = "the release takes $image@sha256:$digest: attested by build.yml from main at $sha" ]'

for missing in IMAGE COMMIT_SHA REPOSITORY; do
  : >"$work/calls"
  code=0
  PATH="$work:$PATH" CALLS="$work/calls" REGISTRY_HAS=yes GH_ATTESTED="$(attested "$digest")" \
    IMAGE=$image COMMIT_SHA=$sha REPOSITORY=kuutti-ry/kumpa-app \
    env -u "$missing" "$here/reuse-main-image.sh" check >"$work/out" 2>&1 || code=$?
  check "the check without $missing stops, having asked nothing" '[ "$code" -ne 0 ] && grep -q "$missing" "$work/out" && [ ! -s "$work/calls" ]'
done

# The retag, after the release gate: the digest the check answered, under the
# release's tag, and nothing but a digest. It asks nobody anything.
TAG=v1.2.3
DIGEST=sha256:$digest
REGISTRY_REFUSES=""
retag_run() {
  : >"$work/calls"
  code=0
  PATH="$work:$PATH" CALLS="$work/calls" REGISTRY_REFUSES="$REGISTRY_REFUSES" \
    IMAGE=$image TAG="$TAG" DIGEST="$DIGEST" \
    "$here/reuse-main-image.sh" retag >"$work/out" 2>&1 || code=$?
}
# Nothing retagged: the job fails and the registry was never asked.
not_retagged() { [ "$code" -eq 1 ] && grep -q "^::error::.*$1" "$work/out" && [ ! -s "$work/calls" ]; }

retag_run
check "the release tag is put on the digest the check answered, and that is the one call made" \
  '[ "$code" -eq 0 ] && [ "$(cat "$work/calls")" = "docker buildx imagetools create -t $image:v1.2.3 $image@sha256:$digest" ]'
check "and it says what it retagged" '[ "$(tail -1 "$work/out")" = "retagged $image@sha256:$digest as v1.2.3" ]'

TAG=v0.147.1-rehearsal.1 retag_run
check "the tag is the one the release carries" \
  '[ "$(cat "$work/calls")" = "docker buildx imagetools create -t $image:v0.147.1-rehearsal.1 $image@sha256:$digest" ]'

REGISTRY_REFUSES=yes retag_run
check "a retag the registry refuses fails the job, with docker's words" \
  '[ "$code" -ne 0 ] && grep -q "permission_denied" "$work/out" && ! grep -q "^retagged" "$work/out"'

for name in "$sha" main v1.2.2 "$digest" "sha256:${digest:0:63}" "sha256:${digest}a" "sha256:${digest//a/A}" "sha512:$digest" "sha256:$digest -t $image:main"; do
  DIGEST=$name retag_run
  check "a name that is not a digest ($name) is not retagged from" 'not_retagged "a release is retagged from a digest, not from "'
done

for missing in IMAGE TAG DIGEST; do
  : >"$work/calls"
  code=0
  PATH="$work:$PATH" CALLS="$work/calls" IMAGE=$image TAG=v1.2.3 DIGEST=sha256:$digest \
    env -u "$missing" "$here/reuse-main-image.sh" retag >"$work/out" 2>&1 || code=$?
  check "the retag without $missing stops, having asked nothing" '[ "$code" -ne 0 ] && grep -q "$missing" "$work/out" && [ ! -s "$work/calls" ]'
done

DIGEST="" retag_run
check "a check that answered no digest leaves nothing to retag" '[ "$code" -ne 0 ] && grep -q "DIGEST" "$work/out" && [ ! -s "$work/calls" ]'

# Which of the two it is asked for is said, never guessed.
for step in "" both --help; do
  : >"$work/calls"
  code=0
  PATH="$work:$PATH" CALLS="$work/calls" REGISTRY_HAS=yes GH_ATTESTED="$(attested "$digest")" \
    IMAGE=$image TAG=v1.2.3 DIGEST=sha256:$digest COMMIT_SHA=$sha REPOSITORY=kuutti-ry/kumpa-app \
    "$here/reuse-main-image.sh" ${step:+"$step"} >"$work/out" 2>&1 || code=$?
  check "asked for neither step ('$step') it does nothing" \
    '[ "$code" -eq 1 ] && grep -q "^::error::reuse-main-image.sh check, or reuse-main-image.sh retag" "$work/out" && [ ! -s "$work/calls" ]'
done

# attested-digest.sh alone, as deploy-check.sh asks it too: the digest on
# stdout and nothing else, a refusal on stderr.
code=0
PATH="$work:$PATH" CALLS="$work/calls" GH_ATTESTED="$(attested "$digest")" IMAGE=$image COMMIT_SHA=$sha REPOSITORY=kuutti-ry/kumpa-app \
  "$here/attested-digest.sh" >"$work/out" 2>"$work/err" || code=$?
check "attested-digest.sh prints the digest and nothing else" '[ "$code" -eq 0 ] && [ "$(cat "$work/out")" = "$digest" ] && [ ! -s "$work/err" ]'
code=0
PATH="$work:$PATH" CALLS="$work/calls" GH_ATTESTED="" IMAGE=$image COMMIT_SHA=$sha REPOSITORY=kuutti-ry/kumpa-app \
  "$here/attested-digest.sh" >"$work/out" 2>"$work/err" || code=$?
check "and prints nothing when it refuses: the reason goes to stderr" \
  '[ "$code" -eq 1 ] && [ ! -s "$work/out" ] && grep -q "^::error::no attestation says build.yml made" "$work/err"'
: >"$work/calls"
code=0
PATH="$work:$PATH" CALLS="$work/calls" GH_ATTESTED="$(attested "$digest")" IMAGE=$image COMMIT_SHA=0123456 REPOSITORY=kuutti-ry/kumpa-app \
  "$here/attested-digest.sh" >"$work/out" 2>"$work/err" || code=$?
check "and asks nothing for a commit that is not a full hash" \
  '[ "$code" -eq 1 ] && [ ! -s "$work/out" ] && [ ! -s "$work/calls" ] && grep -q "^::error::the commit must be a full hash" "$work/err"'
for missing in IMAGE COMMIT_SHA REPOSITORY; do
  : >"$work/calls"
  code=0
  PATH="$work:$PATH" CALLS="$work/calls" GH_ATTESTED="$(attested "$digest")" IMAGE=$image COMMIT_SHA=$sha REPOSITORY=kuutti-ry/kumpa-app \
    env -u "$missing" "$here/attested-digest.sh" >"$work/out" 2>&1 || code=$?
  check "attested-digest.sh without $missing stops, having asked nothing" '[ "$code" -ne 0 ] && grep -q "$missing" "$work/out" && [ ! -s "$work/calls" ]'
done

# The script's answer is half of a rule; the other half is the workflow's:
# which job asks, which job may write, and what each is handed. build.yml is
# read job by job: a job's own lines, from its name to the next job's.
build="$here/../workflows/build.yml"
job() { awk -v id="$1" '/^jobs:$/ { jobs = 1; next } jobs && $0 == "  " id ":" { on = 1; next } on && /^  [A-Za-z0-9_-]+:$/ { exit } on' "$build"; }
# How many lines of a job are exactly one of the lines given.
lines() {
  local id=$1 args=()
  shift
  for line in "$@"; do args+=(-e "$line"); done
  job "$id" | grep -c -x -F "${args[@]}" || true
}
# Where a line stands in build.yml: its number, or nothing a number matches
# when it is there twice or not at all. A line that is not there is for the
# check to say, so the search itself does not fail.
line() { { grep -n -- "$1" "$build" || true; } | cut -d: -f1; }
jobs_of_build=$(awk '/^jobs:$/ { jobs = 1; next } jobs && /^  [A-Za-z0-9_-]+:$/' "$build" | tr -d ' :' | tr '\n' ' ')
check "build.yml's jobs are the ones held here" \
  '[ "$jobs_of_build" = "image gate push rehearse attest deploy-staging admin-staging deploy-prod admin-prod release " ]'
# The events it runs for: a push the push job would run for is main's or a v
# tag's, and no other branch's.
triggers=$(awk '/^on:$/ { on = 1 } on && /^$/ { exit } on' "$build" | tr -s ' ' | tr '\n' ',')
check "build.yml runs for main, for v tags and for pull requests, and for no other push" \
  '[ "$triggers" = "on:, push:, branches: [main], tags: [\"v*\"], pull_request:," ]'

# Who may write the registry: no job a pull request starts, and no job that
# installs or builds.
check "packages: write is held by the push job and the attest job, and by no other" \
  '[ "$(grep -v "^ *#" "$build" | grep -c "packages: write")" -eq 2 ] && [ "$(lines push "      packages: write")" -eq 1 ] && [ "$(lines attest "      packages: write")" -eq 1 ]'
check "the push job runs for a push alone, main's or a tag's: never for a pull request" \
  '[ "$(lines push "    if: github.event_name == '"'push'"'")" -eq 1 ] && [ "$(job push | grep -c "^    if: ")" -eq 1 ]'
check "and so does the attest job" \
  '[ "$(lines attest "    if: github.event_name == '"'push'"' && needs.push.outputs.digest != '"''"'")" -eq 1 ]'
for id in image gate rehearse; do
  check "the $id job holds no scope of its own, no secret and no login" \
    '[ "$(job '"$id"' | grep -c -e "permissions:" -e "secrets\." -e "docker/login-action")" -eq 0 ]'
done
# The run's own token, which reads and no more with the workflow's contents:
# read. One step is handed it: a release tag's question of which image it
# takes, before anything of the commit is built or run.
check "the run's token is handed to the image job's check on a release tag, and to no other step of the three" \
  '[ "$(job image | grep -c -e "github\.token" -e "GITHUB_TOKEN" -e "GH_TOKEN")" -eq 1 ] && [ "$(job image | grep -A6 "^        if: startsWith(github.ref, '"'refs/tags/v'"')$" | grep -c -x -F -e "          GH_TOKEN: \${{ github.token }}" -e "        run: .github/scripts/reuse-main-image.sh check")" -eq 2 ] && [ "$(job gate | grep -c -e "github\.token" -e "_TOKEN")" -eq 0 ] && [ "$(job rehearse | grep -c -e "github\.token" -e "_TOKEN")" -eq 0 ]'
check "the registry is logged in to by the two jobs that may write it, and by no other" \
  '[ "$(grep -c "docker/login-action@" "$build")" -eq 2 ] && [ "$(job push | grep -c "docker/login-action@")" -eq 1 ] && [ "$(job attest | grep -c "docker/login-action@")" -eq 1 ]'
for id in push attest; do
  check "the $id job installs nothing and runs none of the checkout's dependencies on its runner" \
    '[ "$(job '"$id"' | grep -v "^ *#" | grep -c -E -e "\./\.github/actions/" -e "setup-node" -e "(^|[^A-Za-z0-9_-])(pnpm|npm|npx|yarn|corepack|node)([^A-Za-z0-9_-]|\$)")" -eq 0 ]'
  check "and builds nothing" '[ "$(job '"$id"' | grep -v "^ *#" | grep -c -e "build-push-action" -e "docker build" -e "buildx build")" -eq 0 ]'
done
check "the push job checks out the scripts it runs and nothing else of the commit" \
  '[ "$(lines push "          sparse-checkout: /.github/scripts/" "          sparse-checkout-cone-mode: false")" -eq 2 ] && [ "$(job push | grep -c "sparse-checkout")" -eq 2 ] && [ "$(job push | grep -c "actions/checkout@")" -eq 1 ]'
check "what it runs is the registry, the retag and the push, each a script of .github/scripts" \
  '[ "$(job push | grep "^        run: " | tr -s " " | sort | tr "\n" ",")" = " run: .github/scripts/local-registry.sh unpack \"\$RUNNER_TEMP/api-image/api-image.tar\" \"\$STORAGE\", run: .github/scripts/push-image.sh, run: .github/scripts/reuse-main-image.sh retag," ] && [ "$(job push | grep -c "^        run: |")" -eq 0 ]'
check "the actions it uses are the checkout, the artifact's download and the login, and no builder is started beside the credential: the image job's is the one builder" \
  '[ "$(job push | grep -v "^ *#" | grep -o "uses: [^@]*" | sort | tr "\n" ",")" = "uses: actions/checkout,uses: actions/download-artifact,uses: docker/login-action," ] && [ "$(job attest | grep -v "^ *#" | grep -o "uses: [^@]*" | sort | tr "\n" ",")" = "uses: actions/attest-build-provenance,uses: docker/login-action," ] && [ "$(grep -c "setup-buildx-action@" "$build")" -eq 1 ] && [ "$(job image | grep -c "setup-buildx-action@")" -eq 1 ]'

# The release gate: its install is the gate job's alone, and the push waits for it.
check "the release gate's install and its check are in the gate job, and nowhere else in build.yml" \
  '[ "$(grep -c -e "\./\.github/actions/pnpm" -e "pnpm i18n:check" "$build")" -eq 2 ] && [ "$(lines gate "      - uses: ./.github/actions/pnpm" "        run: pnpm i18n:check --release")" -eq 2 ]'
# In a variable: written into the check, a line with a comma between braces is
# taken apart by the shell.
on_a_release_tag='      RELEASE: ${{ startsWith(github.ref, '"'refs/tags/v'"') }}'
check "the gate checks on every release tag: its three steps run when the ref is a v tag" \
  '[ "$(lines gate "$on_a_release_tag")" -eq 1 ] && [ "$(lines gate "        if: env.RELEASE == '"'true'"'")" -eq 3 ] && [ "$(job gate | grep -c "^        if: ")" -eq 3 ] && [ "$(job gate | grep -c -e "^      - uses: " -e "^      - name: ")" -eq 3 ]'
check "and runs for every push, so the push job never waits for a job that was skipped" \
  '[ "$(lines gate "    if: github.event_name == '"'push'"'")" -eq 1 ]'
check "the push job waits for the image job and for the gate" '[ "$(lines push "    needs: [image, gate]")" -eq 1 ]'
check "no job of build.yml goes on after a job it waits for has failed or been skipped, and no step after one that failed: a refusal stays a refusal" \
  '! grep -v "^ *#" "$build" | grep -q -E -e "always\(\)" -e "cancelled\(\)" -e "failure\(\)" -e "success\(\)" -e "continue-on-error"'
for id in attest release; do
  check "the $id job waits for the push job, so a release the gate refuses reaches none of it" '[ "$(lines '"$id"' "    needs: push")" -eq 1 ]'
done
for id in deploy-staging deploy-prod; do
  check "the $id job waits for push and its attestation, so a release the gate refuses reaches none of it" '[ "$(lines '"$id"' "    needs: [push, attest]")" -eq 1 ]'
done

# Which image a release takes: asked by the image job, before and apart from the gate.
check "which image a release takes is asked in the image job, on every release tag, and is the step its answer is read from" \
  '[ "$(job image | grep -B8 "^        run: \.github/scripts/reuse-main-image\.sh check$" | grep -c -x -F -e "        id: reuse" -e "        if: startsWith(github.ref, '"'refs/tags/v'"')")" -eq 2 ] && [ "$(grep -c "reuse-main-image\.sh check" "$build")" -eq 1 ]'
check "the image job waits for nobody, so a rehearsal tag, which the gate stops, asks it too" '[ "$(job image | grep -c "^    needs:")" -eq 0 ]'
check "what the image job answers with is not called a digest: reused, main's digest, and the digest it tested" \
  '[ "$(lines image "      reused: \${{ steps.reuse.outputs.reused }}" "      mains: \${{ steps.reuse.outputs.digest }}" "      tested: \${{ steps.build.outputs.digest }}")" -eq 3 ] && [ "$(job image | grep -c "^      digest:")" -eq 0 ]'
check "and only the push job and its rehearsal read it" \
  '[ "$(grep -c "needs\.image\.outputs\." "$build")" -eq "$(($(job push | grep -c "needs\.image\.outputs\.") + $(job rehearse | grep -c "needs\.image\.outputs\.")))" ]'

# What the push job hands on.
check "the push job answers with the digest it pushed, or the one the image job verified once the retag has succeeded: none for a release the gate refused" \
  '[ "$(lines push "      digest: \${{ steps.push.outputs.digest || (steps.retag.outcome == '"'success'"' && needs.image.outputs.mains) || '"''"' }}")" -eq 1 ]'
check "and reads no digest back from a tag: build.yml asks the registry nothing itself" '! grep -q "imagetools" "$build"'
check "the retag runs only over an image the check took, is handed the check's digest, and is the step the job's answer waits for" \
  '[ "$(job push | grep -B6 "^        run: \.github/scripts/reuse-main-image\.sh retag$" | grep -c -x -F -e "        id: retag" -e "        if: needs.image.outputs.reused == '"'true'"'" -e "          DIGEST: \${{ needs.image.outputs.mains }}")" -eq 3 ]'
check "the push is the step the digest is read from, does not run over a reused image, and is handed the digest that was tested, the ref and the commit" \
  '[ "$(job push | grep -B8 "^        run: \.github/scripts/push-image\.sh$" | grep -c -x -F -e "        id: push" -e "        if: needs.image.outputs.reused != '"'true'"'" -e "          SOURCE: \${{ env.LOCAL_IMAGE }}" -e "          DIGEST: \${{ needs.image.outputs.tested }}" -e "          REF: \${{ github.ref }}" -e "          COMMIT_SHA: \${{ github.sha }}")" -eq 6 ]'
check "the push job names no image itself: IMAGE is GHCR's, from the workflow, and the names are push-image.sh's" \
  '[ "$(job push | grep -c -e "IMAGE:" -e "tags:" -e " -t ")" -eq 0 ] && [ "$(grep -c -x "  IMAGE: ghcr.io/kuutti-ry/kuutti-api" "$build")" -eq 1 ]'
login=$(line '^      - name: Log in to GHCR$')
unpack='        run: .github/scripts/local-registry.sh unpack "$RUNNER_TEMP/api-image/api-image.tar" "$STORAGE"'
unpacks=$(job push | grep -c -x -F "$unpack")
served=$({ grep -n -x -F "$unpack" "$build" || true; } | head -1 | cut -d: -f1)
retags=$(line '^        run: \.github/scripts/reuse-main-image\.sh retag$')
pushes=$({ grep -n -x -F '        run: .github/scripts/push-image.sh' "$build" || true; } | head -1 | cut -d: -f1)
check "the registry login is the last thing before the write: after the image job's registry is served again, before the retag and the push" \
  '[[ "$login" =~ ^[0-9]+$ && "$served" =~ ^[0-9]+$ && "$retags" =~ ^[0-9]+$ && "$pushes" =~ ^[0-9]+$ ]] && [ "$unpacks" -eq 1 ] && [ "$served" -lt "$login" ] && [ "$login" -lt "$retags" ] && [ "$login" -lt "$pushes" ]'
check "staging, production and the release are each handed the image by the push job's digest" \
  '[ "$(grep -c "^      image: ghcr\.io/kuutti-ry/kuutti-api@\${{ needs\.push\.outputs\.digest }}$" "$build")" -eq 3 ]'
check "and no job of build.yml is handed an image any other way" \
  '[ "$(grep -c "^      image: " "$build")" -eq 3 ]'
check "what the attest job signs is that digest" \
  '[ "$(grep -c "^          subject-digest: " "$build")" -eq 1 ] && grep -q "^          subject-digest: \${{ needs\.push\.outputs\.digest }}$" "$build"'

# The image that is pushed is the image that was smoke-tested: built once,
# run from the registry it was built into, and that registry's storage is
# what the push job is handed.
build_step=$(line '^        uses: docker/build-push-action@')
pulled=$(line '^          docker pull --quiet "\$LOCAL_IMAGE@\$DIGEST"$')
healthy=$(line '^      - name: Image starts, migrates, and answers /health with db ok$')
packed=$(line '^        run: \.github/scripts/local-registry\.sh pack "\$RUNNER_TEMP/api-image\.tar"$')
uploaded=$(line '^      - uses: actions/upload-artifact@')
check "the image is built once, in the image job, into the runner's own registry: nothing is loaded, and nothing is built a second time" \
  '[ "$(grep -c "build-push-action@" "$build")" -eq 1 ] && [ "$(lines image "          push: true" "          tags: \${{ env.LOCAL_IMAGE }}:ci" "        id: build")" -eq 3 ] && ! grep -q "load: true" "$build" && [ "$(grep -c -x "  LOCAL_IMAGE: localhost:5000/kuutti-api" "$build")" -eq 1 ]'
check "the smoke test runs the image the build's digest names, pulled from that registry" \
  '[ "$(job image | grep -A5 "^      - name: The image as a registry hands it out$" | grep -c -x -F -e "          DIGEST: \${{ steps.build.outputs.digest }}" -e "          docker pull --quiet \"\$LOCAL_IMAGE@\$DIGEST\"")" -eq 2 ] && [ "$(lines image "          docker tag \"\$LOCAL_IMAGE@\$DIGEST\" kuutti-api:ci")" -eq 1 ] && [ "$(job image | grep -c "kuutti-api:ci")" -eq 3 ]'
check "the registry's storage is packed after the smoke test, and uploaded after that" \
  '[[ "$build_step" =~ ^[0-9]+$ && "$pulled" =~ ^[0-9]+$ && "$healthy" =~ ^[0-9]+$ && "$packed" =~ ^[0-9]+$ && "$uploaded" =~ ^[0-9]+$ ]] && [ "$build_step" -lt "$pulled" ] && [ "$pulled" -lt "$healthy" ] && [ "$healthy" -lt "$packed" ] && [ "$packed" -lt "$uploaded" ]'
check "one artifact, which the push job and the rehearsal fetch by its name, into a folder of its own" \
  '[ "$(grep -c "^          name: api-image$" "$build")" -eq 3 ] && [ "$(lines image "          name: api-image" "          path: \${{ runner.temp }}/api-image.tar" "          if-no-files-found: error")" -eq 3 ] && [ "$(lines push "          name: api-image" "          path: \${{ runner.temp }}/api-image")" -eq 2 ] && [ "$(lines rehearse "          name: api-image" "          path: \${{ runner.temp }}/api-image")" -eq 2 ]'
# An artifact is the run's, and any job of the run can replace it, the gate's
# install among them; a job's output is that job's alone.
check "the file's SHA-256 is the image job's answer, from the step that packs it" \
  '[ "$(lines image "      storage: \${{ steps.pack.outputs.sha256 }}")" -eq 1 ] && [ "$(job image | grep -B3 "^        run: \.github/scripts/local-registry\.sh pack " | grep -c -x "        id: pack")" -eq 1 ]'
check "and the push job and the rehearsal open the file only by that hash: no unpack without it" \
  '[ "$(grep -c "local-registry\.sh unpack" "$build")" -eq 2 ] && [ "$(grep -c -x -F "$unpack" "$build")" -eq 2 ] && [ "$(lines push "          STORAGE: \${{ needs.image.outputs.storage }}")" -eq 1 ] && [ "$(lines rehearse "          STORAGE: \${{ needs.image.outputs.storage }}")" -eq 1 ] && [ "$(grep -c "STORAGE:" "$build")" -eq 2 ]'
check "a release of main's image builds, tests and uploads nothing: each of the eight steps after the check is skipped over a reused image" \
  '[ "$(job image | grep -c -x -F "        if: steps.reuse.outputs.reused != '"'true'"'")" -eq 8 ] && [ "$(job image | grep -c "^      - ")" -eq 12 ]'

# The rehearsal: the push job's steps where a pull request can run them.
check "the rehearsal runs for a pull request alone, after the image job" \
  '[ "$(lines rehearse "    if: github.event_name == '"'pull_request'"'" "    needs: image")" -eq 2 ]'
check "it pushes as main's image is pushed, by the digest that was tested, into a registry of the runner's own, and pulls it back by that digest" \
  '[ "$(lines rehearse "          IMAGE: localhost:5001/kuutti-api" "          SOURCE: \${{ env.LOCAL_IMAGE }}" "          DIGEST: \${{ needs.image.outputs.tested }}" "          REF: refs/heads/main" "          REGISTRY_PORT: 5001" "          .github/scripts/push-image.sh" "          docker pull --quiet \"\$IMAGE@\$DIGEST\"")" -eq 7 ]'
check "and names GHCR nowhere" '[ "$(job rehearse | grep -v "^ *#" | grep -c -e "ghcr" -e "env\.IMAGE")" -eq 0 ]'
check "it uses what the push job uses, the login apart, so a change to either is tried here" \
  '[ "$(job rehearse | grep -v "^ *#" | grep -o "uses: [^ ]*" | sort | tr "\n" ",")" = "$(job push | grep -v "^ *#" | grep -o "uses: [^ ]*" | grep -v "docker/login-action@" | sort | tr "\n" ",")" ]'

if [ "$failed" -gt 0 ]; then
  echo "$failed failed"
  exit 1
fi
echo "reuse-main-image.sh decides as it says"
