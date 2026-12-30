#!/usr/bin/env bash
# Makes the two keys of production's app updates (ADR-088 §2) on the offline
# medium: the root, whose certificate is built into the app and whose private
# key only ever issues signers, and the signer, which CI signs updates with.
# Nothing secret is printed or passed on a command line.
#
#   infra/scripts/updates-keys.sh root   /Volumes/<offline-medium>
#   infra/scripts/updates-keys.sh signer /Volumes/<offline-medium> [--put]
#
# root writes kuutti-updates-root.pem (private, mode 600) and its certificate,
# kuutti-updates-root.crt, and refuses to run twice: another root is another
# store build for everybody. The certificate goes into the repository as
# apps/mobile/updates-root.crt, and that commit is what switches signing on.
# signer issues a new one from that root, as often as wanted, in one file with
# its certificate, kuutti-updates-signer-<time>.pem (private, mode 600); --put
# hands the file to GitHub as UPDATES_SIGNER of the environment prod, in the
# place of the one before (docs/runbooks/rotation.md). Needs openssl; --put
# needs gh, signed in as an admin of the repository.
# --self-test runs it against throwaway folders with a stand-in for gh, as
# CI's lint job does: no real medium, no GitHub.
set -euo pipefail

ROOT_DAYS=10958 # 30 years: longer than any installed app
SIGNER_DAYS=396 # 13 months: a year, and a month to be late in

if [ "${1:-}" = "--self-test" ]; then
  base=${TMPDIR:-/tmp}
  tmp=$(mktemp -d "${base%/}/updates-keys.XXXXXX") # named, so a folder left behind says whose it is
  trap 'rm -rf "$tmp"' EXIT
  self=$0
  fail() { echo "self-test failed: $*" >&2; exit 1; }
  # refuses <exit code> <what stderr says> <args...>
  refuses() {
    local code=$1 says=$2 got=0
    shift 2
    "$self" "$@" >"$tmp/out" 2>"$tmp/err" || got=$?
    [ "$got" = "$code" ] || fail "$* exited $got, not $code"
    grep -qF -- "$says" "$tmp/err" || fail "$* did not say: $says"
  }
  mode() { node -e 'console.log((require("node:fs").statSync(process.argv[1]).mode & 0o777).toString(8))' "$1"; }
  says() { openssl x509 -in "$1" -noout -text | tr -s ' \n' ' '; }

  mkdir "$tmp/medium" "$tmp/bin"
  refuses 1 "has no root yet" signer "$tmp/medium"
  "$self" root "$tmp/medium" >"$tmp/out" || fail "root exited $?"
  ! grep -q PRIVATE "$tmp/out" || fail "root printed a private key"
  root="$tmp/medium/kuutti-updates-root"
  [ "$(mode "$root.pem")" = 600 ] || fail "the root's key has mode $(mode "$root.pem")"
  ! grep -q PRIVATE "$root.crt" || fail "the root's certificate file holds its key"
  # What both phones ask of a root and of a signer (ADR-088, Context).
  for want in "CA:TRUE, pathlen:0" "Certificate Sign" "Public-Key: (4096 bit)" "sha256WithRSAEncryption"; do
    grep -qF "$want" <<<"$(says "$root.crt")" || fail "the root is not $want"
  done
  before=$(cat "$root.pem" "$root.crt" | openssl dgst -sha256)
  refuses 3 "another root is another store build" root "$tmp/medium"
  [ "$(cat "$root.pem" "$root.crt" | openssl dgst -sha256)" = "$before" ] || fail "a second run changed the root"

  "$self" signer "$tmp/medium" >"$tmp/out" || fail "signer exited $?"
  ! grep -q PRIVATE "$tmp/out" || fail "signer printed a private key"
  signer=$(ls "$tmp/medium"/kuutti-updates-signer-*.pem)
  [ "$(mode "$signer")" = 600 ] || fail "the signer has mode $(mode "$signer")"
  for want in "CA:FALSE" "Digital Signature" "Code Signing" "Public-Key: (4096 bit)" "sha256WithRSAEncryption"; do
    grep -qF "$want" <<<"$(says "$signer")" || fail "the signer is not $want"
  done
  openssl verify -CAfile "$root.crt" "$signer" >/dev/null || fail "the root did not issue the signer"
  [ "$(openssl pkey -in "$signer" -pubout)" = "$(openssl x509 -in "$signer" -noout -pubkey)" ] ||
    fail "the signer's key and certificate are not a pair"
  openssl x509 -in "$signer" -noout -checkend $((395 * 86400)) >/dev/null || fail "the signer ends within 395 days"
  ! openssl x509 -in "$signer" -noout -checkend $((397 * 86400)) >/dev/null || fail "the signer lasts over 397 days"
  openssl x509 -in "$root.crt" -noout -checkend $((10950 * 86400)) >/dev/null || fail "the root ends within 30 years"
  [ "$(ls -A "$tmp/medium" | wc -l | tr -d ' ')" = 3 ] || fail "the medium holds more than the three files: $(ls -A "$tmp/medium")"

  # --put hands gh the file on standard input, and the stand-in must be the gh
  # that answers, or a signed-in laptop would call the real one.
  printf '#!/bin/sh\nprintf "%%s\\n" "$*" >>"%s"\ncat >"%s"\n' "$tmp/gh.log" "$tmp/gh.in" >"$tmp/bin/gh"
  chmod +x "$tmp/bin/gh"
  [ "$(PATH="$tmp/bin:$PATH" command -v gh)" = "$tmp/bin/gh" ] || fail "the stand-in for gh is not the one on PATH"
  sleep 1 # the file's name is its second
  PATH="$tmp/bin:$PATH" "$self" signer "$tmp/medium" --put >/dev/null || fail "--put exited $?"
  [ "$(cat "$tmp/gh.log")" = "secret set UPDATES_SIGNER --env prod --repo kuutti-ry/kumpa-app" ] ||
    fail "--put called gh as: $(cat "$tmp/gh.log")"
  newest=$(ls "$tmp/medium"/kuutti-updates-signer-*.pem | tail -1)
  [ "$newest" != "$signer" ] || fail "a second signer took the place of the first"
  cmp -s "$tmp/gh.in" "$newest" || fail "--put did not hand over the new signer"

  refuses 2 "root or signer, not leaf" leaf "$tmp/medium"
  refuses 2 "is not a directory" root "$tmp/nowhere"
  refuses 2 "unknown argument --force" signer "$tmp/medium" --force
  refuses 2 "unknown argument --put" root "$tmp/medium" --put
  refuses 1 "usage: updates-keys.sh" root
  echo "self-test passed" >&2
  exit 0
