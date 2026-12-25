#!/usr/bin/env bash
# What push-image.sh pushes and under which names, and what local-registry.sh
# starts, packs and unpacks, against a docker and a curl that answer from this
# file and reach nobody. The push: main's image under the commit's hash and
# `main`, a release tag's own under that tag alone, nothing of any other ref,
# always from the digest it is handed, and a digest handed on only once the
# registry holds it. The registry: the image by its digest, on the loopback
# alone, as the runner's user, stopped before its storage is packed, and the
# storage the same after the trip through one file, which is opened only if
# it has the SHA-256 it was packed with. build.yml's image job and
# its push rehearsal run both scripts against a real registry on every pull
# request; this holds the refusals and the names, which a run does not show.
# Run by the workflows job of ci.yml.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

image=ghcr.io/kuutti-ry/kuutti-api
source_image=localhost:5000/kuutti-api
sha=0123456789abcdef0123456789abcdef01234567
digest=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa

# The stand-ins. Each writes its call to calls, under its own name. docker
# copies an image unless REGISTRY_REFUSES, and finds a digest in the registry
# unless REGISTRY_LACKS; it starts, stops and removes a container, and prints
# one's logs. curl gets an answer from the registry on its ANSWERS_AT-th call,
# and none before. sleep does not wait. tar is the real one, written down.
mkdir "$work/bin"
real_tar=$(command -v tar)
cat >"$work/bin/docker" <<'STANDIN'
#!/usr/bin/env bash
set -euo pipefail
echo "docker $*" >>"$CALLS"
case "$1 ${2:-} ${3:-}" in
  "buildx imagetools create")
    if [ -n "${REGISTRY_REFUSES:-}" ]; then echo "ERROR: denied: permission_denied: write_package" >&2; exit 1; fi
    ;;
  "buildx imagetools inspect")
    if [ -n "${REGISTRY_LACKS:-}" ]; then echo "ERROR: $4: not found" >&2; exit 1; fi
    echo "Name: $4"
    ;;
  "run -d "*) echo 0f0f0f0f0f0f ;;
  "stop "* | "rm "*) echo "$2" ;;
  "logs "*) echo "the registry's own last words" ;;
  *) echo "the stand-in has no answer for: docker $*" >&2; exit 2 ;;
esac
STANDIN
cat >"$work/bin/curl" <<'STANDIN'
#!/usr/bin/env bash
set -euo pipefail
echo "curl $*" >>"$CALLS"
[ "$(grep -c '^curl ' "$CALLS")" -ge "${ANSWERS_AT:-1}" ]
STANDIN
cat >"$work/bin/sleep" <<'STANDIN'
#!/usr/bin/env bash
echo "sleep $*" >>"$CALLS"
STANDIN
cat >"$work/bin/tar" <<STANDIN
#!/usr/bin/env bash
echo "tar \$*" >>"\$CALLS"
exec "$real_tar" "\$@"
STANDIN
chmod +x "$work/bin/"*

failed=0
check() {
  if eval "$2"; then echo "ok - $1"; else echo "not ok - $1"; sed 's/^/    /' "$work/out"; failed=$((failed + 1)); fi
}

# One push, as build.yml's push job makes it. The defaults are main's; a case
# names what it changes.
REF=refs/heads/main
COMMIT=$sha
DIGEST=sha256:$digest
REGISTRY_REFUSES=""
REGISTRY_LACKS=""
push_run() {
  : >"$work/calls" >"$work/output"
  code=0
  PATH="$work/bin:$PATH" CALLS="$work/calls" REGISTRY_REFUSES="$REGISTRY_REFUSES" REGISTRY_LACKS="$REGISTRY_LACKS" \
    IMAGE=$image SOURCE=$source_image DIGEST="$DIGEST" REF="$REF" COMMIT_SHA="$COMMIT" \
    GITHUB_OUTPUT="$work/output" \
    "$here/push-image.sh" >"$work/out" 2>&1 || code=$?
}
# Nothing pushed: the job fails, says why, hands no digest on, and the
# registry was never asked.
not_pushed() { [ "$code" -eq 1 ] && grep -q "^::error::.*$1" "$work/out" && [ ! -s "$work/output" ] && [ ! -s "$work/calls" ]; }

push_run
check "main's image is copied from the digest it is handed, under the commit's hash and main, then asked for by that digest" \
  '[ "$code" -eq 0 ] && [ "$(cat "$work/calls")" = "docker buildx imagetools create -t $image:$sha -t $image:main $source_image@sha256:$digest
docker buildx imagetools inspect $image@sha256:$digest" ]'
check "the digest it hands on is the one it was handed" '[ "$(cat "$work/output")" = "digest=sha256:$digest" ]'
check "and it says what it pushed, and as what" \
  '[ "$(tail -1 "$work/out")" = "pushed $source_image@sha256:$digest as $image:$sha $image:main" ]'

