#!/usr/bin/env bash
# Read "tofu show -json plan.bin" on stdin. The plan can contain sensitive
# values. Keep it off disk and never print it on failure.
set -euo pipefail
if ! jq -e '
  def valid:
    type == "object" and
    (.phase as $phase | ["off","standby","elect","drain","live"] | index($phase) != null) and
    (.capacity == "single" or .capacity == "warm");
  .output_changes.api_recovery as $change
  | ($change.before // {phase:"off",capacity:"single"}) as $old
  | $change.after as $new
  | ($old | valid) and ($new | valid)
  and ($old.phase == "off" or $old.capacity == $new.capacity)
  and ($old.phase == $new.phase or
    ([$old.phase, $new.phase] as $transition |
     [["off","standby"], ["standby","elect"], ["elect","live"],
      ["elect","drain"], ["drain","standby"], ["standby","off"]] | index([$transition]) != null))
' >/dev/null 2>&1; then
  echo 'Unsafe API recovery transition. See infra/README.md, Automatic API replacement.' >&2
  exit 1
fi
