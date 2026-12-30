#!/usr/bin/env bash
# What merge-dependabot.sh merges and what it leaves to a person, against a gh
# that answers from files and reaches nobody. The stand-in gives GitHub's
# shapes, and the messages are those of Dependabot's own commits. Run by the
# workflows job of ci.yml.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

cat >"$work/gh" <<'STANDIN'
#!/usr/bin/env bash
set -euo pipefail
echo "$*" >>"$GH_DIR/calls"
if [ -n "${GH_DOWN:-}" ] && [[ "$*" == *"$GH_DOWN"* ]]; then
  echo "gh: Server Error (HTTP 502)" >&2
  exit 1
fi
case "$1 $2" in
  "api repos/kuutti-ry/kumpa-app/rules/branches/main"*) cat "$GH_DIR/rules" ;;
  "api repos/kuutti-ry/kumpa-app/pulls?state=open&base=main&"*) jq -s . "$GH_DIR"/pull-* ;;
  "api repos/kuutti-ry/kumpa-app/activity?ref=refs%2Fheads%2Fdependabot%2F"*) n=${2#*dependabot%2F}; cat "$GH_DIR/pushes-${n%%&*}" ;;
  "api repos/kuutti-ry/kumpa-app/compare/main...sha"*) cat "$GH_DIR/compared-${2##*...sha}" ;;
  "api repos/kuutti-ry/kumpa-app/pulls/"*) cat "$GH_DIR/pull-${2##*/}" ;;
  "api repos/kuutti-ry/kumpa-app/commits/sha"*) n=${2#*/commits/sha}; cat "$GH_DIR/checks-${n%%/*}" ;;
  "pr merge") while [ "$1" != --body-file ]; do shift; done; cp "$2" "$GH_DIR/body" ;;
  *) echo "the stand-in has no answer for: $*" >&2; exit 2 ;;
esac
STANDIN
chmod +x "$work/gh"

rules='[{"type":"deletion"},{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"lint"},{"context":"issue-link"}]}}]'
green='[{"name":"lint","status":"completed","conclusion":"success"},{"name":"issue-link","status":"completed","conclusion":"skipped"},{"name":"CodeQL","status":"completed","conclusion":"neutral"}]'

message() { # <name> <from> <to> [<update-type>]: a commit for one package
  printf 'Bump %s from %s to %s\n\nBumps [%s](https://github.com/x/y) from %s to %s.\n- [Commits](https://github.com/x/y/compare/a...b)\n\n---\nupdated-dependencies:\n- dependency-name: %s\n  dependency-version: %s\n  dependency-type: indirect\n%s...\n\nSigned-off-by: dependabot[bot] <support@github.com>' \
    "$1" "$2" "$3" "$1" "$2" "$3" "$1" "$3" "${4:+  update-type: version-update:semver-$4$'\n'}"
}
group() { # <name from to>...: a commit for a group
  local lines="" named=""
  while [ $# -gt 0 ]; do
    lines+="Updates \`$1\` from $2 to $3"$'\n- [Commits](https://github.com/x/y)\n\n'
    named+="- dependency-name: \"$1\""$'\n'"  dependency-version: $3"$'\n  dependency-group: minor-and-patch\n'
    shift 3
  done
  printf 'Bump the minor-and-patch group with updates\n\nBumps the minor-and-patch group with updates: [a](https://github.com/x/y) and [b](https://github.com/x/y).\n\n%s---\nupdated-dependencies:\n%s...\n' "$lines" "$named"
}
fresh() {
  rm -rf "$work/gh.d"
  mkdir "$work/gh.d"
  echo "$rules" >"$work/gh.d/rules"
}
# pull <number> <message> [<jq on the pull>] [<jq on the comparison with main>]
# [<jq on the check runs>] [<jq on the branch's pushes>]
pull() {
  jq -n --argjson n "$1" '{number: $n, draft: false, mergeable: true, user: {login: "dependabot[bot]"},
    head: {sha: "sha\($n)", ref: "dependabot/\($n)", repo: {full_name: "kuutti-ry/kumpa-app"}}}' | jq "${3:-.}" >"$work/gh.d/pull-$1"
  jq -n --arg m "$2" --arg sha "sha$1" '{total_commits: 1, commits: [{sha: $sha, author: {login: "dependabot[bot]"},
    commit: {message: $m, verification: {verified: true}}}]}' | jq "${4:-.}" >"$work/gh.d/compared-$1"
  jq -n --arg sha "sha$1" '[{activity_type: "force_push", after: $sha, actor: {login: "dependabot[bot]"}},
    {activity_type: "branch_creation", after: "before", actor: {login: "dependabot[bot]"}}]' |
    jq "${6:-.}" >"$work/gh.d/pushes-$1"
  jq "${5:-.} | {total_count: length, check_runs: .}" <<<"$green" >"$work/gh.d/checks-$1"
}
run() {
  : >"$work/gh.d/calls"
  code=0
  PATH="$work:$PATH" GH_DIR="$work/gh.d" GH_DOWN="${GH_DOWN:-}" DRY_RUN="${DRY_RUN:-}" CHECKS="${CHECKS:-}" \
    REPOSITORY=kuutti-ry/kumpa-app GITHUB_STEP_SUMMARY="$work/summary" "$here/merge-dependabot.sh" >"$work/out" 2>&1 || code=$?
}

