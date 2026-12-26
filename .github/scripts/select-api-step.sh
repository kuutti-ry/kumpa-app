#!/usr/bin/env bash
# Run only in the isolated prod checkout. No input can change capacity,
# the approved image, the AMI or the transition rules in the saved plan.
set -euo pipefail
case "${1:-}" in
  mail)
    jq -e '.phase == "off" and .capacity == "single"' api-failover.json >/dev/null ;;
  mail-alarms|retire-dokploy)
    jq -e '.phase == "live" and .capacity == "single"' api-failover.json >/dev/null ;;
  standby|elect|drain|off|live)
    jq -e --arg next "$1" '
      select(.phase == "live" and .capacity == "single")
      | select(.initial_image | test("\\Aghcr[.]io/kuutti-ry/kuutti-api@sha256:[0-9a-f]{64}\\z"))
      | select(.ami | test("\\Aami-[0-9a-f]{17}\\z"))
      | .phase = $next' api-failover.json > api-next.json
    mv api-next.json api-failover.json ;;
  *) exit 1 ;;
esac
