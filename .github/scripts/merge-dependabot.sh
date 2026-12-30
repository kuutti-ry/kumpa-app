#!/usr/bin/env bash
# Merges the oldest pull request of Dependabot's in REPOSITORY that is a minor
# or a patch update and whose checks are all green (ADR-087); one a run, so
# that each lands on a main that has the one before it. The rest it leaves
# open and says why. dependabot-merge.yml runs it for the app and the website.
#
# The token it merges with passes the review main asks for, and with it every
# other rule of the ruleset, so what the ruleset would have asked is asked
# here:
#
# - One commit, and Dependabot pushed it, by GitHub's own record of who pushed
#   what to the branch. Anyone with write can push there too, and neither the
#   author nor the signature of a commit tells: an amended commit keeps its
#   author, and a squash of Dependabot's commit with a person's is signed by
#   GitHub in Dependabot's name.
# - Every version moves within its major, by the commit's own words: its block
#   names the packages, and each has its "from … to …". The pull request's
#   title and body are not read or merged: anyone with write can edit them, and
#   the body quotes release notes that anybody may have written. An image that moves by its digest alone has no
#   version and waits.
# - Nothing that can move the phone app's native side: a build in the stores
#   gets no update over the air from such a merge on, so a person times it.
# - Every check on the commit ended well, and the required ones are there. The
#   ruleset names them; CHECKS does, comma-separated, where main has none.
#
# Not asked: that the branch has main's latest commit. A pull request that
# conflicts waits for Dependabot's rebase, and main runs its own checks.
#
# DRY_RUN=true merges nothing. Reads and merges with GH_TOKEN, through gh.
# merge-dependabot.test.sh holds each line of this.
set -euo pipefail
: "${REPOSITORY:?}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

say() {
  echo "$1"
  echo "- $1" >>"${GITHUB_STEP_SUMMARY:-/dev/null}"
}

gh api "repos/$REPOSITORY/rules/branches/main?per_page=100" >"$work/rules"
required=$(jq -c --arg checks "${CHECKS:-}" '
  [.[] | select(.type == "required_status_checks") | .parameters.required_status_checks[].context]
  | if . == [] then $checks | split(",") | map(gsub("^\\s+|\\s+$"; "") | select(. != "")) else . end' "$work/rules")
if [ "$required" = "[]" ]; then
  echo "::error::$REPOSITORY names no check that has to pass, so nothing is merged there"
  exit 1
fi

# "merge", or why not.
verdict() {
  jq -rn --argjson required "$required" \
    --arg sha "$sha" --slurpfile pull "$work/pull" --slurpfile compared "$work/compared" \
    --slurpfile pushes "$work/pushes" --slurpfile checks "$work/checks" '
    def major: (capture("^v?(?<major>[0-9]+)\\.[0-9]") | .major) // null;
    def native: test("^(expo|jest-expo|expo-.+|@expo/.+|react-native|react-native-.+|@react-native.*/.+|@sentry/react-native)$");
    def list: unique | join(", ");
    $compared[0] as $compared | $checks[0] as $checks
    | (($compared.commits[-1].commit.message // "") | split("\n")) as $lines
    | [$lines[] | capture("^- dependency-name: \"?(?<name>[^\"]+)\"?$") | .name] as $named
    | [$lines[]
        | capture("^(Updates `(?<a>[^`]+)`|Bumps \\[(?<b>[^\\]]+)\\]\\([^)]*\\)) from (?<from>\\S+) to (?<to>\\S+?)\\.?$")
        | {name: (.a // .b), from: (.from | major), to: (.to | major)}] as $moves
    | [$checks.check_runs[] | select(.status == "completed" | not) | .name] as $running
    | [$checks.check_runs[] | select(.status == "completed")
        | select(.conclusion | IN("success", "skipped", "neutral") | not) | .name] as $red
    | ($required - [$checks.check_runs[].name]) as $missing
    | if any($pushes[0][]; .after == $sha and .actor.login == "dependabot[bot]") | not
      then "somebody else pushed its last commit"
      elif $compared.total_commits != 1 or $compared.commits[0].sha != $sha
      then "it holds more than one commit"
      elif $named == [] or ($named | unique) != ($moves | map(.name) | unique)
      then "its commit does not say which version each package moves from and to"
      elif any($moves[]; .from == null or .to == null)
      then "no version number: \([$moves[] | select(.from == null or .to == null) | .name] | list)"
      elif any($moves[]; .from != .to) or any($lines[]; endswith("version-update:semver-major"))
      then "a major update: \([$moves[] | select(.from != .to) | .name] | if . == [] then $named else . end | list)"
      elif any($named[]; native)
      then "it can move the phone app'"'"'s native side: \([$named[] | select(native)] | list)"
      elif $checks.total_count != ($checks.check_runs | length)
      then "not all of its checks could be read"
      elif $red != [] then "not green: \($red | list)"
      elif $running != [] then "still running: \($running | list)"
      elif $missing != [] then "has not run: \($missing | list)"
      elif $pull[0].mergeable != true then "it conflicts with main, or GitHub has not worked that out yet"
      else "merge" end'
}

gh api "repos/$REPOSITORY/pulls?state=open&base=main&sort=created&direction=asc&per_page=100" >"$work/pulls"
jq -r --arg repository "$REPOSITORY" '.[]
  | select(.user.login == "dependabot[bot]" and .head.repo.full_name == $repository and (.draft | not))
  | "\(.number) \(.head.sha) \(.head.ref | @uri)"' "$work/pulls" >"$work/open"
[ -s "$work/open" ] || say "$REPOSITORY: no open pull request of Dependabot's"

while read -r number sha ref; do
  gh api "repos/$REPOSITORY/pulls/$number" >"$work/pull"
  gh api "repos/$REPOSITORY/activity?ref=refs%2Fheads%2F$ref&per_page=100" >"$work/pushes"
  gh api "repos/$REPOSITORY/compare/main...$sha" >"$work/compared"
  gh api "repos/$REPOSITORY/commits/$sha/check-runs?per_page=100" >"$work/checks"
  answer=$(verdict)
  if [ "$answer" != merge ]; then
    say "$REPOSITORY#$number waits: $answer"
    continue
  fi
  if [ "${DRY_RUN:-false}" = true ]; then
    say "$REPOSITORY#$number would be merged"
    exit 0
  fi
  # The commit that was read and no later one, under its own message, which
  # carries Dependabot's sign-off. --admin is gh's word for passing the ruleset.
  subject=$(jq -r '.commits[0].commit.message | split("\n")[0]' "$work/compared")
  jq -r '.commits[0].commit.message | split("\n")[1:] | join("\n") | ltrimstr("\n")' "$work/compared" >"$work/body"
  gh pr merge "$number" --repo "$REPOSITORY" --squash --admin --match-head-commit "$sha" \
    --subject "$subject (#$number)" --body-file "$work/body" </dev/null
  say "$REPOSITORY#$number merged"
  exit 0
done <"$work/open"