failed=0
check() {
  if eval "$2"; then echo "ok - $1"; else echo "not ok - $1"; sed 's/^/    /' "$work/out"; failed=$((failed + 1)); fi
}
merges() { [ "$code" -eq 0 ] && [ "$(grep -c '^pr merge' "$work/gh.d/calls")" -eq 1 ] &&
  grep -q "^pr merge $1 --repo kuutti-ry/kumpa-app --squash --admin --match-head-commit sha$1 --subject Bump .* (#$1) --body-file " "$work/gh.d/calls"; }
none() { ! grep -q '^pr merge' "$work/gh.d/calls"; }
waits() { [ "$code" -eq 0 ] && none && grep -qF "kumpa-app#7 waits: $1" "$work/out"; }
one() { fresh; pull 7 "$@"; run; }

patch=$(message hono 4.13.14 4.13.16 patch)

one "$patch"
check "a green patch update is merged, at the commit that was read" 'merges 7'
check "under the commit's own subject and body, sign-off included" \
  'grep -q -- "--subject Bump hono from 4.13.14 to 4.13.16 (#7) --body-file" "$work/gh.d/calls" && head -1 "$work/gh.d/body" | grep -q "^Bumps \[hono\]" && tail -1 "$work/gh.d/body" | grep -q "^Signed-off-by: dependabot"'
check "and the summary says so" 'grep -q "^- kuutti-ry/kumpa-app#7 merged$" "$work/summary"'
one "$(message tar 8.0.4 8.2.3)"
check "a minor update of an indirect package, which names no update type, is merged" 'merges 7'
one "$(group @biomejs/biome 2.6.11 2.6.12 actions/checkout v7.0.1 v7.1.0)"
check "a group whose every package stays within its major is merged" 'merges 7'

one "$(message tar 7.5.24 8.0.4)"
check "a major update waits, whatever the commit calls it" 'waits "a major update: tar"'
one "$(message i18next 27.2.7 27.2.9 major)"
check "and so does one that only Dependabot calls major" 'waits "a major update: i18next"'
one "$(group hono 4.13.14 4.13.16 tar 7.5.24 8.0.4)"
check "one major holds its group" 'waits "a major update: tar"'
one "$(message node '`5ec23b7`' '`be979e5`')"
check "an image that moves by its digest waits" 'waits "no version number: node"'
one "$(message hono 4 5)"
check "a bare number is no version" 'waits "no version number: hono"'
one "$(message hono 4.13.14 4.13.16 | sed 's/^- dependency-name:.*/&\n- dependency-name: tar/')"
check "a package named without its versions holds the update" 'waits "its commit does not say"'
one "Bump something"
check "a commit without Dependabot's block waits" 'waits "its commit does not say"'
for name in expo expo-router @expo/fingerprint jest-expo react-native react-native-svg @react-native/metro-config @react-native-community/cli @sentry/react-native; do
  one "$(group hono 4.13.14 4.13.16 "$name" 1.0.1 1.0.2)"
  check "$name can move the native side, so its group waits" 'waits "it can move the phone app'"'"'s native side: $name"'
done
one "$(group lucide-react-native 1.61.0 1.62.0 @expo-google-fonts/dm-sans 0.4.1 0.4.2)"
check "a package of script alone does not" 'merges 7'

one "$patch" . . . '.[0].actor.login = "somebody"'
check "what somebody else pushed waits, though the commit is Dependabot's by author and signature" 'waits "somebody else pushed"'
one "$patch" . . . '[{activity_type: "push", after: "sha7", actor: {login: "somebody"}}] + .[1:]'
check "and so does a push on top of Dependabot's" 'waits "somebody else pushed"'
one "$patch" . . . '.[0].actor = null'
check "and one of nobody GitHub names" 'waits "somebody else pushed"'
one "$patch" . . . '[]'
check "a branch without a record of its pushes waits" 'waits "somebody else pushed"'
one "$patch" . '.total_commits = 2 | .commits |= . + .'
check "a second commit waits" 'waits "it holds more than one commit"'
one "$patch" . '.commits[0].sha = "other"'
check "a comparison that answers for another commit waits" 'waits "it holds more than one commit"'
one "$patch" . '.total_commits = 0 | .commits = []'
check "a branch with nothing of its own waits" 'waits "it holds more than one commit"'

