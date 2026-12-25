#!/bin/bash
# ADR-079, #741. Run the EIP handover in an empty directory with an
# isolated fake for each external command. No AWS credentials or network.
set -euo pipefail
module=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
render() {
  local vars="{region=\"eu-central-1\",allocation_id=\"$1\",public_ip=\"192.0.2.41\"}"
  echo "base64encode(templatefile(\"$module/templates/address.sh.tpl\",$vars))" |
    tofu console | jq -r . | base64 -d > address
  [[ -s address ]] || exit 1
}

cat > curl <<'CURL'
#!/bin/bash
set -eu
endpoint=${!#}
base=http://169.254.169.254/latest
mac=02:00:00:00:00:ab
case "$endpoint" in
  "$base/api/token")
    echo token >> trace
    [[ "$*" == *"--noproxy *"* && "$*" == *"-X PUT"* && "$*" == *"-H X-aws-ec2-metadata-token-ttl-seconds: "* ]] || exit 1
    if [[ "$scenario" == no_token ]]; then exit 22; fi
    if [[ "$scenario" == empty_token ]]; then exit 0; fi
    echo local-token-only ;;
  "$base/meta-data/"*)
    echo "${endpoint#"$base/meta-data/"}" >> trace
    [[ "$*" == *"--noproxy *"* && "$*" == *"-H X-aws-ec2-metadata-token: local-token-only"* ]] || exit 1
    case "$endpoint" in
      "$base/meta-data/public-ipv4")
        if [[ "$scenario" == no_address ]]; then exit 22; fi
        if [[ "$scenario" == bad_address ]]; then echo unknown; exit 0; fi
        if [[ "$scenario" == attached ]]; then echo 192.0.2.41; else echo 192.0.2.99; fi ;;
      "$base/meta-data/mac")
        if [[ "$scenario" == bad_mac ]]; then echo invalid; else echo "$mac"; fi ;;
      "$base/meta-data/network/interfaces/macs/$mac/interface-id")
        if [[ "$scenario" == bad_eni ]]; then echo invalid; else echo eni-0123456789abcdef0; fi ;;
      *) exit 1 ;;
    esac ;;
  http://127.0.0.1:3000/health)
    echo health >> trace
    [[ "$*" == *"--noproxy *"* && "$*" == *"-w %{http_code}"* && "$*" != *"--head"* && "$*" != *"-I"* ]] || exit 1
    if [[ "$scenario" == lost_leadership ]]; then echo 503; else echo 200; fi
    if [[ "$scenario" == timeout ]]; then exit 28; fi ;;
  *) echo unexpected >> trace; exit 1 ;;
esac
CURL

cat > aws <<'AWS'
#!/bin/bash
set -eu
echo "$*" >> trace
[[ "$scenario" != denied ]] || exit 1
echo '{"AssociationId":"test-only"}'
AWS
chmod +x curl aws

token=token
address="$token"$'\npublic-ipv4'
mac="$address"$'\nmac'
interface="$mac"$'\nnetwork/interfaces/macs/02:00:00:00:00:ab/interface-id'
health="$interface"$'\nhealth'
association="$health"$'\nec2 associate-address --region eu-central-1 --allocation-id eipalloc-0123456789abcdef0 --network-interface-id eni-0123456789abcdef0 --allow-reassociation --cli-connect-timeout 4 --cli-read-timeout 8'
check() {
  local result=fail
  : > trace
  # With nothing else on PATH, any dependency we forgot to fake fails.
  if PATH="$work" scenario="$1" /bin/bash address > output 2>&1; then result=success; fi
  if [[ "$result" != "$2" || "$(cat trace)" != "$3" ]] || grep -Eq 'local-token-only|test-only' output; then
    echo "FAIL $1: expected $2, got $result. Observed calls:" >&2
    cat trace >&2
    exit 1
  fi
}

render eipalloc-0123456789abcdef0
check attached success "$address"
check no_token fail "$token"
check empty_token fail "$token"
check no_address fail "$address"
check bad_address fail "$address"
check bad_mac fail "$mac"
check bad_eni fail "$interface"
check lost_leadership fail "$health"
check timeout fail "$health"
check denied fail "$association"
check claim success "$association"
render eipalloc-0123456789abcdef
check invalid_allocation fail "$address"
echo "Elastic IP handover and refusal checks passed."
