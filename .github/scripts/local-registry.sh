#!/usr/bin/env bash
# A registry on the runner's loopback, where build.yml keeps the API image
# between its build and its push. The job that builds the image and runs it
# holds no right to write GHCR, and the job that holds that right builds
# nothing (docs/architecture/delivery.md, part 2). So the build pushes to this
# registry, the smoke test pulls from it, and its storage travels to the push
# job as one file, where a registry started over it hands GHCR the same bytes
# under the digest that was tested (push-image.sh).
#
#   local-registry.sh start                   serve its storage, made if it is not there
#   local-registry.sh pack <file>             stop it, and put its storage in one file
#   local-registry.sh unpack <file> <sha256>  the storage out of that file, and serve it
#
# pack answers with the file's SHA-256, and unpack opens only a file that has
# it: the file travels as an artifact of the run, which any job of the run can
# replace, and the hash travels as the image job's output, which only that job
# writes. So what the push job opens is what the image job packed.
#
# It listens on 127.0.0.1 alone, REGISTRY_PORT or 5000, and runs as the
# runner's own user, so the storage is the runner's to read and to pack: a
# directory to a port in the runner's temporary folder, or REGISTRY_DIR.
# Docker and BuildKit both speak plain HTTP to a registry on localhost.
# build.yml's image job and its push rehearsal run every line of this on each
# pull request; push-image.test.sh holds what a run cannot show.
set -euo pipefail

# The registry of the distribution project, as Docker's official image, by the
# digest of its multi-platform index: the push job holds packages: write while
# it runs. Nothing bumps it; move it by hand, with
# `docker buildx imagetools inspect registry:<version>`, and the pull
# request's image job and push rehearsal then try the new one.
REGISTRY_IMAGE=registry:3.1.5@sha256:b16f50434f3fc0f545c4b340b166b0d80f229c027859729bff1407396d006586

refuse() {
  echo "::error::$1"
  exit 1
}

port=${REGISTRY_PORT:-5000}
[[ "$port" =~ ^[0-9]+$ ]] || refuse "the registry's port is a number, not $port"
name=local-registry-$port
: "${REGISTRY_DIR:=${RUNNER_TEMP:?}/registry-$port}"

start() {
  mkdir -p "$REGISTRY_DIR"
  # OTEL_TRACES_EXPORTER: the image exports traces to a collector on localhost
  # unless told not to, and logs every failure to find one.
  docker run -d --name "$name" --user "$(id -u):$(id -g)" \
    -p "127.0.0.1:$port:5000" -v "$REGISTRY_DIR:/var/lib/registry" \
    -e OTEL_TRACES_EXPORTER=none "$REGISTRY_IMAGE" >/dev/null
  for _ in $(seq 1 30); do
    if curl -fs -o /dev/null "http://127.0.0.1:$port/v2/"; then
      echo "a registry serves $REGISTRY_DIR at localhost:$port"
      return
    fi
    sleep 1
  done
  docker logs "$name" >&2 || true
  refuse "the registry at localhost:$port did not answer"
}

pack() {
  : "${1:?the file to pack the storage into}"
  # Stopped first, so nothing is written while it is read.
  docker stop "$name" >/dev/null
  docker rm "$name" >/dev/null
  tar -C "$REGISTRY_DIR" -cf "$1" .
  local sum
  sum=$(sha256sum "$1" | cut -d' ' -f1)
  echo "sha256=$sum" >>"${GITHUB_OUTPUT:-/dev/null}"
  echo "packed $REGISTRY_DIR into $1, sha256 $sum"
}

unpack() {
  : "${1:?the file the storage was packed into}"
  [[ "${2:-}" =~ ^[0-9a-f]{64}$ ]] || refuse "the storage is opened by the SHA-256 the image job packed it with, not by '${2:-}'"
  local sum
  sum=$(sha256sum "$1" | cut -d' ' -f1)
  [ "$sum" = "$2" ] || refuse "$1 is not the file the image job packed: its SHA-256 is $sum, not $2"
  mkdir -p "$REGISTRY_DIR"
  tar -C "$REGISTRY_DIR" -xf "$1"
  start
}

case "${1:-}" in
  start) start ;;
  pack) pack "${2:-}" ;;
  unpack) unpack "${2:-}" "${3:-}" ;;
  *) refuse "local-registry.sh start, pack <file> or unpack <file> <sha256>; not '${1:-}'" ;;
esac
