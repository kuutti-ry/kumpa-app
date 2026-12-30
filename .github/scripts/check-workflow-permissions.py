#!/usr/bin/env python3
"""The workflow invariants of #8, checked on every run so they cannot rot:

- no pull_request_target or workflow_run triggers;
- every workflow's top-level permissions are exactly contents: read;
- packages: write and attestations: write only in build.yml, contents: write
  only in release.yml, security-events: write only in scorecard.yml,
  id-token: write only in jobs that exchange the OIDC token;
- packages: write and attestations: write in no job a pull request starts
  (#25): in a workflow that a pull request triggers, such a job's `if` must
  require a push;
- a job that holds packages: write or attestations: write installs nothing
  and runs none of the checkout's dependencies on its runner: no pnpm, npm,
  npx, yarn, corepack or node, by any path, in its steps, in a script of
  .github/scripts they name or in one that such a script names in turn, no
  setup-node, and no action of this repository's own, whose steps are not
  read here. It reads commands by their names and is no sandbox: what the
  job that pushes runs is pinned line by line in reuse-main-image.test.sh;
- the key that signs production's app updates (UPDATES_SIGNER, ADR-088 §4)
  in deploy.yml and updates-rollback.yml alone, in a job of the environment
  that installs nothing and runs no Node but packages/signed-updates, which
  has no dependency: what runs beside the key could sign an update of its own.
  Of actions it uses three of GitHub's, and it unpacks an artifact into a
  folder of its own, never over the checkout, whose scripts run next;
- actions: write in no job: its one use, cancelling the preview runs that
  waited for a reviewer, went with the previews (ADR-070), and the scope
  also re-runs and deletes runs, starts and disables workflows, approves the
  runs of fork pull requests and deletes caches and artifacts;
- the App that merges Dependabot's updates past main's review (ADR-087) is
  asked for its token in dependabot-merge.yml alone, which starts by its
  schedule or by hand and never by a pull request;
- a job's permissions are a list of scopes, never a word (write-all), and a
  job that calls a reusable workflow is held to the same scopes;
- every checkout sets persist-credentials: false;
- every third-party action is pinned to a 40-character commit SHA;
- no workflow or action fetches Saiga, holds its credential or names its
  cache (ADR-052): the typeface is never public as a file, and a runner's
  caches, artifacts and logs are. The fetch's self-test, against stand-ins,
  is the one mention allowed.
"""

import pathlib
import re
import sys

import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1] / "workflows"

SHA_PIN = re.compile(r"^[^@]+@[0-9a-f]{40}$")
problems: list[str] = []


def steps_text(job: dict) -> str:
    return "\n".join(str(step.get("run", "")) for step in job.get("steps", []) or [])


PUSH_ONLY = "github.event_name == 'push'"
INSTALLS_NOTHING = "a job that may write the registry or attest an image installs nothing"


def conjuncts(condition: object) -> list[str]:
    """The parts of a job's `if` that must all hold: the condition split at
    each && outside brackets and strings. One with an || outside brackets has
    none, since either side alone could let the job run. Nor has one that
    GitHub reads as a text and not as an expression, which is always true:
    ${{ }} with anything before or after it, a block scalar's line end
    included, or two of them."""
    text = str(condition or "")
    if "${{" in text:
        if not (text.startswith("${{") and text.endswith("}}") and text.count("${{") == 1):
            return []
        text = text[3:-2]
    parts, depth, start, in_string = [], 0, 0, False
    for at, char in enumerate(text):
        if char == "'":
            in_string = not in_string
        elif in_string:
            continue
        elif char in "([":
            depth += 1
        elif char in ")]":
            depth -= 1
        elif depth == 0 and text.startswith("||", at):
            return []
        elif depth == 0 and text.startswith("&&", at):
            parts.append(text[start:at].strip())
            start = at + 2
    parts.append(text[start:].strip())
    return parts


# What installs or runs a dependency of the checkout, as a word of a command,
# whatever path stands before it.
INSTALLS = re.compile(r"(?<![\w.-])(pnpm|npm|npx|yarn|corepack|node)(?![\w./-])")
# The one thing Node runs beside the key that signs app updates (ADR-088 §4).
SIGNS = "node packages/signed-updates/src/main.ts "
# And the only actions: GitHub's own, for the checkout, for Node and for the export.
BESIDE_THE_KEY = {"actions/checkout", "actions/setup-node", "actions/download-artifact"}
SCRIPTS = ROOT.parent / "scripts"
SCRIPT = re.compile(r"\.github/scripts/([\w.-]+)")