fi

usage="usage: updates-keys.sh root <offline-dir> | signer <offline-dir> [--put]"
what="${1:?$usage}"
dir="${2:?$usage}"
put="${3:-}"
case "$what" in root | signer) ;; *) echo "root or signer, not $what ($usage)" >&2; exit 2 ;; esac
case "$what$put" in root | signer | signer--put) ;; *) echo "unknown argument $put ($usage)" >&2; exit 2 ;; esac
[ -d "$dir" ] || { echo "$dir is not a directory; mount the offline medium first" >&2; exit 2; }
command -v openssl >/dev/null 2>&1 || { echo "openssl is not installed" >&2; exit 1; }
[ "$put" != "--put" ] || command -v gh >/dev/null 2>&1 || { echo "gh is not installed" >&2; exit 1; }

root="$dir/kuutti-updates-root"
umask 077
work=$(mktemp -d "$dir/.updates-keys.XXXXXX") # on the medium: no key touches this computer's disk
trap 'rm -rf "$work"' EXIT

time=$(date -u +%Y%m%dT%H%M%SZ)
name="Kumpa updates $what"
[ "$what" = root ] || name="$name $time"

# A phone refuses a root that is no certificate authority and a signer that is
# not for signing code (expo-updates, CertificateChain).
cat >"$work/openssl.cnf" <<EOF
[req]
distinguished_name = subject
prompt = no
[subject]
O = Kuutti ry
CN = $name
[root]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign
subjectKeyIdentifier = hash
[signer]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
EOF
key() { openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out "$1" 2>/dev/null; }

if [ "$what" = root ]; then
  if [ -e "$root.pem" ] || [ -e "$root.crt" ]; then
    echo "$root exists: another root is another store build for everybody (ADR-088 §2)" >&2
    exit 3
  fi
  key "$work/root.pem"
  openssl req -x509 -new -sha256 -days "$ROOT_DAYS" \
    -config "$work/openssl.cnf" -extensions root -key "$work/root.pem" -out "$work/root.crt"
  mv "$work/root.pem" "$root.pem"
  mv "$work/root.crt" "$root.crt"
  echo "made the root: $root.pem stays on the medium, with a second copy elsewhere"
  echo "its certificate, $root.crt, is public: apps/mobile/updates-root.crt in the repository"
  exit 0
fi

[ -e "$root.pem" ] && [ -e "$root.crt" ] || { echo "$dir has no root yet: updates-keys.sh root $dir" >&2; exit 1; }
signer="$dir/kuutti-updates-signer-$time.pem"
key "$work/signer.pem"
openssl req -new -sha256 \
  -config "$work/openssl.cnf" -key "$work/signer.pem" -out "$work/signer.csr"
openssl x509 -req -sha256 -days "$SIGNER_DAYS" -in "$work/signer.csr" -CA "$root.crt" -CAkey "$root.pem" \
  -set_serial "0x$(openssl rand -hex 16)" -extfile "$work/openssl.cnf" -extensions signer \
  -out "$work/signer.crt" 2>"$work/said" || { cat "$work/said" >&2; exit 1; }
cat "$work/signer.crt" "$work/signer.pem" >"$work/both.pem"
mv "$work/both.pem" "$signer"
echo "made a signer: $signer, valid until $(openssl x509 -in "$signer" -noout -enddate | cut -d= -f2)"
if [ "$put" = "--put" ]; then
  # On standard input: never in the shell's history or the process list.
  gh secret set UPDATES_SIGNER --env prod --repo kuutti-ry/kumpa-app <"$signer"
  echo "GitHub's environment prod signs with it from the next deploy on"
else
  echo "run again with --put to issue one and hand it to GitHub's environment prod"
fi