REF=refs/tags/v1.2.3 push_run
check "a release tag's own image goes under its release tag alone: not the commit's tag, which is main's, nor main, nor latest" \
  '[ "$code" -eq 0 ] && [ "$(head -1 "$work/calls")" = "docker buildx imagetools create -t $image:v1.2.3 $source_image@sha256:$digest" ] && [ "$(cat "$work/output")" = "digest=sha256:$digest" ]'

REF=refs/tags/v0.147.1-rehearsal.1 push_run
check "the tag is the one the release carries" \
  '[ "$(head -1 "$work/calls")" = "docker buildx imagetools create -t $image:v0.147.1-rehearsal.1 $source_image@sha256:$digest" ]'

longest=v$(printf 'a%.0s' $(seq 1 127))
REF=refs/tags/$longest push_run
check "a tag as long as a registry takes, 128 characters, is pushed" \
  '[ "$code" -eq 0 ] && [ "$(head -1 "$work/calls")" = "docker buildx imagetools create -t $image:$longest $source_image@sha256:$digest" ]'
REF=refs/tags/${longest}a push_run
check "and one character longer is refused" 'not_pushed "is not a name an image can carry"'

for tag in "v1.2.3+build" "v1.2.3 -t $image:main" "v1/2" 'v1.2.3$(id)' "v1:2"; do
  REF=refs/tags/$tag push_run
  check "a release tag a registry does not take ($tag) is refused" 'not_pushed "is not a name an image can carry"'
done

for ref in refs/pull/829/merge refs/heads/ci/25-registry-write refs/heads/mainline refs/heads/main/x refs/heads/Main main refs/tags/1.2.3 refs/tags/release-1 "refs/heads/main -t $image:latest"; do
  REF=$ref push_run
  check "nothing of $ref is pushed" 'not_pushed "main.s image and a release tag.s own are pushed, and nothing of "'
done

for name in "$sha" main latest v1.2.2 "$digest" "sha256:${digest:0:63}" "sha256:${digest}a" "sha256:${digest//a/A}" "sha512:$digest" "sha256:$digest -t $image:main"; do
  DIGEST=$name push_run
  check "a name that is not a digest ($name) is not pushed from" 'not_pushed "an image is pushed by the digest that was tested, not from "'
done

for commit in 0123456 "${sha}0" "${sha//a/A}" "$sha; echo owned"; do
  COMMIT=$commit push_run
  check "a commit that is not a full hash ($commit) names no image" 'not_pushed "the commit must be a full hash"'
done

REGISTRY_REFUSES=yes push_run
check "a push the registry refuses fails the job with docker's words, and hands no digest on" \
  '[ "$code" -ne 0 ] && grep -q "permission_denied" "$work/out" && [ ! -s "$work/output" ] && ! grep -q "^pushed" "$work/out" && ! grep -q "imagetools inspect" "$work/calls"'

REGISTRY_LACKS=yes push_run
check "a registry that does not hold the digest after the push fails the job, and hands no digest on" \
  '[ "$code" -eq 1 ] && grep -q "^::error::$image does not hold sha256:$digest after the push" "$work/out" && [ ! -s "$work/output" ] && ! grep -q "^pushed" "$work/out"'

for missing in IMAGE SOURCE DIGEST REF COMMIT_SHA; do
  : >"$work/calls"
  code=0
  PATH="$work/bin:$PATH" CALLS="$work/calls" IMAGE=$image SOURCE=$source_image DIGEST=sha256:$digest REF=refs/heads/main COMMIT_SHA=$sha \
    env -u "$missing" "$here/push-image.sh" >"$work/out" 2>&1 || code=$?
  check "the push without $missing stops, having asked nothing" '[ "$code" -ne 0 ] && grep -q "$missing" "$work/out" && [ ! -s "$work/calls" ]'
done

DIGEST="" push_run
check "an image job that answered no digest leaves nothing to push" '[ "$code" -ne 0 ] && grep -q "DIGEST" "$work/out" && [ ! -s "$work/calls" ]'

# Outside a workflow there is no output file: the answer is the last line.
code=0
PATH="$work/bin:$PATH" CALLS="$work/calls" IMAGE=$image SOURCE=$source_image DIGEST=sha256:$digest REF=refs/heads/main COMMIT_SHA=$sha \
  env -u GITHUB_OUTPUT "$here/push-image.sh" >"$work/out" 2>&1 || code=$?
check "without a workflow's file it still pushes" '[ "$code" -eq 0 ] && grep -q "^pushed $source_image@sha256:$digest as " "$work/out"'