def commands(text: str) -> str:
    """A step's script, each script of .github/scripts it names, and each
    script of that folder those name in turn, by its file name alone (one
    calls its neighbour through its own directory). Without their comment
    lines: a comment may say pnpm, a command may not."""

    def bare(each: str) -> str:
        return "\n".join(line for line in each.splitlines() if not line.lstrip().startswith("#"))

    known = {path.name for path in SCRIPTS.iterdir() if path.is_file()} if SCRIPTS.is_dir() else set()
    texts, read, named = [bare(text)], set(), SCRIPT.findall(text)
    while named:
        name = named.pop()
        if name in read or name not in known:
            continue
        read.add(name)
        texts.append(bare((SCRIPTS / name).read_text()))
        named += [word for word in re.findall(r"[\w.-]+", texts[-1]) if word in known]
    return "\n".join(texts)


# Both spellings: GitHub runs a .yaml as it runs a .yml.
WORKFLOWS = sorted([*ROOT.glob("*.yml"), *ROOT.glob("*.yaml")])

for path in WORKFLOWS:
    doc = yaml.safe_load(path.read_text())
    name = path.name
    on = doc.get("on") if "on" in doc else doc.get(True)  # PyYAML reads a bare `on` as True
    # A map, a list or one word: the names are what is checked.
    triggers = {str(t) for t in (on if isinstance(on, (dict, list)) else [on] if on else [])}
    for bad in ("pull_request_target", "workflow_run"):
        if bad in triggers:
            problems.append(f"{name}: uses the {bad} trigger")
    if doc.get("permissions") != {"contents": "read"}:
        problems.append(f"{name}: top-level permissions must be exactly contents: read")
    for job_id, job in (doc.get("jobs") or {}).items():
        perms = job.get("permissions") or {}
        if not isinstance(perms, dict):
            problems.append(f"{name}/{job_id}: permissions must name scopes, not {perms!r}")
            continue
        # A job that calls a reusable workflow hands it its scopes, so what it
        # may hold is what the workflow it calls may hold; one outside this
        # repository is handed nothing to write with.
        holder = name
        uses = str(job.get("uses", ""))
        if uses.startswith("./.github/workflows/"):
            holder = uses.removeprefix("./.github/workflows/")
        elif uses:
            holder = ""
            if any(value == "write" for value in perms.values()):
                problems.append(f"{name}/{job_id}: hands a write scope to a workflow outside this repository")
        if perms.get("packages") == "write" and holder != "build.yml":
            problems.append(f"{name}/{job_id}: packages: write belongs only in build.yml")
        if perms.get("attestations") == "write" and holder != "build.yml":
            problems.append(f"{name}/{job_id}: attestations: write belongs only in build.yml")
        if perms.get("security-events") == "write" and holder != "scorecard.yml":
            problems.append(f"{name}/{job_id}: security-events: write belongs only in scorecard.yml")
        if perms.get("contents") == "write" and holder != "release.yml":
            problems.append(f"{name}/{job_id}: contents: write belongs only in release.yml")
        if perms.get("actions") == "write":
            problems.append(f"{name}/{job_id}: actions: write belongs in no job (ADR-070)")
        writes_images = perms.get("packages") == "write" or perms.get("attestations") == "write"
        if writes_images and "pull_request" in triggers and PUSH_ONLY not in conjuncts(job.get("if")):
            problems.append(
                f"{name}/{job_id}: packages: write or attestations: write in a job a pull request can start; its `if` must require {PUSH_ONLY}"
            )
        if "uses" in job:  # a reusable-workflow call; its steps are in its own file, checked on its own
            continue
        text = steps_text(job)
        # The attestation is what every reader believes in place of a tag, so
        # the job that signs is held as the job that pushes is.
        held = " and ".join(f"{scope}: write" for scope in ("packages", "attestations") if perms.get(scope) == "write")
        if held:
            ran = sorted(set(INSTALLS.findall(commands(text))))
            if ran:
                problems.append(f"{name}/{job_id}: holds {held} and runs {', '.join(ran)}; {INSTALLS_NOTHING}")
            for step in job.get("steps", []) or []:
                uses = str(step.get("uses", ""))
                if uses.startswith("./") or uses.startswith("actions/setup-node@"):
                    problems.append(f"{name}/{job_id}: holds {held} and uses {uses.split('@')[0]}; {INSTALLS_NOTHING}")
        # GitHub ignores the case of a secret's name.
        if "UPDATES_SIGNER" in yaml.safe_dump(job).upper():
            if name not in ("deploy.yml", "updates-rollback.yml"):
                problems.append(f"{name}/{job_id}: the key of the app's updates belongs only in deploy.yml and updates-rollback.yml")
            if not job.get("environment"):
                problems.append(f"{name}/{job_id}: holds the key of the app's updates outside an environment")
            ran = sorted(set(INSTALLS.findall(commands(text).replace(SIGNS, ""))))
            uses = [(str(step["uses"]), step.get("with") or {}) for step in job.get("steps", []) or [] if "uses" in step]
            ran += [action for action, _ in uses if action.split("@")[0] not in BESIDE_THE_KEY]
            if ran:
                problems.append(f"{name}/{job_id}: holds the key of the app's updates and runs {', '.join(ran)}; beside it only packages/signed-updates runs")
            # An artifact unpacked over the checkout can replace what runs next.
            for action, given in uses:
                if action.startswith("actions/download-artifact@") and not str(given.get("path", "")).startswith("${{ runner.temp }}/"):
                    problems.append(f"{name}/{job_id}: holds the key of the app's updates and unpacks an artifact outside a folder of its own in runner.temp")
        # Two actions use the job's OIDC token themselves (#16): Scorecard to
        # publish its result, attest-build-provenance to sign the attestation.
        attests = name == "build.yml" and any(
            str(step.get("uses", "")).startswith("actions/attest-build-provenance@")
            for step in job.get("steps", []) or []
        )
        publishes_scorecard = name == "scorecard.yml" and any(
            str(step.get("uses", "")).startswith("ossf/scorecard-action@")
            and (step.get("with") or {}).get("publish_results") is True
            for step in job.get("steps", []) or []
        )
        # The App that passes main's review gives its token to one workflow.
        mints_app_token = any(
            str(step.get("uses", "")).startswith("actions/create-github-app-token@")
            for step in job.get("steps", []) or []
        )
        if mints_app_token and (name != "dependabot-merge.yml" or triggers - {"schedule", "workflow_dispatch"}):
            problems.append(
                f"{name}/{job_id}: asks for an App's token; only dependabot-merge.yml does, by its schedule or by hand (ADR-087)"
            )
        exchanges_token = (
            "aws-oidc.sh" in text
            or mints_app_token
            or "ACTIONS_ID_TOKEN_REQUEST_URL" in text
            or publishes_scorecard
            or attests
        )
        if perms.get("id-token") == "write" and not exchanges_token:
            problems.append(f"{name}/{job_id}: id-token: write without an OIDC exchange step")
        if exchanges_token and perms.get("id-token") != "write":
            problems.append(f"{name}/{job_id}: exchanges an OIDC token without id-token: write")
        for step in job.get("steps", []) or []:
            uses = step.get("uses")
            if not uses:
                continue
            if uses.startswith("actions/checkout@") and (step.get("with") or {}).get("persist-credentials") is not False:
                problems.append(f"{name}/{job_id}: checkout without persist-credentials: false")
            if not uses.startswith("./") and not SHA_PIN.match(uses):
                problems.append(f"{name}/{job_id}: {uses} is not pinned to a commit SHA")

