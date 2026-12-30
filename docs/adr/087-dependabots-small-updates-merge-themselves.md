# ADR-087: Dependabot's small updates merge themselves

- Status: accepted 2026-12-30 (#928, the maintainer's word "Fix and accept ADR-087" in chat, after the request of that day for minor and patch updates that pass to merge by themselves, in this repository and the website's; built as written here and switched on that day)
- Date: 2026-12-30
- Follows: TD-2 (`main` only through a pull request), ADR-028 §6 (Dependabot never bumps the version), ADR-070 (nothing runs before the merge, staging after it), ADR-083 §1 (every merge applies and deploys staging by itself); issues #609 (no workflow approves), #113 and #116 to #121 (what Dependabot leaves alone)

## Context

Dependabot opens a pull request for every update and the maintainer merges each by hand, most of them minor or patch updates with every check green. GitHub's own auto-merge cannot take that over. The ruleset of `main` asks for a code owner's review, Actions may approve nothing since #609, and `GITHUB_TOKEN` can neither pass the ruleset nor start `main`'s workflows with its merge, so staging would not follow.

## Decision

1. **One scheduled job merges for both repositories.** `dependabot-merge.yml` runs every three hours on working days and merges, in each repository, the oldest pull request of Dependabot's that `merge-dependabot.sh` finds fit. One a run, so that each lands on a `main` that already has the one before. It runs `main`'s copy of the script and nothing of a pull request.

2. **It merges as a GitHub App of the association's,** installed on the two repositories, with the right to write contents, pull requests and workflow files, and to read checks. The ruleset here lets it pass on pull requests only, so it cannot push to `main`; the website's `main` has no ruleset, and there only the job's own steps say what it does. No key is stored: the App's workload federation policy gives a token to `dependabot-merge.yml` on this repository's `main` and to no other workflow, branch or repository. Nobody with write can use the App from a branch, which is what #609 closed for approvals.

3. **What the ruleset would have asked, the script asks.** The pull request holds one commit, and GitHub's record of the branch says that Dependabot pushed it. The commit's author and signature are not asked, since both can say Dependabot over a person's change: an amended commit keeps its author, and GitHub signs a squash of Dependabot's commit and a person's in Dependabot's name (#806's has a person's version bump in it). Every package it names moves within its major. Every check on the commit ended well and the required ones are among them. It does not conflict with `main`. Anything else stays open with the reason in the run's summary.

4. **An update that can move the phone app's native side waits for a person:** Expo's packages, React Native's and Sentry's for React Native. After such a merge the builds in the stores get no update over the air, so when it lands is a decision. `dependabot.yml` puts these in a group of their own, so that they do not hold the rest of the month's updates.

5. **Seven days old at the least,** as `dependabot.yml` asks here; the website's asks the same from now on, since nobody looks before a merge publishes it. Security updates skip that wait, and are merged like the rest.

## Consequences

- A merge deploys staging here, and an update of an OpenTofu provider is applied to staging, as when a person merges it. Production still waits for its reviewer. On the website a merge is published.
- A minor version below 1.0 may break things by semver's own rule. It is merged as Dependabot counts it, on green checks.
- The branch need not have `main`'s latest commit, which the ruleset asks of everybody else: its checks ran on a merge with the `main` of that hour. `main` runs them again after the merge.
- A month's group often needs a change beside the versions, such as the app's list of licences. It is red until somebody makes it, and a branch somebody pushed to waits for a person.
- Workload federation is GitHub's public preview. If it goes, the App's private key as a secret of an environment that admits `main` alone does the same.

## Left out on purpose, and what would make it needed

- **Updating a branch that is behind.** The push would be the App's and not Dependabot's: the checks would run with rights Dependabot's runs do not have, and Dependabot would stop rebasing. Needed if a stale merge breaks `main`.
- **The kit's repository** (`kuutti-ry/tunnistus-oidc`), which nobody asked for: a row of the matrix and the App's installation there.

## Alternatives considered

- **A token of the maintainer's.** It acts as an admin everywhere he may, it can push to `main`, and it expires.
- **`GITHUB_TOKEN` in the ruleset's bypass list.** Every workflow of any branch would hold the pass.
- **Taking the review off dependency files.** It would be off for people's changes to them too.

## History

- 2026-12-30: written with the pull request that adds the workflow.
- 2026-12-30: the App of point 2 made, its policy, its installation and its place in the ruleset's bypass list with it, and the job switched on. Its first merge was #927, which passed the ruleset and started `main`'s workflows; the same token reads the website's repository, where no update was open to merge.
- 2026-12-30: accepted. The group of point 4 held one package and not the rest: Dependabot takes a group without patterns before one that names a package by a wildcard, so Expo's and React Native's came with the month's updates and held them (#937). The month's group now names `*`, which goes last, and `merge-dependabot.test.sh` holds the group to the script's list.