one "$patch" . . '.[0].conclusion = "failure"'
check "a red check holds it" 'waits "not green: lint"'
one "$patch" . . '. + [{name: "image", status: "completed", conclusion: "cancelled"}]'
check "a check nobody requires holds it too" 'waits "not green: image"'
one "$patch" . . '.[0] |= (.status = "in_progress" | .conclusion = null)'
check "a running check holds it" 'waits "still running: lint"'
one "$patch" . . '.[1:]'
check "a required check that has not run holds it" 'waits "has not run: lint"'
one "$patch" . . '[]'
check "no checks at all are not green checks" 'waits "has not run: issue-link, lint"'
fresh; pull 7 "$patch"; jq '.total_count = 101' "$work/gh.d/checks-7" >"$work/gh.d/c" && mv "$work/gh.d/c" "$work/gh.d/checks-7"; run
check "checks past the first page hold it" 'waits "not all of its checks could be read"'
one "$patch" '.mergeable = false'
check "a conflict waits for Dependabot's rebase" 'waits "it conflicts with main"'
one "$patch" '.mergeable = null'
check "and so does a merge GitHub has not worked out" 'waits "it conflicts with main, or GitHub has not"'

for change in '.user.login = "superseacat"' '.head.repo.full_name = "somebody/kumpa-app"' '.head.repo = null' '.draft = true'; do
  one "$patch" "$change"
  check "not one to merge: $change" '[ "$code" -eq 0 ] && none && grep -q "no open pull request of Dependabot" "$work/out"'
done

fresh; pull 7 "$(message tar 7.5.24 8.0.4)"; pull 8 "$patch"; pull 9 "$patch"; run
check "past one that waits the next is merged, and one a run" 'merges 8 && grep -q "#7 waits" "$work/out"'

DRY_RUN=true one "$patch"
check "a dry run merges nothing and says what it would" 'none && grep -q "#7 would be merged" "$work/out"'

rules='[]'
CHECKS=" typecheck , DCO sign-off" one "$patch"
check "where main has no ruleset, the checks named in CHECKS have to be there" 'waits "has not run: DCO sign-off, typecheck"'
CHECKS="lint" one "$patch"
check "and are enough" 'merges 7'
one "$patch"
check "with no check named anywhere, nothing is merged and the run is red" '[ "$code" -eq 1 ] && none && grep -q "^::error::.*names no check" "$work/out"'
rules='[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"compose"}]}}]'
CHECKS="lint" one "$patch"
check "the ruleset's names win over CHECKS" 'waits "has not run: compose"'
rules='[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"lint"}]}}]'

for call in rules/branches 'pulls?state' pulls/7 'activity?ref' compare/main check-runs; do
  GH_DOWN=$call one "$patch"
  check "GitHub silent on $call: nothing is merged and the run is red" '[ "$code" -ne 0 ] && none'
done
GH_DOWN="pr merge" one "$patch"
check "a merge GitHub refuses turns the run red" '[ "$code" -ne 0 ] && ! grep -q "#7 merged" "$work/out"'

# dependabot.yml's groups against the script's `native`, for every package the
# workspace asks for. Dependabot takes the group whose pattern names a package
# most closely, and one without patterns goes before a wildcard: two of Expo's
# and React Native's came in the month's group that way and held it (#937).
code=0
NATIVE=$(sed -n 's/^ *def native: test("\(.*\)");$/\1/p' "$here/merge-dependabot.sh") \
  python3 - "$here/../.." >"$work/out" 2>&1 <<'PY' || code=$?
import fnmatch, json, os, pathlib, re, sys
import yaml

root = pathlib.Path(sys.argv[1])
updates = yaml.safe_load((root / ".github/dependabot.yml").read_text())["updates"]
groups = next(u for u in updates if u["package-ecosystem"] == "npm")["groups"]


def closeness(group, name):  # dependabot-core's PatternSpecificityCalculator
    if "patterns" not in group:
        return 500
    fits = [p for p in group["patterns"] if fnmatch.fnmatchcase(name, p)]
    return max((1000 if p == name else 1 if p == "*" else 100 for p in fits), default=0)


names = set()
for file in [root / "package.json", *root.glob("apps/*/package.json"), *root.glob("packages/*/package.json")]:
    package = json.loads(file.read_text())
    names |= {**package.get("dependencies", {}), **package.get("devDependencies", {})}.keys()
wrong = []
for name in sorted(names):
    group = max(groups, key=lambda g: closeness(groups[g], name))
    if (group == "phone-native") != bool(re.search(os.environ["NATIVE"], name)):
        wrong.append(f"{name} comes in {group}")
print("\n".join(wrong))
sys.exit(bool(wrong))
PY
check "Dependabot groups apart what the script holds for a person" '[ "$code" -eq 0 ]'

[ "$failed" -eq 0 ] || { echo "$failed failed"; exit 1; }
