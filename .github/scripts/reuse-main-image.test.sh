#!/usr/bin/env bash
# What reuse-main-image.sh decides for a release tag, against a docker and a gh
# that answer from this file and reach nobody. Its check: that only a commit
# main never built is built, that main's image is taken only on build.yml's
# attestation from main at that commit, that any other image, or none while
# main built the commit, stops the release, and that the check itself writes
# nothing. Its retag: by the digest it is handed and never by a tag. The gh
# stand-in runs the scripts' own jq filters over GitHub's shapes, so a filter
# that reads the wrong field fails here. Then build.yml's half: the check
# stands before the release gate and the retag after it, every job handed an
# image is handed a digest, and the commit's tag is main's alone. Run by the
# workflows job of ci.yml.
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

# The script's answer is half of a rule; the other half is the workflow's: what
# build.yml hands on is the digest this run pushed or the one the script
# verified, and every job that is handed an image is handed that digest.
build="$here/../workflows/build.yml"
check "build.yml's image job answers with the digest it pushed, or the one it verified once the retag has succeeded: none for a release the gate refused" \
  'grep -q -x -F "      digest: \${{ steps.push.outputs.digest || (steps.retag.outcome == '"'success'"' && steps.reuse.outputs.digest) || '"''"' }}" "$build"'
check "and reads no digest back from a tag" '! grep -q "imagetools" "$build"'
# Where a line of build.yml stands: its number, or nothing a number matches
# when it is there twice or not at all.
line() { grep -n -- "$1" "$build" | cut -d: -f1; }
asks=$(line '^        run: \.github/scripts/reuse-main-image\.sh check$')
install=$(line '^      - uses: \./\.github/actions/pnpm$')
gate=$(line '^        run: pnpm i18n:check --release$')
login=$(line '^      - name: Log in to GHCR$')
retags=$(line '^        run: \.github/scripts/reuse-main-image\.sh retag$')
check "which image a release takes is asked before the release gate, so a rehearsal tag asks it too" \
  '[[ "$asks" =~ ^[0-9]+$ && "$gate" =~ ^[0-9]+$ ]] && [ "$asks" -lt "$gate" ]'
check "and before the gate's install, so nothing the tag's dependencies run has a say in the answer" \
  '[[ "$install" =~ ^[0-9]+$ ]] && [ "$asks" -lt "$install" ] && [ "$install" -lt "$gate" ]'
check "no step of build.yml goes on after it fails: a refusal stays a refusal" '! grep -q "continue-on-error" "$build"'
check "the registry login comes after the gate, so the check holds no login, and the retag after both" \
  '[[ "$login" =~ ^[0-9]+$ && "$retags" =~ ^[0-9]+$ ]] && [ "$gate" -lt "$login" ] && [ "$login" -lt "$retags" ]'
check "the check is the step the digest is read from, on every release tag" \
  '[ "$(grep -B8 "^        run: \.github/scripts/reuse-main-image\.sh check$" "$build" | grep -c -F -e "        id: reuse" -e "        if: startsWith(github.ref, '"'refs/tags/v'"')")" -eq 2 ]'
check "the retag runs only over an image the check took, is handed the check's digest, and is the step the job's answer waits for" \
  '[ "$(grep -B6 "^        run: \.github/scripts/reuse-main-image\.sh retag$" "$build" | grep -c -x -F -e "        id: retag" -e "        if: steps.reuse.outputs.reused == '"'true'"'" -e "          DIGEST: \${{ steps.reuse.outputs.digest }}")" -eq 3 ]'
check "staging, production and the release are each handed the image by that digest" \
  '[ "$(grep -c "^      image: ghcr\.io/kuutti-ry/kuutti-api@\${{ needs\.image\.outputs\.digest }}$" "$build")" -eq 3 ]'
check "and no job of build.yml is handed an image any other way" \
  '[ "$(grep -c "^      image: " "$build")" -eq 3 ]'
check "what the attest job signs is that digest" \
  '[ "$(grep -c "^          subject-digest: " "$build")" -eq 1 ] && grep -q "^          subject-digest: \${{ needs\.image\.outputs\.digest }}$" "$build"'
check "the push is the step the digest is read from, and it does not run over a reused image" \
  '[ "$(grep -A2 "^      - name: Push with provenance and SBOM$" "$build" | grep -c -F -e "        id: push" -e "        if: github.event_name == '"'push'"' && steps.reuse.outputs.reused != '"'true'"'")" -eq 2 ]'
check "a tag's own build does not take the commit's tag, which is main's name for its image" \
  'grep -q -F "            type=sha,prefix=,format=long,enable=\${{ !startsWith(github.ref, '"'refs/tags/'"') }}" "$build" && [ "$(grep -c "type=sha" "$build")" -eq 1 ]'
check "nor latest, which the metadata action would add for a tag" \
  '[ "$(grep -A1 -x -F "          flavor: |" "$build" | grep -c -x -F "            latest=false")" -eq 1 ]'

if [ "$failed" -gt 0 ]; then
  echo "$failed failed"
  exit 1
fi
echo "reuse-main-image.sh decides as it says"
