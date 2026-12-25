#!/bin/bash
# Called only by the active API after /health. A failed zone can leave the
# EIP on the old ENI. The Postgres lock fences the old API before this call.
set -euo pipefail
export AWS_MAX_ATTEMPTS=2 AWS_PAGER=
metadata=http://169.254.169.254/latest
token=$(curl --noproxy '*' -fsS --max-time 3 -X PUT \
  -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' "$metadata/api/token")
[[ -n "$token" ]] || exit 1
read_metadata() {
  curl --noproxy '*' -fsS --max-time 3 -H "X-aws-ec2-metadata-token: $token" "$metadata/meta-data/$1"
}
public_ip=$(read_metadata public-ipv4)
[[ "$public_ip" =~ ^([0-9]{1,3}[.]){3}[0-9]{1,3}$ && '${allocation_id}' =~ ^eipalloc-[0-9a-f]{17}$ ]] || exit 1
[[ "$public_ip" != '${public_ip}' ]] || exit 0
mac=$(read_metadata mac)
[[ "$mac" =~ ^([0-9a-f]{2}:){5}[0-9a-f]{2}$ ]] || exit 1
eni=$(read_metadata "network/interfaces/macs/$mac/interface-id")
[[ "$eni" =~ ^eni-[0-9a-f]+$ ]] || exit 1
# Recheck after the metadata calls and before changing the route.
code=$(curl --noproxy '*' -sS --max-time 3 -o /dev/null -w '%%{http_code}' http://127.0.0.1:3000/health)
[[ "$code" == 200 ]] || exit 1
aws ec2 associate-address --region '${region}' --allocation-id '${allocation_id}' \
  --network-interface-id "$eni" --allow-reassociation --cli-connect-timeout 4 --cli-read-timeout 8 >/dev/null