# local-registry.sh. One run in a runner's temporary folder of its own.
temp="$work/runner temp"
PORT=""
DIR=""
ANSWERS_AT=1
registry_run() {
  : >"$work/calls"
  : >"$work/output"
  code=0
  local said=()
  if [ -n "$PORT" ]; then said+=("REGISTRY_PORT=$PORT"); fi
  if [ -n "$DIR" ]; then said+=("REGISTRY_DIR=$DIR"); fi
  PATH="$work/bin:$PATH" CALLS="$work/calls" ANSWERS_AT="$ANSWERS_AT" RUNNER_TEMP="$temp" GITHUB_OUTPUT="$work/output" \
    env ${said[@]+"${said[@]}"} "$here/local-registry.sh" "$@" >"$work/out" 2>&1 || code=$?
}
me="$(id -u):$(id -g)"
pinned='registry:[0-9]+\.[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}'

rm -rf "$temp"
registry_run start
check "the registry is started on the loopback alone, as the runner's user, over a directory of the runner's temporary folder" \
  '[ "$code" -eq 0 ] && grep -q -x -E "docker run -d --name local-registry-5000 --user $me -p 127\.0\.0\.1:5000:5000 -v $temp/registry-5000:/var/lib/registry -e OTEL_TRACES_EXPORTER=none $pinned" "$work/calls"'
check "its image is named by a version and a digest, never by a tag alone" \
  '[ "$(grep -c -E "^REGISTRY_IMAGE=$pinned\$" "$here/local-registry.sh")" -eq 1 ]'
check "the storage is made if it is not there" '[ -d "$temp/registry-5000" ]'
check "it is asked once, answers, and nothing waits" \
  '[ "$(grep -c "^curl " "$work/calls")" -eq 1 ] && grep -q -x "curl -fs -o /dev/null http://127.0.0.1:5000/v2/" "$work/calls" && ! grep -q "^sleep" "$work/calls" && [ "$(tail -1 "$work/out")" = "a registry serves $temp/registry-5000 at localhost:5000" ]'

PORT=5001 registry_run start
check "a second registry has a port, a name and a directory of its own" \
  'grep -q -E "^docker run -d --name local-registry-5001 --user $me -p 127\.0\.0\.1:5001:5000 -v $temp/registry-5001:/var/lib/registry " "$work/calls" && grep -q -x "curl -fs -o /dev/null http://127.0.0.1:5001/v2/" "$work/calls"'

DIR="$work/elsewhere" registry_run start
check "REGISTRY_DIR says where the storage is" 'grep -q -- " -v $work/elsewhere:/var/lib/registry " "$work/calls" && [ -d "$work/elsewhere" ]'

ANSWERS_AT=3 registry_run start
check "a registry that answers on the third try is waited for" \
  '[ "$code" -eq 0 ] && [ "$(grep -c "^curl " "$work/calls")" -eq 3 ] && [ "$(grep -c "^sleep 1$" "$work/calls")" -eq 2 ]'

ANSWERS_AT=30 registry_run start
check "and one that answers on the thirtieth" '[ "$code" -eq 0 ] && [ "$(grep -c "^curl " "$work/calls")" -eq 30 ]'

ANSWERS_AT=31 registry_run start
check "a registry that does not answer in thirty tries fails the job, with its own logs" \
  '[ "$code" -eq 1 ] && [ "$(grep -c "^curl " "$work/calls")" -eq 30 ] && grep -q -x "docker logs local-registry-5000" "$work/calls" && grep -q "the registry.s own last words" "$work/out" && grep -q "^::error::the registry at localhost:5000 did not answer" "$work/out"'

for port in "5000; id" 5000a "" " "; do
  PORT=$port registry_run start
  if [ -z "$port" ]; then
    check "no port said is 5000" '[ "$code" -eq 0 ] && grep -q -- "--name local-registry-5000 " "$work/calls"'
  else
    check "a port that is not a number ($port) starts nothing" '[ "$code" -eq 1 ] && grep -q "^::error::the registry.s port is a number" "$work/out" && [ ! -s "$work/calls" ]'
  fi
done

# The trip through one file: packed in one runner's folder, unpacked in
# another's, the same files with the same bytes.
rm -rf "$temp"
mkdir -p "$temp/registry-5000/docker/registry/v2/blobs/sha256/aa/$digest" "$temp/registry-5000/docker/registry/v2/repositories/kuutti-api/_uploads"
printf 'the bytes of a layer\n' >"$temp/registry-5000/docker/registry/v2/blobs/sha256/aa/$digest/data"
registry_run pack "$work/api-image.tar"
check "packing stops the registry and removes it before its storage is read" \
  '[ "$code" -eq 0 ] && [ "$(cut -d" " -f1-2 "$work/calls" | tr "\n" ",")" = "docker stop,docker rm,tar -C," ] && grep -q -x "docker stop local-registry-5000" "$work/calls" && [ -s "$work/api-image.tar" ]'
