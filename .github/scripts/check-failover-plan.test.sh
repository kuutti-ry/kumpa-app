#!/usr/bin/env bash
set -euo pipefail
check="$(dirname "$0")/check-failover-plan.sh"
trial() {
  local answer=deny
  if jq -nc --arg from "$2" --arg to "$3" --arg capacity "${4:-single}" '
    {output_changes:{api_recovery:{
      before:(if $from=="missing" then null else {phase:$from,capacity:"single"} end),
      after:{phase:$to,capacity:$capacity}
    }}}' | "$check" 2>/dev/null; then answer=allow; fi
  [[ "$answer" == "$1" ]] || { echo "unexpected $answer for $*"; exit 1; }
}
trial allow missing off
trial allow missing standby warm
trial allow off standby
trial allow standby elect
trial allow elect live
trial allow live live
trial allow elect drain
trial allow drain standby
trial allow standby off
trial deny missing live
trial deny off elect
trial deny standby live
trial deny elect standby
trial deny live off
trial deny elect live warm
trial deny off invalid
trial deny off standby invalid
if echo '{"secret":"never shown"}' | "$check" 2>/dev/null; then exit 1; fi
echo 'API recovery transitions passed'