# Saiga's fetch (scripts/fonts.ts, `pnpm fonts`), its token, its repository,
# its cache. The repository is kumpa-app-fonts since the rename of 16/11/2026,
# and GitHub still redirects the name it had before, so both are refused;
# check-workflow-permissions.test.sh holds the first to scripts/saiga.json.
# In any case of letters: GitHub reads a secret's name and a repository's
# without regard to it. check-fonts.ts, the guard, is another script.
SAIGA = re.compile(
    r"FONTS_TOKEN|kumpa-app-fonts|kuutti-app-fonts|kuutti-fonts|pnpm (?:run )?fonts\b|(?<![\w-])fonts\.ts(?! --self-test)",
    re.IGNORECASE,
)
for path in [*WORKFLOWS, *sorted((ROOT.parent / "actions").glob("*/action.yml"))]:
    for number, line in enumerate(path.read_text().splitlines(), 1):
        if SAIGA.search(line):
            problems.append(
                f"{path.relative_to(ROOT.parent)}:{number}: names Saiga's fetch, credential or cache; no workflow ever has the typeface (ADR-052)"
            )

for path in sorted((ROOT.parent / "actions").glob("*/action.yml")):
    doc = yaml.safe_load(path.read_text())
    for step in (doc.get("runs") or {}).get("steps", []) or []:
        uses = step.get("uses")
        if uses and not uses.startswith("./") and not SHA_PIN.match(uses):
            problems.append(f"{path.relative_to(ROOT.parent)}: {uses} is not pinned to a commit SHA")

if problems:
    print("\n".join(problems))
    sys.exit(1)
print(f"workflow invariants hold across {len(WORKFLOWS)} workflows")