packed=$(sha256sum "$work/api-image.tar" | cut -d" " -f1)
check "and answers with the file's SHA-256, the one line of its output" '[ "$(cat "$work/output")" = "sha256=$packed" ] && [ "${#packed}" -eq 64 ]'

# The file travels as an artifact, which another job of the run can replace;
# the hash travels as the image job's output. Only the file that has the hash
# is opened, and a refusal comes before anything is read out of it.
first=$temp
temp="$work/another runner"
registry_run unpack "$work/api-image.tar" "$packed"
check "unpacking puts the storage back, a blob with its bytes and an empty directory too, and then serves it" \
  '[ "$code" -eq 0 ] && diff -r "$first/registry-5000" "$temp/registry-5000" >/dev/null && [ -d "$temp/registry-5000/docker/registry/v2/repositories/kuutti-api/_uploads" ] && [ "$(cut -d" " -f1-2 "$work/calls" | tr "\n" ",")" = "tar -C,docker run,curl -fs," ]'

temp="$work/a third runner"
cp "$work/api-image.tar" "$work/replaced.tar"
printf 'x' >>"$work/replaced.tar"
registry_run unpack "$work/replaced.tar" "$packed"
check "a file that is not the one that was packed is not opened: nothing is read out of it and nothing is served" \
  '[ "$code" -eq 1 ] && grep -q "^::error::.*replaced.tar is not the file the image job packed: its SHA-256 is $(sha256sum "$work/replaced.tar" | cut -d" " -f1), not $packed$" "$work/out" && [ ! -s "$work/calls" ] && [ ! -e "$temp" ]'
registry_run unpack "$work/api-image.tar" "$(printf %064d 0)"
check "nor is the packed file under another hash" '[ "$code" -eq 1 ] && grep -q "is not the file the image job packed" "$work/out" && [ ! -s "$work/calls" ] && [ ! -e "$temp" ]'
upper=$(printf %s "$packed" | tr 'a-f' 'A-F')
for said in "" "${packed%?}" "${packed}0" "sha256:$packed" "$upper" "$packed x"; do
  registry_run unpack "$work/api-image.tar" ${said:+"$said"}
  check "without the hash as the image job writes it ('${said:0:14}', ${#said} long) nothing is opened" \
    '[ "$code" -eq 1 ] && grep -q "^::error::the storage is opened by the SHA-256 the image job packed it with" "$work/out" && [ ! -s "$work/calls" ] && [ ! -e "$temp" ]'
done

registry_run unpack "$work/no-such.tar" "$packed"
check "a file that is not there is not unpacked, and nothing is served" '[ "$code" -ne 0 ] && [ ! -s "$work/calls" ] && [ ! -e "$temp" ]'

# Outside a workflow there is no output file: the hash is in what it prints.
temp=$first
: >"$work/calls"
code=0
PATH="$work/bin:$PATH" CALLS="$work/calls" RUNNER_TEMP="$temp" env -u GITHUB_OUTPUT "$here/local-registry.sh" pack "$work/again.tar" >"$work/out" 2>&1 || code=$?
check "without a workflow's file it still packs, and says the hash" '[ "$code" -eq 0 ] && grep -q "sha256 $(sha256sum "$work/again.tar" | cut -d" " -f1)$" "$work/out"'

for step in pack unpack; do
  registry_run "$step"
  check "$step without a file does nothing" '[ "$code" -ne 0 ] && grep -q "the file" "$work/out" && [ ! -s "$work/calls" ]'
done

for step in "" stop serve --help; do
  registry_run ${step:+"$step"}
  check "asked for none of its steps ('$step') it does nothing" \
    '[ "$code" -eq 1 ] && grep -q "^::error::local-registry.sh start, pack <file> or unpack <file> <sha256>; not " "$work/out" && [ ! -s "$work/calls" ]'
done

: >"$work/calls"
code=0
PATH="$work/bin:$PATH" CALLS="$work/calls" env -u RUNNER_TEMP -u REGISTRY_DIR "$here/local-registry.sh" start >"$work/out" 2>&1 || code=$?
check "with no folder to keep its storage in, it starts nothing" '[ "$code" -ne 0 ] && grep -q "RUNNER_TEMP" "$work/out" && [ ! -s "$work/calls" ]'

if [ "$failed" -gt 0 ]; then
  echo "$failed failed"
  exit 1
fi
echo "push-image.sh and local-registry.sh do as they say"
