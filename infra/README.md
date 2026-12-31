# Infrastructure

OpenTofu, AWS, one account, eu-central-1. See `docs/adr/001-infrastructure-as-code.md` for why, and `.claude/rules/infra.md` for the standing rules.

Commands below use `tofu`. Terraform is command-compatible if you have it instead, but the committed lockfile is OpenTofu's.

## Layout

| path | contents | when |
|---|---|---|
| `bootstrap/` | state bucket, GitHub OIDC provider, CI roles, budget and billing alarm, the hosted zones of the project domain, of `kumpa.fi` and of its misspelling `kunpa.fi` (#726), the SES identity of `kumpa.fi` (#385, ADR-043; #703, ADR-072) | once, before anything else |
| `modules/` | `network`, `compute`, `data` (#7); `observability` (#11); `media` (#48, ADR-005: live on staging since 2026-10-09, production's switched on by #25, live from its cutover below); `admin` (#313, ADR-025: the moderation panel's host, composed by staging; production with #25); `updates` (#906, ADR-088: production's signed app updates) | as the work needs them |
| `envs/staging`, `envs/prod` | one composition per environment: the modules plus the non-secret parameters | #7 |
| `github/` | repository settings, branch protection, environments | not adopted; `gh api` below until the GitHub provider question is settled |

Modules arrive with the work that needs them: network, compute and data (#7); observability (#11); media and delivery (#48, ADR-005); the moderation panel's host (#313, ADR-025). Mail uses the bootstrap for the domain identities and both environments’ feedback paths, and each environment for its role, alarms and sending switch (Mail, below, #385, #196, ADR-043, ADR-084, TD-18). `scripts/` holds the one-time procedures that are deliberately not resources.

## Account, once (console, maintainer only)

Everything in this section is click-ops by design: it is the part ADR-001 allows, and it happens before any code can run. Do it in this order; the click-by-click version, including the stopgap mailbox while the project domain has no mail, is `docs/runbooks/aws-account-setup.md`.

1. **Create the account.** Root email is a re-pointable alias on the project domain, never a personal address (TD-4); until the domain has mail, a dedicated mailbox created for the project, re-pointed later from account settings. Account name `kuutti`. Set the billing, operations and security alternate contacts to project addresses too.
2. **Secure root.** Hardware MFA on root, no root access keys. `aws iam get-account-summary` must later show `AccountMFAEnabled: 1` and `AccountAccessKeysPresent: 0`.
3. **Paid account plan**, chosen at sign-up. Free-plan accounts close after six months or when the credits run out (TD-19), and enabling Identity Center (step 5) creates an organisation, which force-upgrades a free-plan account anyway and expires the sign-up credits on either plan. Billing must show no free-plan banner.
4. **Enable billing metrics.** Billing and Cost Management → Billing preferences → Alert preferences → *Receive CloudWatch Billing Alerts*. One-way switch; the metric appears about 15 minutes later. The bootstrap's billing alarm reads it.
5. **Admin access for the bootstrap apply.** **IAM Identity Center** (ADR-001, admin access): one user per person in the group `admins`, one permission set made by hand (`AdministratorAccess`, given to the group by hand; the bootstrap adds `Read` and `Operate` and gives the group both), MFA required by the identity store, sessions issued by `aws configure sso`. No IAM user and no long-lived access key ever exist. Enabling Identity Center creates an organisation with this account as its management account; see step 6 for what that means at transfer time. A single IAM user with MFA and console-issued session credentials is the fallback only if Identity Center cannot be enabled.
6. **The domain.** `kuutti.app`, registered 2026-09-17 through Route 53 in this account (Registered domains, Register domains) with the project mailbox as registrant contact; auto-renew, transfer lock and privacy protection on. ICANN requires the registrant address to be verified within 15 days of registration or the domain is suspended: `aws route53domains get-contact-reachability-status --region us-east-1 --domain-name kuutti.app` must say `DONE`; while it says `PENDING`, click the link in the mail to the project mailbox (`resend-contact-reachability-email` if it has lapsed). A purchase with contact details cannot be code. The hosted zone Route 53 creates at registration is adopted by the bootstrap (`bootstrap/dns.tf`, an import block), and every record is declared by the environment that owns its target (`envs/<env>/dns.tf`). The domain moves with the account; it is one variable (`domain`) per root if it ever changes, which stays cheap until verified links bind it (#36; in the native batch, #184).
7. **Later, nothing to do now:** the account moves under an organisation owned by the association (TD-4). Because Identity Center made this account the management account of its own organisation, that move means deleting this one-account organisation and its Identity Center instance first, then accepting the association's invitation and re-creating admin access there (ADR-001). Root email and alternate contacts re-point; nothing under `infra/` changes.

## Tools

```sh
brew install opentofu awscli
pnpm aws:login
```

`aws:login` (`scripts/aws-login`) writes the Identity Center profiles on first use and signs in whenever the session has expired; the runbook's section 6 describes what it configures. One sign-in opens three levels (`bootstrap/people.tf`, ADR-001), and a command that is refused wants the next one:

| profile | level | for |
|---|---|---|
| none named | `Read` | looking, logs, `tofu output`, `tofu plan -lock=false` |
| `AWS_PROFILE=kuutti-operate` | `Operate` | `aws ssm start-session` and `send-command`, `dokploy-setup.sh`, a reboot, a database snapshot, `site-traffic.sh` |
| `AWS_PROFILE=kuutti-admin` | `AdministratorAccess` | `tofu apply`, `aws ssm put-parameter` and every secret, `db-app-role.sh`, `db-audit-owner.sh`, `telia-keys.sh --put`, an upload to a bucket, a snapshot of a box's volume |

Sign in from your own terminal. An agent working in this repository never types, reads or prints credentials and never opens `~/.aws/*`; it only runs `tofu` and `aws` commands that use the session you already hold.

## Bootstrap, run once

GitHub's immutable subject claims mean the trust policy keys on numeric IDs, not names. Get them:

```sh
gh api repos/kuutti-ry/kumpa-app --jq '{repo_id: .id, owner_id: .owner.id}'
```

Then:

```sh
cd infra/bootstrap
cp terraform.tfvars.example terraform.tfvars
tofu init -lockfile=readonly
tofu apply
```

Fill in the two GitHub IDs and the billing alias in `terraform.tfvars` before the apply. This runs with local state, because the bucket it creates is where state will live. The apply also creates the monthly budget (TD-4: 50 EUR, expressed as `monthly_budget_usd` because the billing metric is USD-only; 150 USD, counted before credits, since production runs beside staging, ADR-049), the CloudWatch billing alarm in us-east-1, and the SNS topic both notify. AWS mails a subscription confirmation to the billing alias: confirm it, then send the test notification:

```sh
aws sns publish --region us-east-1 --topic-arn "$(tofu output -raw billing_topic_arn)" \
  --subject 'kuutti billing test' --message 'delivery check'
```

Migrate the state immediately afterwards:

Put `tofu output -raw state_bucket` into the backend block of `versions.tf` and uncomment it, then:

```sh
tofu init -migrate-state
rm -f terraform.tfstate terraform.tfstate.backup
tofu plan
```

The plan must report no changes.

Commit `versions.tf` and `.terraform.lock.hcl`. The lockfile carries hashes for every platform the provider ships, so developer machines and both runner architectures init from it unchanged.

Later changes to `bootstrap/` are applied the same way, by the maintainer: it owns the CI roles, so CI cannot apply it.

The organisation is adopted the same way (`bootstrap/organization.tf`, #691): an import block, never created or destroyed here, its trusted services left as they are. It carries the AI services opt-out at its root, so no AWS AI service the policy covers, Rekognition and Transcribe among them, may use what it is sent to improve itself (ADR-006 §1). A precondition refuses an organisation this account does not manage. The first plan after it must show the organisation imported with `AISERVICES_OPT_OUT_POLICY` added to its policy types and nothing else changed, one policy and one attachment created. A `-` line under `enabled_policy_types` means stop: the list is the whole list, and a type missing from it is switched off. After the apply, the effective policy's `default` reads back as `optOut`:

```sh
aws organizations describe-effective-policy --policy-type AISERVICES_OPT_OUT_POLICY --query EffectivePolicy.PolicyContent --output text
```

`terraform.tfvars` and any `*.tfstate` are gitignored. The state bucket holds secrets: it is versioned, encrypted, public access is blocked, and only the CI roles and the maintainer can read it.

About 24 hours after the first apply the `Project` tag shows up in Cost Explorer; activate it as a cost allocation tag then (it cannot be activated before it has appeared in billing data, which is why it is not a resource here):

```sh
aws ce update-cost-allocation-tags-status --cost-allocation-tags-status TagKey=Project,Status=Active
```

## After bootstrap: GitHub

The bootstrap outputs are not secret, so they go into repository **variables**. CI reads `vars.*`; no AWS credential exists in any repository or environment secret.

```sh
cd infra/bootstrap
gh variable set AWS_REGION --body eu-central-1
gh variable set TF_STATE_BUCKET --body "$(tofu output -raw state_bucket)"
gh variable set AWS_PLAN_ROLE_ARN --body "$(tofu output -raw ci_plan_role_arn)"
gh variable set AWS_APPLY_ROLE_ARN --body "$(tofu output -raw ci_apply_role_arn)"
gh variable set AWS_PERMISSIONS_BOUNDARY_ARN --body "$(tofu output -raw permissions_boundary_arn)"
```

The apply roles trust GitHub environments and nothing else: `kuutti-ci-apply` trusts `environment:prod`, so the production approval lives in GitHub's environment protection, not in AWS, and `kuutti-ci-apply-staging` trusts `environment:staging` on `main` (ADR-083). Create the environments with the same names (the GitHub Terraform provider is not adopted; `infra/github/` stays empty until that question is settled):

```sh
R=repos/kuutti-ry/kumpa-app
# staging: deployable from main only, no reviewers
gh api -X PUT "$R/environments/staging" --input - <<'JSON'
{"wait_timer":0,"reviewers":[],"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
JSON
gh api -X POST "$R/environments/staging/deployment-branch-policies" --input - <<'JSON'
{"name":"main","type":"branch"}
JSON

# prod: the maintainer approves, main and tags v* only
gh api -X PUT "$R/environments/prod" --input - <<'JSON'
{"wait_timer":0,"prevent_self_review":false,"reviewers":[{"type":"User","id":9991098}],"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
JSON
gh api -X POST "$R/environments/prod/deployment-branch-policies" --input - <<'JSON'
{"name":"v*","type":"tag"}
JSON
gh api -X POST "$R/environments/prod/deployment-branch-policies" --input - <<'JSON'
{"name":"main","type":"branch"}
JSON

# check
gh api "$R/environments" --jq '.environments[] | {name, rules: [.protection_rules[] | {type, reviewers: [.reviewers[]?.reviewer.login]}]}'
for e in staging prod; do gh api "$R/environments/$e/deployment-branch-policies" --jq ".branch_policies[] | \"$e: \\(.type) \\(.name)\""; done
```

Staging's own role is a variable of its environment, which wins over the repository's of the same name in that environment's jobs:

```sh
gh variable set AWS_APPLY_ROLE_ARN --env staging --body "$(tofu output -raw ci_apply_staging_role_arn)"
```

`9991098` is the maintainer's user id (`gh api users/superseacat --jq .id`). `prevent_self_review` stays off while the maintainer is the only reviewer.

**The deploy button** (`deploy-button.yml`, ADR-049 §7) rests on these two settings of `prod`, which no workflow can make for itself. The reviewer: the maintainer alone, as above, with `prevent_self_review` false (self-review allowed, or nobody could approve the maintainer's own deploy), is the maintainer's rule of 2026-12-24, by which a backup's deploy waits for the maintainer and the maintainer's waits for nobody; with more reviewers and self-review allowed, each of them can approve a run they started. Read it back with the check above. The refs: `prod` admits `main` beside `v*` tags, so the button reaches production from `main` (both settings made on 2026-12-25). That lets every workflow on `main` that names `prod` ask for it (`eas-build.yml` with the profile `production`, `admin-deploy.yml`, `infra-oidc.yml`'s gate), each still behind the reviewer; what is on `main` got there through a pull request. Who may start a production deploy is the list in `deploy-button.yml` itself, changed by a pull request.

### Ruleset switch (#8, last)

With the checks on `main`, the ruleset `23053522` carries a pull-request rule and the required checks, and direct pushes have ended. Code-owner review stays off: the only code owner is the maintainer, and an author cannot approve their own pull request, so requiring it would block every merge.

```sh
gh api -X PUT repos/kuutti-ry/kumpa-app/rulesets/23053522 --input - <<'JSON'
{"name":"Protect main","target":"branch","enforcement":"active",
 "bypass_actors":[{"actor_id":5,"actor_type":"RepositoryRole","bypass_mode":"always"},{"actor_id":6462905,"actor_type":"Integration","bypass_mode":"pull_request"}],
 "conditions":{"ref_name":{"include":["~DEFAULT_BRANCH"],"exclude":[]}},
 "rules":[
  {"type":"deletion"},{"type":"non_fast_forward"},{"type":"required_linear_history"},
  {"type":"pull_request","parameters":{"required_approving_review_count":1,"dismiss_stale_reviews_on_push":true,"require_code_owner_review":false,"require_last_push_approval":false,"require_extra_approval_for_unattributed_changes":true,"required_review_thread_resolution":false,"allowed_merge_methods":["squash"]}},
  {"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":true,"required_status_checks":[
   {"context":"typecheck"},{"context":"lint"},{"context":"test-api-packages"},{"context":"test-mobile"},{"context":"i18n"},{"context":"licenses"},{"context":"audit"},{"context":"scenarios"},{"context":"schema-drift"},{"context":"compose"},{"context":"issue-link"},{"context":"workflows"},{"context":"DCO sign-off"},{"context":"TruffleHog"}]}}
 ]}
JSON
```

The rules above are the live ones as of 2026-09-26: fourteen checks, `i18n` (#13) and `licenses` (#16) among them; one approving review since the `contributors` team got write (2026-09-25), and one more for changes no person is attributed to, such as a pull request Copilot's coding agent wrote (`require_extra_approval_for_unattributed_changes`); approvals are dismissed when new commits arrive; squash merges only. `dependency review` runs on every pull request without being required. The ruleset on GitHub is the source of truth (`gh api repos/kuutti-ry/kumpa-app/rulesets/23053522`), and a PUT replaces all of it, `bypass_actors` included: the snippet carries the live value, repository role 5 (admin) bypassing always and the App of Dependabot's merges on pull requests only (6462905, the App's ID; ADR-087), which only an admin token can read back, so compare before a PUT. `required_review_thread_resolution` is off, although #8 item 7 asked for it: with a bot reviewing pull requests (Copilot did, until 2026-09-29), an unresolved bot thread would block every merge until someone clicked; turning it on is a one-line change here and in the live rule, the maintainer's call. A change to the ruleset updates this snippet, `CLAUDE.md` (Git) and `CONTRIBUTING.md` in the same pull request.

### Dependabot's merges (ADR-087), maintainer only

`dependabot-merge.yml` merges Dependabot's green minor and patch updates here and on the website as a GitHub App. On since 2026-12-30; these are the steps that made the App, for making it again:

1. Organisation settings, Developer settings, GitHub Apps, New GitHub App. Name `kumpa-dependabot-merge`, homepage the repository, no webhook, only on this account. Repository permissions: Checks read; Contents, Pull requests and Workflows read and write. No event.
2. In the App's Credentials, Workload federation, New policy: repository `kuutti-ry/kumpa-app`, workflow file `.github/workflows/dependabot-merge.yml`, branch `main`, the events `schedule` and `workflow_dispatch`. One policy and no wider one: it is all that decides who may be the App. Generate no private key; if GitHub made one, keep no copy.
3. Install App, on `kumpa-app` and `kumpa-app-site` alone.
4. In the ruleset Protect main, Bypass list, add the App with **For pull requests only**. By click and not with the snippet above, whose PUT replaces the whole rule.
5. `gh variable set DEPENDABOT_MERGE_CLIENT_ID --repo kuutti-ry/kumpa-app --body <the App's client ID>`, then `gh workflow run dependabot-merge.yml --repo kuutti-ry/kumpa-app` says what it would merge, and the same with `-f dry_run=false` merges. A token that does not reach a repository, or a merge the ruleset refuses, turns the run red and merges nothing.

To stop it, delete the variable. An App that is no longer wanted also leaves the ruleset's bypass list.

### Hardening settings (#16), maintainer only

Settings of the repository and the organisation exist only on GitHub, so the commands live here; `export.yml` copies the results out weekly. An agent never runs these (CLAUDE.md, Git).

**Tag ruleset.** A `v*` tag deploys production, so creating, moving and deleting one is for repository admins only:

```sh
gh api -X POST repos/kuutti-ry/kumpa-app/rulesets --input - <<'JSON'
{"name":"Protect release tags","target":"tag","enforcement":"active",
 "bypass_actors":[{"actor_id":5,"actor_type":"RepositoryRole","bypass_mode":"always"}],
 "conditions":{"ref_name":{"include":["refs/tags/v*"],"exclude":[]}},
 "rules":[{"type":"creation"},{"type":"update"},{"type":"deletion"}]}
JSON
```

`actor_id` 5 is the built-in repository admin role. Check: a member with write access and no bypass is refused when pushing `v0.0.0-test`, with the rule named in the error.

**Immutable releases.** Once a release is published, nobody adds, replaces or removes a file of it or moves its tag, an admin included, and GitHub signs a statement of its tag, its commit and its files' digests. On since 2026-12-24:

```sh
gh api -X PUT repos/kuutti-ry/kumpa-app/immutable-releases
```

Check: `gh api repos/kuutti-ry/kumpa-app/immutable-releases` shows `enabled` true, and `gh release verify <tag>` reads a release's statement. It takes hold when a release is published and a draft stays free, so a release from before is set to draft and published again (`gh release edit <tag> --draft`, then `--draft=false`; its page and files answer 404 in between). A published release's title and notes can still be edited and the release deleted, but its tag name is never free again: a `v*` release published by mistake costs that version, and a wrong file in a copy of libvips' sources costs that copy's name, which is why that one is looked at as a draft first (`apps/api/notices/README.md`). Scorecard's Signed-Releases check (`scorecard.yml`) looks at the last five releases, those with files alone, and counts an immutable one as it counts one with a provenance file; no file is signed with a key of ours.

**Code scanning, secret scanning, Actions allow-list:**

```sh
R=repos/kuutti-ry/kumpa-app
gh api -X PATCH "$R/code-scanning/default-setup" -f state=configured -f 'languages[]=actions' -f 'languages[]=javascript-typescript'
gh api -X PATCH "$R" --input - <<'JSON'
{"security_and_analysis":{"secret_scanning_non_provider_patterns":{"status":"enabled"},"secret_scanning_validity_checks":{"status":"enabled"}}}
JSON
gh api -X PUT "$R/actions/permissions/selected-actions" --input - <<'JSON'
{"github_owned_allowed":true,"verified_allowed":false,"patterns_allowed":[
 "docker/build-push-action@*","docker/setup-buildx-action@*","docker/metadata-action@*","docker/login-action@*",
 "trufflesecurity/trufflehog@*","ossf/scorecard-action@*"]}
JSON
```

"Any verified creator" is a far larger set than the six we run. `actions/*` and `github/*` (checkout, cache, setup-python, dependency-review, attest-build-provenance, codeql-action) stay allowed as GitHub-owned. After the change every workflow must still run green on `main`; a workflow that names an action outside the list fails at start-up with the action named.

**Actions approve nothing.** "Allow GitHub Actions to create and approve pull requests" is off for the organisation since 2026-11-07 (#609, the audit's record 5): with it on, a workflow pushed to any branch by a member with write could approve its author's pull request with `GITHUB_TOKEN`, and so could the pull-request jobs that hold `pull-requests: write` to comment. Read it back per repository: `gh api repos/kuutti-ry/kumpa-app/actions/permissions/workflow` shows `can_approve_pull_request_reviews` false. No workflow approves; `auto-approve.yml` went with the decision, and the maintainer merges their own pull requests with the admin bypass (`docs/architecture/delivery.md`, Open).

**Organisation** (an owner; `gh auth refresh -s admin:org` to read these through the API). Verify `kuutti.app`: Settings, Verified and approved domains, Add a domain; put the record name and code into `infra/bootstrap/terraform.tfvars` (`github_domain_verification`), `tofu apply` in `infra/bootstrap`, then press Verify. New-repository security defaults (Dependabot alerts, secret scanning, push protection) on. Third-party application access restricted, applications approved by an owner. Fine-grained personal access tokens require approval; classic tokens have no access to the organisation. Organisation Actions policy equal to the repository's. Review the six members: role in the organisation, role on this repository, nobody holding more than the work needs; write the result into #16.

**Build provenance.** `build.yml` signs a provenance attestation for every image it pushes from `main`, and again under the tag when a release retags that digest (job `attest`). Three jobs come before it, so that the right to write the registry never shares a runner with a build, an install or the image a commit makes (#25): `image` builds the image once and smoke-tests it out of a registry on the runner, for every event and with no scope beyond reading the repository; `release gate` runs a release's install and its catalogue and consent checks, with no credential; and `push`, for `main` and `v*` tags alone, holds `packages: write`, checks out `.github/scripts` and nothing else, and copies the image that was tested into GHCR by its digest, or retags `main`'s for a release (`push-image.sh`, `reuse-main-image.sh`). The image reaches it as an artifact of the run, which it opens only under the SHA-256 the `image` job answered with. That is how `main` has the file: a branch's own copy sets its own scopes, which is why an image is taken by its attestation and never by its tag. The workflows make the check below themselves, with `--source-digest <commit>` as well (`.github/scripts/attested-digest.sh`): the deploy button before it deploys, and a release before it retags `main`'s image, by the attested digest and never by the commit's tag (`reuse-main-image.sh`). `build.yml` hands its deploys, its attestation and the release draft the digest its own run pushed or verified, so no workflow is told a tag. A release of a commit `main` built stops in its `image` job, at the step "Which image a release takes", with nothing retagged and nothing built, when the commit's tag names an image without that attestation, and when it names none. That job waits for nobody, the release gate included, and reads only, so a rehearsal tag makes the check too, and its log names the digest a release would take: a release takes `main`'s image and never builds one of its own for a commit of `main`. If `main`'s Build has not pushed and attested the image yet, run the tag's job again once it has; if its `attest` job failed, re-run that job alone, since a re-run of the whole Build pushes another digest under staging. A `push` job that failed is re-run alone in the same way, within the day its run keeps the image job's artifact: it pushes the digest that was tested, and builds nothing. Otherwise somebody put the image there or took it away, and that is the first thing to find out. Only a tag on a commit `main` never ran Build for, such as a hotfix, builds its own image, pushed under the release tag alone and attested from the tag: `:<sha>` is `main`'s name for its image. Before deploying an image by hand, in a recovery, check that it is one of ours, built by that workflow from that ref at that commit, and deploy the digest the check names, never the tag it was asked by:

```sh
# an image of main: prints its digest, or says why not. Deploy ghcr.io/kuutti-ry/kuutti-api@sha256:<it>.
IMAGE=ghcr.io/kuutti-ry/kuutti-api COMMIT_SHA=<full sha> REPOSITORY=kuutti-ry/kumpa-app .github/scripts/attested-digest.sh
# the same check, written out
gh attestation verify oci://ghcr.io/kuutti-ry/kuutti-api:<sha> --repo kuutti-ry/kumpa-app \
  --signer-workflow kuutti-ry/kumpa-app/.github/workflows/build.yml --source-ref refs/heads/main --source-digest <full sha>
# a release: oci://...:vX.Y.Z with --source-ref refs/tags/vX.Y.Z and the tag's commit
```

Without `--source-digest` the check passes for any image `main` ever built: a commit's tag moved to an older build would deploy the older build.

An image built from 2026-10-03 to 2026-11-16 was attested while this repository was `kuutti-ry/kuutti-app` (#702): verify it with `--repo kuutti-ry/kuutti-app --signer-workflow kuutti-ry/kuutti-app/.github/workflows/build.yml`. An image built before 2026-10-03 was attested when the organisation was still `kuutti-fi` (#110), and its certificate says so: verify it with `--repo kuutti-fi/kuutti-app --signer-workflow kuutti-fi/kuutti-app/.github/workflows/build.yml`, at the image's present path `ghcr.io/kuutti-ry/kuutti-api`. With the new name it is refused. The old name proves less than it did, because a name can change hands and the IDs cannot: for such an image, read the IDs the certificate carries as well and hold them against this repository's (`gh api repos/kuutti-ry/kumpa-app --jq '{repo_id: .id, owner_id: .owner.id}'`):

```sh
gh attestation verify oci://ghcr.io/kuutti-ry/kuutti-api:<sha> --repo kuutti-fi/kuutti-app \
  --signer-workflow kuutti-fi/kuutti-app/.github/workflows/build.yml --source-ref refs/heads/main \
  --format json --jq '.[].verificationResult.signature.certificate | {sourceRepositoryIdentifier, sourceRepositoryOwnerIdentifier}'
```

`--repo` alone is not enough: a pull request from this repository runs its own copy of `build.yml`, which can give itself the scopes `main`'s copy withholds from a pull request's jobs, and could push and attest an image under any tag. Its certificate carries `refs/pull/<n>/merge`, so `--source-ref` refuses it, and `--signer-workflow` refuses any other workflow file. Images built before #16 landed have no attestation.

**A deploy by hand, and a migration the database refuses (#722, ADR-075).** Between release tags production is deployed by the button (`deploy-button.yml`, ADR-049 §7), which makes the check above itself, with the source commit as well, and gives Dokploy the attested digest. By hand is for a recovery in which GitHub cannot deploy: it deploys the verified image with `.github/scripts/dokploy-deploy.sh` (the environment's `DOKPLOY_URL`, `DOKPLOY_TOKEN` typed in with `read -rs DOKPLOY_TOKEN && export DOKPLOY_TOKEN` so it is never on a command line, `DOKPLOY_APPLICATION_ID`, and `IMAGE` by the verified digest, `ghcr.io/kuutti-ry/kuutti-api@sha256:<digest>`, so that a tag moved after the check deploys nothing else). It is done only when `API_URL=<the environment's API> COMMIT=<short sha> .github/scripts/wait-healthy.sh` says so, the same check `deploy.yml` runs after it. Dokploy reports a deployment as finished once Swarm has the new task's spec, whether or not that task ever starts. On 2026-11-17 it said finished while the new image's boot had stopped in its migrations, and `/health` went on naming the old commit. The commit `/health` names is the proof, never Dokploy's word.

Before a release whose image carries migrations the database has not run, take the manual snapshot (`.claude/rules/db.md`): `aws rds create-db-snapshot --db-instance-identifier kuutti-prod --db-snapshot-identifier kuutti-prod-before-<the tag, dots as dashes>`, deleted within 35 days like every snapshot taken by hand (#190).

The boot applies each pending migration in its own transaction, in the journal's order. When the database refuses one, the new task exits before it listens. The last lines of `sudo docker service logs --tail 50 <env>-api-<id>` read `Error: migration <tag> failed and was rolled back; this run applied <n> before it`, with the database's error under `[cause]`, by its kind alone (its code, and the schema, table, column and constraint it names), never its words, which can quote a row. Those `<n>` migrations stay applied, with their lines in the journal; the refused one and every later one are not applied. Swarm keeps the old task, which now serves a database ahead of its own schema. Its `/health` names its own commit and says `migrations: current`, because it reads the database against its own shorter journal. Read the cause. The fix lands on `main` and comes with a new tag, and its boot carries on from the refused migration. If `db-audit-owner.sh <env> release` was run for this release (the audit table's role boundary, under Photo moderation), run `db-audit-owner.sh <env>` again meanwhile, so the audit log is not left the application role's. If the old image cannot serve the database where it stopped, the snapshot is the way back: `docs/runbooks/incident.md`, Bringing a restored database into service. A boot whose connection drops midway (an RDS reboot or failover) logs the connection's error instead; what committed is what `drizzle.__drizzle_migrations` holds, and the next boot carries on from there.

### Restoring from an export

`export.yml` writes `s3://<state bucket>/github-export/<date>/` every Sunday: `issues.json`, `issue-comments.json`, `pulls.json`, `pull-comments.json`, `pull-reviews.json`, `milestones.json`, `labels.json`, `rulesets.json`, `environments.json`, `environment-branch-policies.json`, `manifest.json` and `repository.bundle`. Its role (`kuutti-ci-export`) trusts the `main` branch only, can add objects under that prefix and nothing else, and cannot delete; the bucket is versioned and replaced versions are kept a year. After applying the bootstrap, once: `gh variable set AWS_EXPORT_ROLE_ARN --body "$(cd infra/bootstrap && tofu output -raw ci_export_role_arn)"`; the workflow stays dormant until then. To restore into a new or scratch repository (`NEW=owner/name`, signed in with `pnpm aws:login`):

```sh
B=$(cd infra/bootstrap && tofu output -raw state_bucket)
# One version per object is the rule: a second version under a date means something overwrote the export.
aws s3api list-object-versions --bucket "$B" --prefix "github-export/<date>/" --query 'Versions[].[Key,VersionId,IsLatest,LastModified]' --output table
aws s3 cp "s3://$B/github-export/<date>/" export/ --recursive
git clone export/repository.bundle restored && git -C restored remote set-url origin "https://github.com/$NEW.git" && git -C restored push --all origin && git -C restored push --tags origin
jq -c '.[] | {name, color, description}' export/labels.json | while read -r l; do gh api -X POST "repos/$NEW/labels" --input - <<< "$l" || true; done
jq -c '.[] | {title, state, description, due_on}' export/milestones.json | while read -r m; do gh api -X POST "repos/$NEW/milestones" --input - <<< "$m"; done
# Every number from 1 to the highest, so that #n stays #n while nothing else has been created. Pull requests
# are in the list too (they have a pull_request key) and come back as placeholder issues; a number GitHub no
# longer has (deleted, such as #158 and #230) gets a placeholder of its own. A number the list holds twice
# (a page shifted during the export) comes back once.
jq -c 'INDEX(.number) as $by | range(1; (map(.number) | max) + 1) as $n | $by["\($n)"] as $i
  | if $i then {title: $i.title, body: (($i.body // "") + "\n\n_Restored from the export; originally #\($n) by @\($i.user.login), \($i.created_at)._"), labels: [$i.labels[].name]}
    else {title: "#\($n): not in the export", body: "Deleted on GitHub before the export; kept so that the numbers after it stay theirs.", labels: []} end' export/issues.json \
  | while read -r i; do gh api -X POST "repos/$NEW/issues" --input - <<< "$i" --jq .number; sleep 1; done
jq -c '.[] | del(.id, .source, .source_type, .node_id, ._links, .created_at, .updated_at, .current_user_can_bypass)' export/rulesets.json | while read -r r; do gh api -X POST "repos/$NEW/rulesets" --input - <<< "$r"; done
```

Comments (`issue-comments.json`, each with its `issue_url`) are posted the same way through `repos/$NEW/issues/<n>/comments`; closed issues and the placeholders of missing numbers are closed afterwards with `gh issue close`. A pull request cannot come back as one under its number (an open one can be opened again from its branch, under a new number): its placeholder issue keeps the number and the body, and `pulls.json` is the record of the rest. There `state` is open or closed, and a pull request was merged when `merged_at` is set; only then is `merge_commit_sha` the commit that landed on `main`, while for a closed, unmerged one it is a test merge that is not in the bundle. Of its branches the names and head SHAs are kept; a merged branch's own commits are not in the bundle, since the branch is deleted on merge. The comments on its diff (`pull-comments.json`, with `path`, `line` and `diff_hunk`, a reply naming its parent in `in_reply_to_id`) carry a `pull_request_url` and are posted on the placeholder like the issue comments, with the path and the line written into the text. So are its reviews (`pull-reviews.json`), with the verdict (`state`), the reviewer and `submitted_at` in front of the text; a `COMMENTED` review with an empty body is only the envelope of its diff comments and is skipped, since GitHub refuses an empty comment. An export whose `issues.json` holds no pull request cannot keep the numbering; the workflow fails such a run (#16; the first export, of 2026-10-25, was one). Environment protection rules are re-created with the `PUT .../environments/<name>` commands of this file; `environments.json` is the record of what they were. Secrets are not in the export and never can be: they are re-entered from the password manager (`docs/runbooks/custody.md`).

## Verify

`.github/workflows/infra-oidc.yml` keeps four properties of the CI roles proven on every infrastructure change: the plan role is assumable from a pull request and from `main`, it cannot decrypt a SecureString even though `ReadOnlyAccess` would allow it, it is refused every other read that `ci_plan_deny_data` denies (`.github/scripts/plan-role-denies.sh`, with one probe per denied action), and the apply roles and staging's box may do what the table of `.github/scripts/apply-roles.sh` says and no more, by IAM's policy simulator (ADR-083). A policy declared but not yet applied fails it until the bootstrap is applied. It needs one throwaway parameter:

```sh
aws ssm put-parameter --name /kuutti/ci-check/secret --type SecureString --value not-a-secret
```

The environment gates are checked by dispatching the same workflow with the `gate` input: from `main` or a `v*` tag with `gate=prod` the job waits for the reviewer before assuming `kuutti-ci-apply`; from `main` with `gate=staging` it assumes `kuutti-ci-apply-staging` and is refused production's role and production's state; from any other branch with `gate=staging` GitHub refuses the ref before the job starts. Delete a tag made for this afterwards. Run the staging gate again after any change of a role's trust: the simulator cannot judge one.

Done when: `aws iam get-account-summary` shows MFA on and no access keys; the test notification arrived; `tofu plan` in `bootstrap/` on the S3 backend shows no changes and no local state file exists; the workflow is green on a pull request with `AccessDenied` visible in the decrypt step; both gate checks behaved; `gh variable list` shows the five variables, `gh variable list --env staging` staging's own `AWS_APPLY_ROLE_ARN`, and `gh secret list` shows no AWS credential; Billing shows the paid plan.

## Environments

```sh
cd infra/envs/staging
tofu init -lockfile=readonly
tofu plan
```

The same in `infra/envs/prod`. Applies run through CI (#8): plans on every pull request, staging on merge to `main`, production only after approval on the `prod` GitHub environment. A local plan needs the SSO session; a local apply is not the path, except for what staging's role leaves to the maintainer (below).

### CI

| workflow | trigger | role | does |
|---|---|---|---|
| `infra.yml` | pull requests and `main` touching `infra/**` | `kuutti-ci-plan` | `fmt` for everything, `validate` and `plan` for `envs/staging` and `envs/prod`; each plan is a sticky comment on the pull request; on `main` it then applies `envs/staging` from the `staging` environment with `kuutti-ci-apply-staging` |
| `infra-prod.yml` | `v*` tags, or manually on `main` | `kuutti-ci-apply` | applies `envs/prod` after the `prod` reviewer approves. Manual runs allow a reviewed API step (#741) or creation of the two mail alarms (#196) |
| `updates-rollback.yml` | by hand on `main` | `kuutti-ci-apply`, behind `prod`'s reviewer | brings production's app back to an earlier signed update (ADR-088 §7, `docs/runbooks/incident.md`) |
| `infra-oidc.yml` | changes under `infra/**` | `kuutti-ci-plan` | proves the plan role still cannot decrypt a SecureString, nor make any read `ci_plan_deny_data` denies, and that the apply roles may do what `apply-roles.sh` says (Verify, above) |
| `eas-build.yml` | `main` (fingerprint changed), `v*` tags, by hand | none (GitHub environment `staging` or `prod`) | native builds on EAS: `development` when the fingerprint of `main` differs from the last development build's, `production` on a tag, `preview` and `staging` by hand; links on the pinned builds issue (`apps/mobile/README.md`) |
| `build.yml` | every push and pull request | none | builds the API image on arm64 and smoke-tests it, in a job that may write nothing; a second job, for `main` and tags alone, holds `packages: write` and pushes that image by its digest as `ghcr.io/kuutti-ry/kuutti-api:<sha>` and `:main` (a pull request's image is built and tested, never pushed, ADR-070; its push is rehearsed against a registry on the runner), and on a tag, after the release gate's own job, retags `main`'s image as `:vX.Y.Z`, by its digest and only on its attestation from `main` at the tag's commit (Build provenance); then it calls `deploy.yml` with the image by its digest (Dokploy, `/health`, then the EAS Update to the environment's channel, #10), `admin-deploy.yml` and, for tags, `release.yml` |
| `admin-deploy.yml` | called by `build.yml` after each deploy; by hand from `main` or a `v*` tag | none for the build; the environment's apply role for the upload (`kuutti-ci-apply-staging`, or `kuutti-ci-apply` behind `prod`'s reviewer) | builds the moderation panel against the environment's API in a job that holds no credentials, and a second job syncs that build to the root of the panel's bucket (never under `fonts/`), invalidates the distribution and checks the served page, its headers and the API's CORS for the panel's origin (ADR-025 §5) |

OpenTofu and the OIDC exchange are installed by `.github/scripts/install-tofu.sh` and `aws-oidc.sh`; no third-party action touches credentials. The bootstrap is neither planned nor applied by CI: its inputs are in the maintainer's tfvars, and its plan is the maintainer's drift check.

The staging apply and the staging deploy run only while the repository variable `STAGING_ENABLED` is `true` (`gh variable set STAGING_ENABLED --body true`). Until the maintainer sets it, every merge plans and builds but applies and deploys nothing: staging starts when there is something to deploy, prod at a `v*` tag (first applied by the rehearsal tag of 2026-10-24, ADR-049).

### Staging's own apply role (ADR-083)

`apply staging` runs with nobody asked, so its role, `kuutti-ci-apply-staging` (`bootstrap/apply-staging.tf`), may write on staging's resources alone, from an allow-list. Two things follow.

**A refused write.** `apply staging` goes red with `AccessDenied` (or `UnauthorizedOperation`) and the action's name. If the write is staging's own, and not one of the next paragraph's: add the action to `apply-staging.tf`, held to staging as its neighbours are and never to `*`, and a row for it to `.github/scripts/apply-roles.sh`, with a row that refuses the same write on production; the maintainer applies the bootstrap and runs the job again. A cache, origin-request or response-headers policy or a health check that was replaced has a new id: write it in `staging_pinned`. A right for the box's role goes into `kuutti-boundary-staging` in the same file, and is applied before the change that uses it: a gap there turns no run red, the call is refused on the box.

**What the role leaves to the maintainer.** CloudFront's distributions, functions, signing keys and new policies, certificates, metric filters, the edge's web ACL, saved log queries, rebuilding the box, a new IAM role, a snapshot or a restore, and the alarm that reboots the box (why: ADR-083 §4). A merge that changes one turns `apply staging` red, and the rest is applied from the maintainer's own machine, with the two inputs CI gives, or the plan takes the alert mail's subscription and the testers away. Read the diff of `infra/` and the plan first, for anything named or numbered as production's: this apply has every right, and staging's state is a file the staging role may write. For the same reason `init` takes `-lockfile=readonly`: without it, it installs any provider the state names, and the plan runs it. If it stops at "Provider dependency changes detected", do not go on: look at what the state names (`aws s3 cp` it to a file, never `tofu`).

```sh
cd infra/envs/staging && git switch main && git pull && tofu init -lockfile=readonly
export TF_VAR_alert_email="$(gh variable get ALERT_EMAIL)" TF_VAR_mail_recipients="$(gh variable get MAIL_TESTERS)"
tofu plan -out=plan.bin     # with -replace=… for a rebuild
tofu apply plan.bin
```

Both environments' API names are aliases of a CloudFront distribution, production's from its media cutover (Media, below). Behind it Caddy terminates production's TLS for the origin (ADR-079).

Each environment composes the three modules (#7, TD-19) and the panel's host (#313, ADR-025):

| module | creates | notes |
|---|---|---|
| `network` | VPC /16, a public subnet for the box and an empty one in the second zone (ADR-078 §4), two private subnets, DB subnet group, `api` and `db` security groups | no NAT; `db` admits 5432 from the `api` group only; port 22 only for `ssh_cidrs`, empty by default |
| `failover` | Optional automatic server replacement (ADR-079, #741). Both environments start in `off`. See [activation and reversal](#automatic-api-replacement-741). |
| `data` | RDS PostgreSQL 17, single-AZ on staging and Multi-AZ in production (`multi_az`, ADR-078 §1), gp3 20→100 GB, 35-day PITR, `rds.force_ssl=1`, Extended Support declined, master password held by AWS | staging `db.t4g.micro`, prod `db.t4g.small` with deletion protection and a final snapshot |
| `compute` | t4g.small on staging, t4g.medium in production, Ubuntu 24.04 arm64, Elastic IP, IMDSv2, instance role `kuutti-api-<env>` under the boundary, log group `/kuutti/<env>/api`, first-boot script installing Dokploy | the account-wide Session Manager preferences and their log group, `/kuutti/ssm-sessions`, are the bootstrap's (`sessions.tf`, ADR-083) |
| `admin` | private bucket `kuutti-admin-<env>-<account>`, CloudFront distribution on `admin.staging.<domain>`, or `admin.<domain>` in production, with the panel's headers and the path fallback, ACM certificate in us-east-1, alias records | Admin panel, below |

The composition then writes the non-secret parameters `app-env`, `log-level`, `db-host`, `db-port`, `db-name`, `db-user` under `/kuutti/<env>/`, and, once `telia_client_id` has a value, `oidc-issuer`, `oidc-client-id`, `oidc-redirect-uri` and `oidc-acr-values` (#32, `docs/vendors/telia.md`); the API turns them into `APP_ENV`, `DB_HOST` and so on at boot and composes `DATABASE_URL` with `sslmode=require`.

Every IAM role declared in an environment or module sets `permissions_boundary`: production's to the bootstrap output `permissions_boundary_arn`, without which `kuutti-ci-apply` refuses to create a role, and staging's to `kuutti-boundary-staging`, the one boundary under which `kuutti-ci-apply-staging` may change the box's role (ADR-083). The plan role cannot read secrets, logs, or object data, only resource metadata and state.

### Media (#48, ADR-005)

`modules/media` puts CloudFront in front of the API and a private S3 bucket, `kuutti-media-<env>-<account>` (SSE-S3, versioning off for erasure). The API writes and removes the variants under `media/`. CloudFront serves `/media/*` with signed URLs and sends other application requests to the API. The module supplies the key group, ACM certificate in us-east-1, DNS aliases and web ACL. With `media_enabled` on, the environment writes `s3-bucket`, `media-url-base` and `cloudfront-key-pair-id` under `/kuutti/<env>/`. The API reads these and the private signing key at boot. Profile photo URLs last fifteen minutes, conversation photos up to twenty (ADR-031 §10).

**Hosts and certificates (#703, ADR-072, ADR-079).** Staging already serves photos. Its distribution also fronts `dokploy.staging.kumpa.fi`, which Traefik routes by the forwarded Host (#198). Production runs Caddy and has retired Dokploy. Its distribution uses `origin.api.kumpa.fi`. Every host is under `kumpa.fi` alone (Two names, below). In both environments `/.well-known/acme-challenge/*` reaches the box on port 80 with the viewer's Host, without cookies, other viewer headers or query strings. This allows HTTP-01 renewals through CloudFront. Each origin's DNS record points directly at the box for its own challenge.

**Rate limits and origin proof (#52, ADR-008 §5, ADR-066).** With `cloudfront_only_ingress`, the box accepts HTTPS from the CloudFront prefix list. That list covers every distribution. To identify ours, `modules/media/origin-proof.js` removes any viewer-supplied `x-kuutti-origin` and sets it from `origin-secret` in the store `kuutti-<env>-origin-proof` on the default behaviour. The API compares it with the SecureString `/kuutti/<env>/origin-secret`. In `cloudfront` mode it trusts `CloudFront-Viewer-Address` only with a valid proof and refuses to boot without the secret. OpenTofu declares the store and function. The maintainer writes both copies after applying the plan role's read denial in bootstrap ([rotation §17](../docs/runbooks/rotation.md), ADR-001).

The API's `traefik` setting uses the last hop in `X-Forwarded-For`, including when Caddy is the proxy. Leaving it on behind CloudFront makes viewers on the same edge share a rate limit. Staging switched to `cloudfront` in 0.110.1 (#198). To reverse the switch, restore `trusted_proxy = "traefik"` and restart the API before opening 443 again.

**Production cutover (#25, maintainer only).** Done on 2026-12-28 (#902), while each host still had two names; the steps stay as they were taken. The maintainer [compared the two copies by digest and redeployed on 2026-12-24](https://github.com/kuutti-ry/kumpa-app/issues/25#issuecomment-8039064076). Until the distribution exists, expect `trustedProxy` to be `traefik` and `originProof` to be `missing`. A value of `unset` means the API lacks the secret. Stop if that happens.

1. Generate the signing key offline. Commit only its public half. Keep the private key offline until the approved cutover window. [The API refuses to boot](../apps/api/src/media/wiring.ts) if only some of the signing key, key ID and URL base are present. This also applies to an automatic replacement. Production's pair was made on 2026-12-28 without an offline copy, on the maintainer's word: the private half waits in `/kuutti-ops/prod/cloudfront-signing-key`, which the server's role cannot read, until step 4. A lost one is replaced by a new pair ([rotation §7](../docs/runbooks/rotation.md)). With an offline medium the commands are:

   ```sh
   key='/Volumes/<offline-medium>/kuutti-prod-cloudfront-signing.pem'
   openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$key"
   openssl pkey -in "$key" -pubout -out infra/envs/prod/cloudfront-signing-key.pub.pem
   ```

2. The origin on a replacement and on the running host. [The launch template](envs/prod/failover.tf) adds the origin names with media enabled, so a replacement serves them by itself. [Startup](modules/failover/templates/user_data.sh.tpl) writes the Caddyfile only on first installation, so the running host takes the same line by hand in step 4, as root on that host. Caddy's admin endpoint is off, so it restarts rather than reloads, about a second without answers:

   ```sh
   f=/etc/caddy/Caddyfile
   cp -p "$f" "$f.before-media"
   sed -i 's/^api\.kumpa\.fi, api\.kuutti\.app {$/api.kumpa.fi, api.kuutti.app, origin.api.kumpa.fi, origin.api.kuutti.app {/' "$f"
   grep -c '^api\.kumpa\.fi, api\.kuutti\.app, origin\.api\.kumpa\.fi, origin\.api\.kuutti\.app {$' "$f"   # 1, or stop and put the copy back
   caddy validate --config "$f" --adapter caddyfile && systemctl restart caddy
   ```

3. Review one cutover commit with `media_enabled = true`, `cloudfront_only_ingress = true` and `trusted_proxy = "cloudfront"` in `envs/prod/variables.tf`. Check the plan for the API's alias, `origin.api.kumpa.fi` on the Elastic IP, the three SSM parameters above and the Route 53 probe requiring `"originProof":"valid"`. Allow for an outage: 443 closes and `api.kumpa.fi`'s old record goes before the certificate and the distribution are made, and the API answers again only once step 4's Caddy change has its certificate. Count ten minutes or more, plus up to fifteen for a resolver that asked in between, since the zone lets a missing name be cached that long.
4. In the cutover window, store the matching private key and approve the tag's **infrastructure apply first**. Keep the current API running during the change. Make step 2's Caddy change on the active host when the zone's own name server knows the origin (`dig +short origin.api.kumpa.fi @$(dig +short NS kumpa.fi | head -1)`), since another resolver may still hold the missing name.

   If the apply is refused, or fails before it has written `media-url-base` and `cloudfront-key-pair-id`, the key is alone in SSM and the next start of the API refuses to boot: finish the apply, or delete `/kuutti/prod/cloudfront-signing-key`. The first command below compares the key with the committed public half. A pair that does not match boots and takes uploads, and every photo then answers 403.

   ```sh
   openssl pkey -in "${key:?Set key to the private key path}" -pubout | cmp - infra/envs/prod/cloudfront-signing-key.pub.pem && echo same   # same, or stop
   AWS_PROFILE=kuutti-admin aws ssm put-parameter --name /kuutti/prod/cloudfront-signing-key \
     --type SecureString --value "file://${key:?Set key to the private key path}"
   ```

   A key that waits in `/kuutti-ops` goes from one parameter to the other without a file, is compared in its new place, and leaves the old one:

   ```sh
   export AWS_PROFILE=kuutti-admin
   aws ssm get-parameter --name /kuutti-ops/prod/cloudfront-signing-key --with-decryption --query Parameter.Value --output text |
     aws ssm put-parameter --name /kuutti/prod/cloudfront-signing-key --type SecureString --value file:///dev/stdin
   aws ssm get-parameter --name /kuutti/prod/cloudfront-signing-key --with-decryption --query Parameter.Value --output text |
     openssl pkey -pubout | cmp - infra/envs/prod/cloudfront-signing-key.pub.pem && echo same   # same, or stop
   aws ssm delete-parameter --name /kuutti-ops/prod/cloudfront-signing-key
   ```

5. Check Caddy's origin certificate and the API's name. Before approving the application deploy, `https://api.kumpa.fi/health` must report `"trustedProxy":"traefik"` and `"originProof":"valid"` from the existing API. A server replaced after the apply starts straight in `cloudfront`, which with `valid` is as good. `missing` means no proof arrived. `wrong` means the copies disagree. Verify that a direct connection from outside CloudFront to the box on 443 gets no answer. Then the path Caddy renews its certificates by: `curl -sI http://api.kumpa.fi/.well-known/acme-challenge/probe` answers 308 with `server: Caddy` and an `x-cache` header of CloudFront's. An answer without `server: Caddy` never reached Caddy, and the name's certificate would run out.
6. Approve a deployment with a new image digest. The supervisor leaves an unchanged digest and mode running. Verify `"trustedProxy":"cloudfront"` and valid proof there. Check the boot log's `media` entry for `"mode":"cloudfront"` and `baseUrl` of `https://api.kumpa.fi`. This is the `MEDIA_URL_BASE` for #703. Upload a test profile photo from a phone. Check that the bucket contains only the three variants under `media/<key>/`, that issuance writes a `photo_access` row, and that the signed URL works and returns 403 without the query string or after expiry. The server's hostnames changed, so [Automatic API replacement](#automatic-api-replacement-741) asks for another trial: end the running server on purpose and see its replacement answer, or record that the maintainer leaves it out.

The observability module's `PhotoBudgetRefusals` metric and its alarm (`budget_refusals_per_day`, 100) count the API's `photo refused` lines. To test the alarm on staging, sign in on a phone, set a small `photo_fetches_per_day` in `matching_config` and reload the grid a hundred times, then restore the row as a new version.

**The edge's rate rule (#41, ADR-067).** `modules/media/edge.tf` puts one AWS WAF web ACL, `kuutti-<env>-edge`, in us-east-1 on the distribution, with one rate-based rule: an address past `edge_requests_per_five_minutes` requests in any five minutes (2,000 in both environments, the maintainer's number, in `envs/<env>/main.tf`) is answered 429 at the edge, in the API's envelope (`rate_limited`, `"requestId":"edge"`, `Retry-After: 300`), until its count is under the limit again. It counts everything the distribution sends to the box, the API, staging's Dokploy and the ACME path, except two things named in `modules/media/edge.json`: the path of a signed photo or voice answer, in the exact shapes the API signs (a prefix would let `/media/../health` through, since CloudFront picks the behaviour on the normalised path and sends the raw one), and the two sign-in starts, which the API refuses itself with its redirect (ADR-026 §4). The address is the one CloudFront took the connection from. A request through somebody else's distribution never meets it. The web ACL keeps no log and no sampled request, only metrics, and the plan role is denied the rule's list of the addresses it refuses and the samples (`ci_plan_deny_data`). The maintainer applies the bootstrap before the rule first refuses anybody: before the merge, from the branch, or at the latest before staging's burst test. The IP set `kuutti-<env>-edge-unlimited` holds the addresses the rule does not count: empty, and given the load smoke's runner for the hour of a run by hand (`docs/runbooks/capacity.md`, Before a run, step 8); OpenTofu ignores what is in it. Its alarm, `kuutti-<env>-edge-rate-limited`, is the observability module's, in us-east-1. What each layer catches, the burst test that proves the rule and the alarms, and how to move a number: `docs/runbooks/abuse.md`. Production's web ACL comes with its distribution, at the cutover.

### The demo on staging (#141, ADR-018)

Staging holds no real person: its identities are Telia's test persons (#140) and the synthetic population. The personas' stories, the population and the reset are written from inside the API's container and nowhere else; each command refuses outside it (ADR-018 §3). Reach the container through a Session Manager session on the box (the API runs as Dokploy's `api` application; its container name starts with the application's), or through Dokploy's terminal for that application:

```sh
aws ssm start-session --target "$(tofu output -raw instance_id)"
sudo docker ps --format '{{.Names}}' | grep staging-api   # the task of the api service, staging-api-<id>.1.<task>
sudo docker exec -it <container> node dist/demo-assets.js   # the photos release, public, over HTTPS; again after every deploy
sudo docker exec -it <container> node dist/demo-stories.js
sudo docker exec -it <container> node dist/demo-population.js --env staging --photos   # with the cast (#560), before the reset, which gives the members their likes and chats
sudo docker exec -it <container> node dist/demo-reset.js --env staging
```

The picture cache is the container's own (`/home/node/.cache`), so a deploy empties it: `demo-assets.js` runs again on every new container before the first stories, population or reset, which otherwise refuse and say so. The stories register the fixed personas as a registration would and give the histories, then their conversations, through the API's own service functions; a persona's first login at its test bank (`docs/vendors/telia.md` 1.4) then resumes the account. Run again, the stories change nothing. The population writes the one-pond population and counts the counter anew; `--remove` takes it away. The reset returns the personas to never-registered through the erasure path and gives the stories again (`--bare` for none). None of the three takes a database address or a key: they read staging's parameters as the API does, and a value given by hand is refused. A person without a home is in nobody's pool (ADR-061 §1), so the deploy that brings the home step needs the reset and the population run again, or everybody on staging reads as having no home.

**The reset from GitHub (#613, ADR-018 §8).** `demo-reset.yml` does the first and the last line of the block above for you, every night at 02:17 Helsinki time (#560) and whenever it is started: Actions, Demo reset, Run workflow, from `main`, or `gh workflow run demo-reset.yml`. Each run also undoes what testers did on the personas since the last. It sends the Run Command document `kuutti-staging-demo-reset` (`modules/compute`, declared by `envs/staging` alone with `demo_reset = true`) to the box through the plan role, which the bootstrap allows to send exactly that document to exactly that box (policy `demo-reset`; applied by the maintainer, as every bootstrap change is, and until then the run fails on AccessDenied). The document finds the `api` task, runs `demo-assets.js` and then `demo-reset.js --env staging`, and the run's log and step summary carry the reset's lines. The run is red when not everybody was reset: exit 2 names the personas it spared (a persona with a staff role or a line in the audit log is never reset, ADR-014 §12, so staff on staging sign in as a test person of the bed outside the twenty-five), exit 3 says no `api` container runs; GitHub mails a red scheduled run to whoever last changed its cron line. The stories and the population stay by hand: after a new version of a wording the reset gives the population the consents of the new one (ADR-014 §12), so the population is not written again for it.

### Photo moderation (#49, ADR-006)

The instance role may call `rekognition:DetectModerationLabels`, `rekognition:DetectFaces` and `rekognition:DetectLabels` (`modules/compute`, statement `RekognitionDetect`), the parameter `moderation=rekognition` under `/kuutti/<env>/` switches the API's automatic check on, and the observability module counts the calls from the `photo moderated` log lines (`RekognitionCalls` in the `Kuutti/<env>` namespace). Without the parameter every photo goes to the human queue (and tip signals stay empty).

The same parameter switches on the check of voice answers (ADR-086 §3): the role may call `transcribe:StartStreamTranscription` (statement `TranscribeStream`), and staging's boundary names that one call too (`bootstrap/apply-staging.tf`); production's lets it through as it is. A call that is refused is logged as `voice check failed, a person listens`, and the recording waits in the panel's queue.

Staff are identities with a role (rules/admin.md): the person signs in once through the bank, on the panel (refused, since there is no role yet, but the login is recorded, #202) or in the app; a person the database has never seen signs in to the app once first, since the panel creates nothing (ADR-006 §5). The maintainer then grants the role to the identity at the top of `recent`, from a machine that reaches the database (the Session Manager tunnel of `db-app-role.sh`). The API never logs a `hetu_hmac`; `recent` lists the last five bank logins by it, the app's and the panel's, newest first, with the time of each: check that the top one's is that sign-in's before granting.

A role given, changed or taken away writes a row to the panel's audit log, with the role and in the same transaction (#192, ADR-006 §5), and `--as` says by whom: your own identity id in that environment, never somebody else's. `recent` ends each line with it, and `list` and the panel's Staff screen show the staff's. So you have signed in with your bank there at least once yourself, the first time in the app; for your id, sign in right before and take the line of `recent` whose time is your sign-in's, never simply the top one. The first admin of a database grants themselves, with their own id after `--as`. `list` and `recent` print a hash beside its identity: their output is pasted nowhere. The tool cannot tell who holds the database's address, so the row is as true as what you type. `--by` is the name the Staff screen shows. Giving somebody the role they hold already, or taking away one nobody holds, changes nothing and writes no row.

`--mail` is where the person gets the panel's mail: what waits, each morning, and word of a new report (#929, ADR-089). Leave it out and they get none, which `list` says with "(no --mail)". Grant the same role again with the flag to give or change the address alone; it goes when the role does. Nothing confirms it, so ask the person whether the first mail came: the next morning something waits, or at the next report. On staging the address must be one of `MAIL_TESTERS`, as every recipient's there.

```sh
export DATABASE_URL="postgres://kuutti_app:...@127.0.0.1:15432/kuutti?uselibpqcompat=true&sslmode=verify-ca&sslrootcert=$PWD/apps/api/certs/rds-eu-central-1-bundle.pem"
pnpm --filter @kuutti/db moderator -- recent
pnpm --filter @kuutti/db moderator -- grant <hetu_hmac> moderator --by "<your name>" --as <your identity id> --mail <their address>
pnpm --filter @kuutti/db moderator -- list
pnpm --filter @kuutti/db moderator -- revoke <hetu_hmac> --as <your identity id>
```

The parameters are there because RDS refuses a connection without TLS (`rds.force_ssl`) and, through the tunnel, the host is `127.0.0.1`, a name the server's certificate does not carry. `verify-ca` checks the certificate against the RDS roots bundled with the API and leaves the name out; `uselibpqcompat=true` makes pg read the mode as libpq does, since pg alone treats `verify-ca` as `verify-full` and refuses the connection. `sslrootcert` is absolute because pnpm runs the command from `packages/db`: export the variable from the repository's root.

Revoking ends the person's admin sessions at once. The panel signs in at `/admin/auth/start` and returns to `ADMIN_APP_URL`, which must also be on the CORS allowlist: both are parameters of the environment (`admin_app_url`, `cors_allowed_origins` in `envs/<env>/variables.tf` → `admin-app-url`, `cors-allowed-origins`). On staging the login returns to the hosted panel, `https://admin.staging.kumpa.fi`, and the allowlist is that panel's two names alone (Admin panel, below; ADR-025 §10); a developer's panel at `http://localhost:5173` talks to their own API (`pnpm env:up`), since the bank sends a staging login back to the hosted panel. Production defaults to `https://admin.kumpa.fi`, which must exist before the first release (#25; the API refuses a non-https value there at boot).

The audit table's role boundary (ADR-006, security checklist line 67) is not a migration: migrations run as `kuutti_app`, and Postgres lets an owner hand a table only to a role it could `SET ROLE` into. After the first deploy that created `audit_log`, run

```sh
infra/scripts/db-audit-owner.sh staging
```

which moves the table, its trigger function and its prune to `kuutti_audit` and leaves `kuutti_app` with SELECT and INSERT on the table and EXECUTE on the prune, `audit_log_prune()`: the night's one way to delete a row, and only a row past five years (#714, ADR-076). The API logs `audit boundary` at boot with `enforced: true|false` and warns on staging and production until it is true; `packages/db/src/audit-owner.test.ts` runs the same SQL as a non-superuser in the master role's position on a fresh database.

The owner script first holds the table and its two functions to the shape the migrations leave (ADR-076 §6): while `release` had them in `kuutti_app`'s hands, a trigger, a rule, a policy, an index, a function's body or settings could have been added, and each would run in `kuutti_audit`'s hands at the night's prune. If anything differs, it stops with `audit_log is not as the migrations left it`, hands nothing over and prints the shape it found; the boot keeps warning. Compare that shape with a fresh database's, which `packages/db/src/audit-owner.test.ts` builds (or `pnpm env:up`'s, read with the script's first block as the local superuser), drop what was added, and run the script again. Treat an addition nobody made as an incident (`docs/runbooks/incident.md`). It then takes every grant on the table, its columns and both functions from everybody but the owner and grants `kuutti_app` SELECT, INSERT and EXECUTE on the prune alone, since what `release` let `kuutti_app` grant would otherwise outlast it, and both scripts name nothing outside the catalog in the master's session: `kuutti_app` owns the database, so it can set every session's search path there.

A later migration that touches `audit_log` or one of its two functions would fail as `kuutti_app`, and with it the boot, with the migrations before it applied (ADR-075). The sequence for such a change is: `db-audit-owner.sh <env> release` (ownership back to `kuutti_app`), deploy, `db-audit-owner.sh <env>` again. The pull request that carries the migration says so in its body, and writes the new shape's hash into `db-audit-owner.sql`, which the owner test refuses until it does. Migration 0014, which made the prune, is one (#714).

### Mail

Kumpa sends through SES in eu-central-1 as `Kumpa <noreply@kumpa.fi>` (ADR-072 §7). The address is an alias at the association's Google Workspace, so a reply reaches a person. See ADR-043 and ADR-084 for who gets which message (#385, #196).

- **Domains.** `bootstrap/mail.tf` declares the identity `kumpa.fi`. SES holds the 2048-bit Easy DKIM keys. The zone has three DKIM CNAMEs, the MAIL FROM `mail.kumpa.fi` with MX to `feedback-smtp.eu-central-1.amazonses.com` and SPF `v=spf1 include:amazonses.com -all`. SES refuses to send if the MX fails. DKIM aligns with the From domain under the strict DMARC policy in `bootstrap/dns.tf`. Google Workspace keeps the root MX and SPF. The identity `kuutti.app` went with its records after the retirement (ADR-072 §8).
- **Permissions.** `modules/compute` grants `ses:SendEmail` on this domain and the environment's configuration set. `SesSendAsNoreply` limits `ses:FromAddress` to `noreply@kumpa.fi`. On staging every recipient must also match `MAIL_TESTERS` (ADR-043 §6). Both environments share the account and its suppression list. AWS granted production access on 2026-12-24 at 50,000 messages a day and 14 a second.
- **Feedback.** `bootstrap/mail-feedback.tf` creates a configuration set, an EventBridge rule and an encrypted SQS queue named `kuutti-<env>-mail` for each of `staging` and `prod`. The [SES destination](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-add-event-destination-eventbridge.html) publishes bounces and complaints to the shared default bus. Its events can contain addresses and headers, including unsubscribe secrets. Keep its rules and targets in the bootstrap, beyond staging's apply role. Never archive or log these events.
- **Parameters.** Under `/kuutti/<env>/`, the environment writes `mail=ses` and the bootstrap writes `mail-feedback-queue-url` after the target is ready. The API reads them at boot as `MAIL` and `MAIL_FEEDBACK_QUEUE_URL`. A deployed API missing either sends nothing. A code request then answers 503 `mail_unavailable`.

**Rollout for the maintainer**

1. Before merging, review and apply the whole bootstrap plan from `infra/bootstrap`. It includes the two feedback paths, the staging role boundary, and the restrictions on CI and human access. Check unrelated pending changes first. CI tests the mail route with a mock provider and leaves the real bootstrap to the maintainer.

   ```sh
   tofu plan
   tofu apply
   ```

2. Check the identity. It must return `True SUCCESS SUCCESS`.

   ```sh
   aws sesv2 get-email-identity --email-identity kumpa.fi \
     --query '[VerifiedForSendingStatus, DkimAttributes.Status, MailFromAttributes.MailFromDomainStatus]' --output text
   ```

3. Apply the environment's instance permissions and alarms before relying on mail there. Staging applies on merge. Production needs its infrastructure apply before deploying this API, including when using the deploy button. The Infra OIDC check simulates the live permissions and will fail until the bootstrap and staging's role have both changed. Run it again after both applies. Restart an API that booted before its queue parameter existed.

**Out of the sandbox since 2026-12-24.** A new SES account delivers only to verified identities (an address, or any address of a verified domain), at most 200 messages a day and one a second, and refuses a code for anybody else (`MessageRejected`, answered 503). AWS granted this account production access on 2026-12-24, so SES delivers to any address, and whom an environment may mail is its role's. To try it on staging, list an address of your own in `MAIL_TESTERS` (Staging's testers, below); it needs no identity of its own any more. In a new account or region the sandbox stands again, and a tester's address is verified there for the while. It is a personal address, so it never enters the code; the identity is made and removed from your own session:

```sh
aws sesv2 create-email-identity --email-identity <your address>   # SES mails a link: follow it
aws sesv2 delete-email-identity --email-identity <your address>   # when done
```

Then give the address in the app on staging and type the code. The message's `Authentication-Results` header shows `dkim=pass header.d=kumpa.fi`, `spf=pass smtp.mailfrom=mail.kumpa.fi` and `dmarc=pass`. In the sandbox SES could also check the sender's permission against the recipient's identity, which `SesSendAsNoreply` does not name: a log line of `AccessDeniedException` for an address verified and listed was that, and production access ended it. An identity's mail can still be proved from your own session, apart from the API:

```sh
aws sesv2 send-email --from-email-address noreply@kumpa.fi --destination ToAddresses=<your address> \
  --content 'Simple={Subject={Data=kuutti-mail-check},Body={Text={Data=delivery-check}}}'
```

**Production mail alarms without a release (#196).** Select `mail-alarms` in `infra-prod.yml` on `main` when the checked-in and applied API configuration is `live` with `single` capacity. Before approving in `prod`, preview the plan at the run's commit in `envs/prod` with the usual alert email and these targets. Check that any alarm to be created is absent in CloudWatch.

```sh
tofu plan -target=module.failover \
  -target=module.observability.aws_cloudwatch_metric_alarm.mail_feedback_failed \
  -target=module.observability.aws_cloudwatch_metric_alarm.mail_feedback_waiting
```

Including `module.failover` lets the guard check the `api_recovery` output. The saved plan may only create the two alarms below. Either alarm may already be managed and unchanged. After the run, verify the metrics, enabled actions and `kuutti-prod-alerts` topic in CloudWatch, check the subscription is confirmed and repeat the plan to confirm no changes. The separate `mail` step is for the API policy while recovery is off.

**Suppression and recovery.** The configuration sets [inherit SES's account suppression](https://docs.aws.amazon.com/ses/latest/dg/sending-email-suppression-list-config-level.html) for hard bounces and complaints, including earlier ones. The [EventBridge rule](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-create-pattern-operators.html) matches every complaint or a bounce whose `bounce.bounceType` is `Permanent`. Transient and undetermined bounces, including [automatic replies](https://docs.aws.amazon.com/ses/latest/dg/monitoring-eventbridge.html), leave the address eligible. Each send has one recipient and a `suppression` tag containing the lowercase address's SHA-256 digest. The rule checks the account, region, source, configuration set and event type. Only the digest and event type enter the queue. Only the matching API role may receive and delete them. The API stores only the digest in `mail_suppression`, then acknowledges the message. Replaying a delivery is safe. Erasure keeps the digest and leaves SES's list intact.

- `kuutti-<env>-mail-feedback-failed` means EventBridge exhausted delivery to SQS. Check the target ARN, transformer and queue policy in `bootstrap/mail-feedback.tf`. The original event cannot be replayed from Kumpa. Treat this as a possible gap in the local list. Leave SES suppression enabled.
- `kuutti-<env>-mail-feedback-waiting` means the queue held waiting or in-flight messages in each of five consecutive minutes. Check the API for `mail feedback failed` or `invalid mail feedback`, the deployed permissions and the database. Keep the queue intact and recover the consumer within the 14-day retention period.
- **Staging check.** Temporarily add three fresh [SES simulator](https://docs.aws.amazon.com/ses/latest/dg/send-an-email-from-console.html) addresses to the existing testers, for example `bounce+check1@simulator.amazonses.com`, `complaint+check1@simulator.amazonses.com` and `ooto+check1@simulator.amazonses.com`. Apply staging and request a code at each in the app. Expect a `mail suppressed` log entry for the permanent bounce and the complaint only, without an address or digest. Duplicate events can repeat the log entry. Another code request should return 503 `mail_unavailable` for the first two and succeed for the automatic reply (`ooto`). Restore the original testers and reapply staging. Use fresh labels next time because the hashes remain.

**Staging's testers.** Every account on staging is one of Telia's test persons, whose credentials are published (`docs/vendors/telia.md`), so anybody could have staging send codes to addresses of their choosing, and their complaints would count against the reputation and the suppression list production shares. Staging's role therefore mails only the addresses of its variable `mail_recipients` (ADR-043 §6), which CI fills from the repository variable `MAIL_TESTERS`, a JSON list; a pattern such as `*@example.fi` takes a whole domain. Unset, the list is `noreply@kumpa.fi`, the sender: staging mails that address only, and a code asked for any other is answered 503 `mail_unavailable` (the log line says `AccessDeniedException`). Since 2026-10-25 the list is `["*@kuutti.app"]` (ADR-043 Open 7), which shows no tester's address; its ceiling is that anybody on staging can ask for codes to made-up addresses of the domain, whose bounces count against the reputation and the suppression list production shares (#196). To let testers in, set the list, then apply staging by re-running `main`'s latest infra run (GitHub re-runs a run for 30 days; past that, the next merge under `infra/` applies it):

```sh
gh variable set MAIL_TESTERS --body '["you@example.fi", "*@example.fi"]'
gh run rerun "$(gh run list --workflow infra.yml --branch main --event push --limit 1 --json databaseId --jq '.[0].databaseId')"
```

It is a repository variable, not the `staging` environment's, because the plan job has no environment and must read the list the apply reads. IAM compares the addresses case for case, so list each as its tester types it in the app. The list is not secret: the repository is public, the plan and apply steps' logs show it, and so does a pull request's plan comment whenever the role's policy changes, so list only addresses their owners agree to show, or a pattern. A shorter list and the same re-run take a tester out; `gh variable delete MAIL_TESTERS` and the re-run close staging again. Since 2026-12-24 the account is out of the sandbox, so the list is what keeps staging closed: read it back (`gh variable get MAIL_TESTERS`) before changing it.

**Production access** is asked once for an account and region: the maintainer's request, which AWS reviews, usually within a day, and may ask more about in the support case it opens. For this account it was asked and granted on 2026-12-24 (#196). The command and the answers stay here for a new account or region, and for a higher quota:

```sh
aws sesv2 put-account-details --production-access-enabled --mail-type TRANSACTIONAL \
  --website-url https://kumpa.fi --contact-language EN \
  --additional-contact-email-addresses <project alias> \
  --use-case-description '<the answers below>'
aws sesv2 get-account --query '[ProductionAccessEnabled, SendQuota]'   # once granted: true, and a quota above 200 a day
```

For the request, describe the optional addresses people enter in the app. A six-digit confirmation code is available up to five times per account per Finnish day (`email_codes_per_day`). A confirmed address can receive a service announcement approved by two admins, a statement about a sanction on that account and a single reminder after inactivity. Announcements and reminders have separate switches and one-click unsubscribe. Reminders require opt-in. The sanction statement is a service message independent of those switches (ADR-073 §4). Removing the address stops all mail. Describe both suppression lists above. Volume is a few messages on an ordinary day and up to one per eligible address for a rare announcement.

Staging's personas have no address and stay unconfirmed (ADR-043 §6): one-time addresses under `kuutti.app` would need SES receiving, an MX and a receipt rule, to read their codes, for one card on the demo.

### Push (#102, ADR-055)

The API sends the app's pushes to Expo's push service over HTTPS (`apps/api/src/lib/push.ts`), which hands them to Apple and Google; nothing of AWS is added, and the box already reaches the internet as it does for Telia and Sentry. Two pieces here:

- **The switch**, the parameter `push=expo` under `/kuutti/<env>/`, which the API reads as `PUSH` (ADR-055 §8). Without it a deployed API sends nothing. Staging has it. Production's is declared since 2026-12-24, with its access token already in place, and the next tag's apply writes it.
- **The access token**: EAS's enhanced push security is on since 2026-12-24 (`docs/vendors/expo.md`, steps 3 and 4), so Expo refuses a push without it (`UNAUTHORIZED`). It is the token of the Expo robot `push`, made for this alone, never CI's, as a secret, below, read as `EXPO_ACCESS_TOKEN`: one value in both environments since that day, and no copy elsewhere. A new one (`docs/runbooks/rotation.md`, section 19) is typed hidden, so that it stays out of the shell's history, and both APIs are redeployed after it:

```sh
read -rs T && for env in staging prod; do aws ssm put-parameter --name /kuutti/$env/expo-access-token --type SecureString --overwrite --value "$T" --query Version; done; unset T
```

Apple's APNs key and Google's FCM key live in EAS, not here (`eas credentials`).

### Admin panel (#313, ADR-025)

`infra/modules/admin`, composed by each environment: the moderators' panel as static files at `https://admin.staging.kumpa.fi` and, in production, `https://admin.kumpa.fi`. The module creates a private bucket `kuutti-admin-<env>-<account>` (public access blocked, bucket owner enforced, SSE-S3, no versioning since every object is the build of a commit; incomplete uploads go after a day) that only the distribution reads, through origin access control; the distribution with its ACM certificate in us-east-1 and the A and AAAA alias records; the managed `CachingOptimized` policy; and a response-headers policy on every behaviour: a CSP of `default-src 'none'` whose `connect-src` is the API's origin alone, `media-src` the API's origin alone (the signed URLs of voice answers, ADR-086), `img-src` `'self'` and the API's origin (the signed photo URLs, ADR-005), `script-src`, `style-src` and `font-src` `'self'` (Saiga's faces under `fonts/`, which the maintainer uploads by hand and the deploy's sync leaves alone, ADR-052), and `worker-src`, `base-uri`, `form-action` and `frame-ancestors` `'none'`, with HSTS, `nosniff`, `no-referrer`, `X-Frame-Options: DENY`, `Permissions-Policy`, COOP and CORP, and `X-Robots-Tag: noindex, nofollow` (the whole list is ADR-025 §3). The bucket answers 403 for a key it does not have, because CloudFront may not list it, and the distribution turns 403 and 404 into `/index.html` with 200, so `/accounts/<id>` loads the panel and its router finds the page (#302). There is no access log: the API's log has every staff request with the account and the request id, and a log of the host would add staff members' IP addresses and nothing a moderator does (ADR-025 §9). Each environment's `admin-app-url` is its address and its `cors-allowed-origins` the panel's own origins alone, two while it has two names (ADR-025 §10, ADR-072 §4).

CI writes the bucket, but for Saiga's faces under `fonts/`, which the maintainer uploads by hand since no runner ever has them (ADR-052); the deploy's sync leaves `fonts/` alone. `admin-deploy.yml`, which `build.yml` calls after each deploy, builds the panel against the environment's API and syncs it to the root as that environment's apply role, `index.html` with `Cache-Control: no-cache` and the hashed assets as immutable, then invalidates `/*`. A pull request's panel is built and tested and goes nowhere (ADR-070).

The first apply on staging, once, by the maintainer, in this order (ADR-025, Consequences):

1. **The environment.** Merging applied `envs/staging` through `infra.yml`, as for every module (a distribution or a certificate of staging's is the maintainer's to apply since ADR-083): the bucket, the certificate (validated by a record in the zone, a few minutes), the distribution (about ten minutes), the alias records, and the two parameters. From here until step 3, a staff login on staging lands on an empty host.
2. **GitHub variables**, from the environment's outputs (`pnpm aws:login` first). The panel's jobs do nothing until they are set:

   ```sh
   cd infra/envs/staging
   tofu init -lockfile=readonly
   gh variable set ADMIN_URL --env staging --body "$(tofu output -raw admin_url)"
   gh variable set ADMIN_BUCKET --env staging --body "$(tofu output -raw admin_bucket)"
   gh variable set ADMIN_DISTRIBUTION_ID --env staging --body "$(tofu output -raw admin_distribution_id)"
   gh variable list --env staging
   ```

3. **The first build.** Re-run `main`'s latest `build.yml` run, or merge anything: its panel jobs build and upload the panel, and its deploy boots the API again, which reads `admin-app-url` and `cors-allowed-origins` only at boot. A re-run is needed even when the merge's own deploy came after the apply, since its panel jobs found no variables.

   ```sh
   gh run rerun "$(gh run list --workflow build.yml --branch main --event push --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

4. **Saiga** (ADR-052), from a laptop with the typeface (`pnpm fonts`) and the AWS session of step 2. Again after a new release of Saiga, and if the bucket is ever made anew; until then the panel is in the system font.

   ```sh
   pnpm fonts -- --upload "$(cd infra/envs/staging && tofu output -raw admin_bucket)"
   curl -s -o /dev/null -w '%{http_code} %{content_type}\n' "$(cd infra/envs/staging && tofu output -raw admin_url)/fonts/saiga-1.002/Saiga-Regular.woff2"   # 200 font/woff2
   ```

Done when (the issue's list): the panel at its address signs in through Telia's test bed as an identity that holds a role (Photo moderation, above) and shows the queues; the headers, a deep path and the API's CORS answer as below.

```sh
A=https://admin.staging.kumpa.fi
curl -sI "$A/" | grep -i -E '^HTTP|^content-security-policy|^strict-transport-security|^x-frame-options|^x-robots-tag|^cache-control'
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' "$A/accounts/00000000-0000-0000-0000-000000000000"   # 200 text/html: the panel, not an S3 error
for o in "$A" https://example.com http://localhost:5173; do
  printf '%s: ' "$o"
  curl -s -o /dev/null -D - -X OPTIONS -H "Origin: $o" -H 'Access-Control-Request-Method: GET' https://api.staging.kumpa.fi/health \
    | tr -d '\r' | grep -i '^access-control-allow-origin:' || echo refused
done
```

The first origin is answered with itself, the other two are refused.

**Production's panel** (#25). The next `v*` tag's apply creates the host on `admin.kumpa.fi`. Then, once, by the maintainer:

1. **GitHub variables**, from production's outputs (`pnpm aws:login` first):

   ```sh
   cd infra/envs/prod
   tofu init -lockfile=readonly
   gh variable set ADMIN_URL --env prod --body "$(tofu output -raw admin_url)"
   gh variable set ADMIN_BUCKET --env prod --body "$(tofu output -raw admin_bucket)"
   gh variable set ADMIN_DISTRIBUTION_ID --env prod --body "$(tofu output -raw admin_distribution_id)"
   gh variable list --env prod
   ```

2. **The first build.** At a release `build.yml` calls `admin-deploy.yml` after `deploy prod`. This also applies to rehearsal tags (#55, ADR-049 §2). To deploy the panel alone, start its workflow by hand from the tag and approve the two jobs. `prod` admits `v*` tags alone, so a run from `main` is refused.

   ```sh
   gh workflow run admin-deploy.yml --ref "<the tag>" -f environment=prod
   ```

3. **Saiga**, as in step 4 above, with production's bucket and address.

Done when that run's checks are green: the headers, a deep path, `licenses.txt` and the API's CORS. Production has had bank identification configured since 2026-12-24 (#25, ADR-072 §7).

### App updates (#906, ADR-088)

Production's app takes its JavaScript updates from `updates.kumpa.fi`, signed: `modules/updates`, composed by production alone, is a private bucket, a CloudFront distribution with a function that finds the update for a phone's build, the certificate, the alias and one alarm. The deploy signs and uploads (`deploy.yml`, the jobs `export` and `update`), and `updates-rollback.yml` brings an earlier one back. Until the root certificate is in the repository none of it is used, and production's updates go through Expo as before.

**Switching it on,** once, in this order. The keys, the approvals and the phones are the maintainer's; an agent can do the rest on the maintainer's word.

1. **The apply.** A `v*` tag's `infra-prod.yml` creates the module's resources; between releases a rehearsal tag does (`v<main's version>-rehearsal.<n>`, ADR-049 §2). Expect 18 to add and nothing to change. The same tag starts a deploy and production builds: cancel the `EAS build` run, since those builds would be made without the root. Then the address answers a native build that has no update yet with 403, and a request that names none with 400:

   ```sh
   curl -sS -o /dev/null -w '%{http_code}\n' https://updates.kumpa.fi/manifest -H 'expo-platform: ios' -H "expo-runtime-version: $(printf '%040d' 0)"
   curl -sS -o /dev/null -w '%{http_code}\n' https://updates.kumpa.fi/manifest
   ```

2. **GitHub's variables,** the first two from its outputs (`pnpm aws:login` first). The export takes what goes into the app from this environment and nothing from Expo's account (ADR-088 §4), so the last two copy what EAS's `production` has. Neither is a secret: both are in every installed app.

   ```sh
   cd infra/envs/prod
   tofu init -lockfile=readonly
   gh variable set UPDATES_URL --env prod --body "$(tofu output -raw updates_url)"
   gh variable set UPDATES_BUCKET --env prod --body "$(tofu output -raw updates_bucket)"
   cd ../../../apps/mobile
   gh variable set REVIEW_API_URL --env prod --body "$(pnpm exec eas env:exec --non-interactive production 'printenv EXPO_PUBLIC_REVIEW_API_URL' | tail -1)"
   gh variable set APP_SENTRY_DSN --env prod --body "$(pnpm exec eas env:exec --non-interactive production 'printenv EXPO_PUBLIC_SENTRY_DSN' | tail -1)"
   gh variable list --env prod   # all four, and API_URL, none of them empty
   ```

   From the switch on, a change to one of the three addresses in EAS's `production` is made here too, or the next update takes it back.

3. **The keys,** with the offline medium mounted. The root is made once and for good; make its second copy before anything uses it (`docs/runbooks/custody.md`):

   ```sh
   infra/scripts/updates-keys.sh root /Volumes/<offline-medium>
   infra/scripts/updates-keys.sh signer /Volumes/<offline-medium> --put
   ```

4. **The switch.** Copy the root's certificate, which is public, into the repository as `apps/mobile/updates-root.crt` and merge it in a pull request, with the two rows of `docs/runbooks/custody.md` that say "not made yet". `packages/signed-updates/test/root.test.ts` reads the file there. Then give EAS the address. A production build refuses to be made with one of the two and not the other, and from that commit on a production deploy publishes to the bucket and no longer to Expo.

   ```sh
   cd apps/mobile
   pnpm exec eas env:create --environment production --name UPDATES_URL --value https://updates.kumpa.fi/manifest --visibility plaintext
   ```

5. **A production deploy, and then the builds,** for both stores and from the same commit. The deploy goes first because its `update` job shows that the signer in `prod` belongs to this root, and a root that is in the stores can't be taken back. A tag starts both, and both wait for `prod`: approve the deploy, and the `EAS build` run once `update` is green.

6. **A phone of each kind,** with the new build from TestFlight and from Play's closed test:
   - deploy a later commit, open the app twice, and Settings shows that commit's version;
   - a push arrives;
   - the reviewers' lock takes it to the test environment and back (`docs/runbooks/store-review.md`, The production build);
   - roll that update back once, timed (`docs/runbooks/incident.md`, The update path, which has a line for the times).

7. **What the old way leaves.**
   - The builds without the root still listen to Expo's channel `production`, unsigned (ADR-088 §8). Expire them in TestFlight; in Play's closed test the new build takes their place.
   - The privacy notice names Expo for app updates, in sections 4 and 5. From then on Expo only delivers notifications. The wording and the version are the maintainer's, on the website, and `docs/vendors/expo.md` says the same.

Cost: the bucket keeps every update, about 7 MB each for the two bundles, with the pictures and typefaces stored once, and the distribution sends the changed files alone. With 5,000 people it stays inside CloudFront's free tier; the alarm is 0.10 USD a month.

### Observability (#11)

`infra/modules/observability`, composed by each environment: an SNS topic `kuutti-<env>-alerts` in eu-central-1, alarms for the instance status check, a second one on the instance check alone that reboots a hung box and mails (`-instance-rebooted`, ADR-078 §5), the instance and RDS CPU credit balances, the box's free memory (#77, The box's headroom below), RDS free storage, the API's 5xx rate (a metric filter on `/kuutti/<env>/api`), a failed nightly job, a day of many bank identifications (#471: `bank_identifications_per_day`, set by each environment, 50 in production, where Telia bills each, and 100 on staging's free test bed), the API's refusals for its limits (#41: `refusals_per_five_minutes`, 100: 429s on the request line and `sign-in refused` lines) and, once the distribution exists, the edge's refusals in us-east-1 (ADR-067), and five saved Logs Insights queries. The subscriber is the repository variable `ALERT_EMAIL` (`gh variable set ALERT_EMAIL --body <project alias>`), which CI hands to OpenTofu as `TF_VAR_alert_email`; confirm the subscription from that mailbox after the first apply (`aws sns list-subscriptions-by-topic --topic-arn <alerts_topic_arn>` shows `PendingConfirmation` until the link in AWS's mail is followed), then run the delivery test in `docs/runbooks/alerts.md`. Without the variable the topic exists with no subscriber. About 4 USD a month per environment (the module's header has the sum).

Logs reach that group through the Docker daemon's default driver, which user data sets to `awslogs` before Dokploy's installer starts a single container (`modules/compute/templates/user_data.sh.tpl`): every container on the box logs to `/kuutti/<env>/api`, one stream per container name, Dokploy's own included. Nothing to set per application. The instance role allows the stream calls; the group has 30-day retention.

Sentry (TD-19, the one vendor besides AWS, Expo, GitHub and Telia), maintainer once; the click-by-click version with the two ways to prove it is `docs/runbooks/sentry-setup.md`: an organisation `kuutti-ry` (`kuutti-fi` until October 2026) in the EU data region (`https://de.sentry.io`), projects `api` and `mobile`. The DSNs are public by design: `aws ssm put-parameter --name /kuutti/<env>/sentry-dsn --type String --value <api dsn>` per environment (the API reads it as `SENTRY_DSN`; unset keeps the SDK off; production's is the DSN of a client key of its own, `production`, since 2026-12-24), and `eas env:create --environment preview --name EXPO_PUBLIC_SENTRY_DSN --value <mobile dsn> --visibility plaintext` (and `production`). The source-map auth token is a secret in exactly these places, never at repository level, one token for staging (`ci-source-maps`) and, since 2026-12-24, one for production (`ci-source-maps-prod`): `gh secret set SENTRY_AUTH_TOKEN --env staging` and `--env prod` for the updates `deploy.yml` publishes, and `eas env:create --environment preview --name SENTRY_AUTH_TOKEN --visibility secret` (and `production`) for native builds. An organisation token has the one scope `org:ci`; a personal token in its place needs `project:releases` and `org:read`, nothing more. A token carries the organisation's slug it was made under, so renaming the organisation means a new token in all three (the runbook, section 4).

### Cost

TD-4 budgets 50 EUR a month. One environment is roughly 30 EUR (instance, database, address, storage); with production's larger database both together come to about 90 to 95 USD at list price, before VAT. Decision (2026-09-14): staging is applied now, prod when there is a first release; raising `monthly_budget_usd` in the bootstrap is the deliberate step that goes with it. Changed on 2026-10-24 (ADR-049): production is applied before the first release, as a rehearsal of #25 without bank identification, and stays up; the budget is 150 USD (110 until 2026-10-31), counted before credits, so the association's AWS credit does not hide what the two environments use. Production's `t4g.medium` (ADR-046) adds about 14 USD, so both together come to about 105 to 110 USD, and the credit of 1,000 USD lasts some nine months at that rate. Each environment's distribution carries a web ACL from its cutover, about 6 USD a month (#41, ADR-067): with production's, both environments come to about 117 to 122 USD at list price, around the budget's 80 % alert at 120. Production's standby database adds about 30 USD (ADR-078 §2): both environments then come to about 147 to 152 USD, at the budget itself, which stays the maintainer's to raise. The panel's host adds about nothing (ADR-025): CloudFront's free tier covers 1 TB out, 10 million requests and 2 million function invocations a month, the certificate and the alias queries are free, and the bucket holds a few megabytes.

For #741 the maintainer proposed **175 USD before credits and VAT**. The 150 USD budget is still configured. Production's Multi-AZ standby is available. The 147–152 USD estimate assumes one steady-state production API. A second running production server would add about 35 USD. Metrics, extra addresses and temporary overlap during a trial also count.

### Automatic API replacement (#741)

[ADR-079](../docs/adr/079-the-box-replaces-itself.md) selects **one running production server**, replaced automatically on EC2 failure. A group can start it in either public subnet. Wait for boot. The second server in the optional warm configuration is a separate choice. No load balancer. Both modes use the current Elastic IP, hostnames and regional database endpoint.

**Activation is a migration.** The change starts in `off`. Never skip from `off` to `live`. Both CI applies check the last applied phase in the saved plan. Run `tofu show -json plan.bin | ../../../.github/scripts/check-failover-plan.sh` from the environment before a local apply too. Only an unchanged phase or the next step below is allowed. Change capacity only from `off`. Each environment's reviewed `api-failover.json` controls both OpenTofu and deploy.yml. It contains only `phase`, `capacity` (`single` or `warm`), `ami` (the team's reviewed Canonical Ubuntu 24.04 arm64 AMI ID for Frankfurt) and `initial_image` (the full immutable `ghcr.io/kuutti-ry/kuutti-api@sha256:…` reference). Changing capacity, the AMI, the hostnames or the startup template needs another trial. A new launch template version affects future boots, leaving the current machine alone.

1. Merge first (ADR-070). Run the [staging reboot trial](../docs/runbooks/incident.md#recovery-trials-for-741) on the original instance. Verify the SHA and provenance of a successful compatible main deployment using the image verification procedure above. Inspect the final image for label `fi.kumpa.api.failover=1`. Record the digest and use the exact same already-migrated build on both sides. A preparation host also runs boot migrations. The compatibility label only checks protocol support. Never authorise an image by label alone.
2. Start on **staging**. Review and apply the staging boundary in bootstrap as maintainer (ADR-083), including the exact allocation and the interface tag. The normal staging role cannot provision these hosts. Use the maintainer's local plan and reviewed apply with `TF_VAR_alert_email` and `TF_VAR_mail_recipients`. Keep the same input variables through the trial. Preserve the legacy backup, the old image, Session Manager access and the scaling configuration. Check DHCP, SSM, the registry, remaining [certificate issuance capacity](https://letsencrypt.org/docs/rate-limits/#new-certificates-per-exact-set-of-identifiers), HTTP-01 from outside on every configured host, the public probe and a rollback window. Freeze other applies, deploys, demo resets and old workflow reruns. Never mix revisions of the phase file.
3. **standby** provisions a group with no address grant. The timer checks SSM once a minute. Check the launch and service journals privately. Verify `ApiLive=1`, `ApiCurrent=1` for the expected bare digest, `ApiActive=0`, no Caddy and no scheduled jobs. With `warm`, check both Slot dimensions. The old server continues serving. Stop on any unexpected destruction in this plan.
4. **elect** is the handover. Before the apply, scale the legacy API service to zero, disable its automatic deploys, verify no tasks or nightly work remain and revoke the old deploy token. Do this before removing its address because Session Manager can lose egress. The configuration guard prevents a compatible legacy container booting while election is enabled. It cannot stop one already running or protect an older image. The apply releases the legacy association and enables election. The winner reports GET 200 locally, associates the address and starts Caddy. Deploys pause during `elect` and `drain`. Check the expected instance owns the allocation, one `ApiActive` is 1, every API name serves the approved commit with valid TLS and current migrations, and staging shows valid origin proof. Dokploy's UI leaves service. Run [the loss trial](../docs/runbooks/incident.md#recovery-trials-for-741) while rollback still exists.
5. **Reversal during the trial** starts with `drain`. This revokes the address grant and sets the supervised processes to preparation without reattaching the address. Verify zero active, jobs stopped, Caddy stopped and all contenders demoted. If necessary isolate them first. Apply `standby` to put the address back on the legacy host. Confirm the association and network access, restore its previous replica count and deploy credentials and verify the previous commit. Only then return to `off` to remove trial resources.
6. **live** retires the standalone instance and reboot action. This ends the quick reversal. Review the destruction explicitly. Close the trial only after a timed automatic replacement, a deploy by digest and a verified rollback. Keep the public health probe. Confirm the status and credits alarms name the groups. After staging evidence, use the protected production infrastructure workflow and its reviewer for the same sequence, keeping `capacity=single`. The production apply and application rollout are separate jobs. Approve an application rollout only once the intended infrastructure is ready.

**Production without a release.** After the staging trial, review the production plan. For the one-time mail prerequisite (#845), select `mail` in `infra-prod.yml` while the applied and checked-in phases are both `off`. The guard accepts only the addition of the production SES configuration set and the queue's two consumer actions to the API's existing policy. Skip this step if already applied. Use `deploy-button.yml` with `environment=prod` and `api_only=true` to promote an attested, already tested `main` digest to the legacy API. Verify the public commit and migrations. This keeps the starter and reviewer checks and skips phone updates and the panel.

**Review the intended final configuration.** Keep deployments and tags paused between merging the production target and confirming its activation. Record the verified digest, pinned AMI, `single` capacity and target `live` in the production file in a reviewed change. The file names the final destination. It does not activate the group by itself. A release apply cannot skip intermediate phases. Run `infra-prod.yml` manually on `main` with a separate `prod` review for each step. The workflow changes only the phase in its isolated checkout, refuses stale commits and validates the exact single-server actions against the applied phase. Before approving each run, preview the same targeted plan locally at the exact commit and check its actions. The runner independently checks its saved plan before applying it. Production image deployments require the status alarm to target the new group and the old reboot alarm to be gone. A tag can only apply an unchanged `off` or `live` phase. Start with `standby`. After verifying the new host and stopping the old services, select `elect`. Choose `live` only after verifying ownership, public TLS, the approved image, health and recovery options. It retires the standalone server. To reverse from `elect`, use `drain`, then `standby` after confirming demotion, then `off` after restoring the old service. Revert the target file before resuming releases after reversal. A partial apply requires fresh inspection. A tag still applies the full stack and starts the release workflows.

**Check progress.** Read `tofu output -json api_recovery` in `infra/envs/prod` for the last applied phase. The committed production target pins the first digest. After activation, new deployments change the approval in Parameter Store. Staging still deploys through Dokploy.

**After activation**, a failed instance is replaced without a deploy, a manual restore or a DNS edit. Find it with `aws autoscaling describe-auto-scaling-groups --auto-scaling-group-names kuutti-prod-failover --region eu-central-1` (suffixes `-a`, `-b` in warm mode). The old instance ID output no longer applies. For an image failure, check the last approved SSM version and public health. The deploy job attempts to restore its own previous approval on failed verification. Restoring an approval does not undo a schema change. An ambiguous write or a later version stops the job for investigation.

### Two names (#703, ADR-072)

Every host has one name, under `kumpa.fi`. From 2026-11-17 to the retirement below each had a second one under `kuutti.app` (ADR-072 §8), which the website and the Workspace keep: its zone stays.

**The names in use** (#703). GitHub's `API_URL` and `ADMIN_URL` match the API and panel below. The API reads `oidc-redirect-uri` and `admin-app-url` at boot. The panel's build and its CSP name the same API.

| Setting | Staging | Production |
| --- | --- | --- |
| API and bank callback host | `api.staging.kumpa.fi` | `api.kumpa.fi` |
| Panel host | `admin.staging.kumpa.fi` | `admin.kumpa.fi` |
| Dokploy host used for deployment | `dokploy.staging.kumpa.fi` | None since #854 |
| Signed photo base (`media-url-base`) | `https://api.staging.kumpa.fi` | `https://api.kumpa.fi`, from the [media cutover](#media-48-adr-005) (#25) |

Production switched on 2026-12-24 (#823) and staging on 2026-12-28. Mail in both environments uses `Kumpa <noreply@kumpa.fi>` (#818). The role may send as no other address.

**Staging Dokploy.** Staging uses only `dokploy.staging.kumpa.fi`. The old DNS records went with #841. On 2026-12-26 the old router pair and its single-host certificate were removed from Traefik. Both API names and the new Dokploy host returned 200 after the restart.

**Production Dokploy.** The [handover](https://github.com/kuutti-ry/kumpa-app/issues/741#issuecomment-8076847742) retired the original server, its routers and its certificates. The live server runs Caddy. Deployments use Parameter Store and ignore the old GitHub Dokploy settings. Do not run `dokploy-setup.sh` on this server.

**Retirement of `kuutti.app`'s hosts** (ADR-072 §8). The maintainer said to go ahead on 2026-12-29 (Open 5): the builds that still call `api.staging.kuutti.app` stop working, and are named in the ADR's History. In this order:

1. **Staging's origin first.** CloudFront is about to reach the box as `origin.api.staging.kumpa.fi`, so Traefik needs that name and its certificate before the apply. Dokploy's own setup writes it in step 4; until then the pair of routers goes into its file by hand, as root on staging's box:

   ```sh
   f=/etc/dokploy/traefik/dynamic/00-control-plane.yml; h=origin.api.staging.kumpa.fi; n=control-plane-origin-api-staging-kumpa-fi
   cp -np "$f" /root/00-control-plane.before-origin.yml
   if ! grep -q "$n" "$f"; then
     awk -v h="$h" -v n="$n" '/^  services:/ {
       printf "    %s:\n      rule: Host(`%s`)\n      priority: 1000\n      service: control-plane-api\n      entryPoints: [web]\n      middlewares: [redirect-to-https]\n", n, h
       printf "    %s-secure:\n      rule: Host(`%s`)\n      priority: 1000\n      service: control-plane-api\n      entryPoints: [websecure]\n      tls:\n        certResolver: letsencrypt\n", n, h
     } { print }' "$f" > /root/00.new && [ -s /root/00.new ] && cat /root/00.new > "$f"
   fi
   sleep 40; echo | openssl s_client -connect 127.0.0.1:443 -servername "$h" 2>/dev/null | openssl x509 -noout -subject -issuer   # its own name, from Let's Encrypt, or stop
   ```

2. **Staging's apply is the maintainer's** (ADR-083 §4: two distributions and two certificates), from the pull request's commit, just before the merge. In two passes: the distribution connects to the box by `origin.api.staging.kuutti.app` until it has moved, and OpenTofu knows no order between the two, so the first pass leaves that record alone and the second deletes it. In one pass staging answers 502 from the moment the record is gone until the distribution has moved.

   ```sh
   export AWS_PROFILE=kuutti-admin TF_VAR_alert_email="$(gh variable get ALERT_EMAIL)" TF_VAR_mail_recipients="$(gh variable get MAIL_TESTERS)"
   cd infra/envs/staging && tofu init -lockfile=readonly
   tofu apply -exclude=aws_route53_record.box   # 7 to add, 6 to change, 14 to destroy
   curl -fsS https://api.staging.kumpa.fi/health   # "originProof":"valid", or stop
   tofu apply   # 1 to destroy: origin.api.staging.kuutti.app
   ```

   The plan moves seven records to new addresses with nothing done to them, and deletes `kuutti.app`'s. A `kumpa.fi` alias to be deleted, or anything on the box or the database, is a mistake. About fifteen minutes. Until step 3 no other change to `infra/` merges and no `apply staging` is run again: main's older configuration would plan the old names back, and CI's role may write the records but not the distributions.
3. **Merge.** `apply staging` then has nothing to do, and the deploy has the API read its one panel origin.
4. **Staging's box.** `infra/scripts/dokploy-setup.sh staging` takes `kuutti.app`'s two domains off the application and writes the routers anew. It deploys the tag `main`, so deploy the digest again after it: `gh workflow run deploy-button.yml --ref main -f environment=staging`. Traefik keeps a certificate it no longer needs and tries to renew it for ever, and writes its file from memory, so the two old ones leave while it is stopped, a few seconds without answers. The file holds private keys: the copy stays root's alone.

   ```sh
   f=/etc/dokploy/traefik/dynamic/acme.json; umask 077; cp -np "$f" /root/acme.before-retirement.json
   docker stop dokploy-traefik
   jq '.letsencrypt.Certificates |= map(select(.domain.main | endswith(".kuutti.app") | not))' "$f" > /root/acme.new && [ -s /root/acme.new ] && cat /root/acme.new > "$f"
   docker start dokploy-traefik; rm -f /root/acme.new
   jq -r '.letsencrypt.Certificates[].domain.main' "$f"   # api, origin.api and dokploy, all under staging.kumpa.fi
   ```

   Delete the copy once all three names answer.
5. **Production** is the next `v*` tag: approve its infrastructure run, then the deploy. The running host keeps the Caddyfile of its first start, so it drops the two names by hand, as root, after the apply:

   ```sh
   f=/etc/caddy/Caddyfile
   cp -np "$f" "$f.before-retirement"
   sed -i 's/^api\.kumpa\.fi, api\.kuutti\.app, origin\.api\.kumpa\.fi, origin\.api\.kuutti\.app {$/api.kumpa.fi, origin.api.kumpa.fi {/' "$f"
   grep -c '^api\.kumpa\.fi, origin\.api\.kumpa\.fi {$' "$f"   # 1, or stop and put the copy back
   caddy validate --config "$f" --adapter caddyfile && systemctl restart caddy
   ```

6. **Check both environments.** The first command answers with a version and a valid proof; the second finds no name; the third prints the panel's origin, then nothing for the old one.

   ```sh
   for e in staging. ''; do
     curl -fsS "https://api.${e}kumpa.fi/health"; echo
     dig +short "api.${e}kuutti.app" "admin.${e}kuutti.app" "origin.api.${e}kuutti.app"
     for d in kumpa.fi kuutti.app; do curl -sS -o /dev/null -D - -X OPTIONS -H "Origin: https://admin.${e}$d" \
       -H 'Access-Control-Request-Method: GET' "https://api.${e}kumpa.fi/health" | grep -i '^access-control-allow-origin'; done
   done
   ```

7. **Telia** takes the two old callbacks off its clients (`docs/vendors/telia.md`); then one sign-in in each environment. Done on 2026-12-29, staging's sign-in with it.
8. **The bootstrap** gives up the old sender's identity and staging's rights under the old name, by hand (`infra/bootstrap`), before the merge of the change that takes them out: the Infra OIDC check asks the live roles. Applied on 2026-12-29.

**The way back** is the change reverted, with its `moved` blocks turned round, from the new address to the old. A plain revert drops them, and the plan then deletes the live `kumpa.fi` records and makes them again in no order. A plan that destroys an A or AAAA record under `kumpa.fi` is a stop. The bootstrap goes back first: without Let's Encrypt in `kuutti.app`'s CAA the box gets no certificate for a name there, and without its record right CI's `apply staging` is refused. The names, their certificates and records are made again in some fifteen minutes, and on staging the distribution's old origin comes first, as in step 1. The bank's return stays on `kumpa.fi` throughout.

### After the first apply, once per environment

1. **Application role.** RDS is private, so the script tunnels through the box with Session Manager (`brew install --cask session-manager-plugin` once). It creates `kuutti_app`, makes it the owner of the `kuutti` database so migrations can run, and stores its password as `/kuutti/<env>/db-app-password`. The master password stays inside the script's process.

   ```sh
   infra/scripts/db-app-role.sh staging
   ```

2. **Dokploy (staging and legacy servers only).** Skip this step and the Dokploy settings in step 3 on [live production](#automatic-api-replacement-741). The first boot installs Docker and Dokploy `v0.30.6` (variable `dokploy_version`) from the installer vendored at `modules/compute/installer/` and embedded in user data, verified by hash on the box. Port 3000 is never opened; reach the UI through a port forward, create the admin account, and keep its credentials in the password manager. Until that account exists whoever opens the UI becomes its owner, so nothing on 80 or 443 reaches Dokploy before then: first boot writes Dokploy's `dokploy.yml` with the service alone, which keeps Dokploy from adding its default `dokploy.docker.localhost` router, and no router of its own (#437, ADR-048). A fresh box answers these with Traefik's 404 (or not at all, `000`, while Traefik is still starting) until `dokploy-setup.sh` has run: the first from anywhere, the second from anywhere while the environment's 443 is open, the third on the box where it admits CloudFront alone:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: dokploy.docker.localhost' "http://$(tofu output -raw public_ip)/"
   curl -sk -o /dev/null -w '%{http_code}\n' -H 'Host: dokploy.kumpa.fi' "https://$(tofu output -raw public_ip)/"   # while the environment's 443 is open
   # Where cloudfront_only_ingress is on (staging since #198), 443 answers CloudFront alone: ask on the box, in a Session Manager session.
   curl -sk -o /dev/null -w '%{http_code}\n' -H 'Host: dokploy.staging.kumpa.fi' https://127.0.0.1/
   ```

   The port forward:

   ```sh
   aws ssm start-session --target "$(tofu output -raw instance_id)" --document-name AWS-StartPortForwardingSession --parameters portNumber=3000,localPortNumber=3000
   ```

   In the UI, only what creates credentials: the admin account, its two-factor authentication (Settings, Profile) and an API key from the same page. Everything else is `infra/scripts/dokploy-setup.sh <env>`, run with `DOKPLOY_URL=http://localhost:3000`, the key exported as `DOKPLOY_TOKEN` (`read -rs DOKPLOY_TOKEN && export DOKPLOY_TOKEN`, so it is never on a command line) and `INSTANCE_ID` from `tofu output -raw instance_id`, which it requires and checks against the environment's box by its `Name` tag before it changes anything: one project named after the environment, one application `api` deployed from the GHCR image (#8), the domains `api.staging.kumpa.fi` and `origin.api.staging.kumpa.fi`, or production's two, with Let's Encrypt through Traefik on container port 3000, any other domain of the application taken off, Dokploy's own domain, the priority routers that pin Dokploy's name and each of the API's to its owner (`00-control-plane.yml`, ADR-048; it stops before the deployment if Run Command cannot write them), and the first deployment. Run it again after a change; it updates what exists. The application environment it sets is exactly `NODE_ENV=production`, `APP_ENV=staging` (or `production`), `PORT=3000`; everything else comes from SSM through the instance role, never from Dokploy (the image itself sets `AWS_REGION` and `DB_SSL_ROOT_CERT`, so the SDK finds the region and pg verifies RDS with the bundled root certificates). Logs need no setting: user data makes `awslogs` the Docker daemon's default driver, so every container on the box, the API included, writes to `/kuutti/<env>/api` under a stream named after the container. DNS is code: `envs/<env>/dns.tf` points `api` and `dokploy` at the Elastic IP while `media_enabled` is off, and at the distribution once it is on, with `origin.api` at the Elastic IP (#198), so the names resolve minutes after the apply and Traefik can obtain its certificates.

3. **Deploy path before the handover.** `deploy.yml` calls Dokploy's API from GitHub, so the control plane must be reachable over HTTPS: Dokploy's own domain (`dokploy.staging.kumpa.fi` or `dokploy.kumpa.fi`, set by `dokploy-setup.sh`, else under Settings, Web Server) with Let's Encrypt; port 3000 stays closed, Traefik serves the UI and API on 443. Then, for each GitHub environment, three variables and one secret (`gh secret set` prompts for the value; never paste it into a command line; the setup script prints the exact commands with the application id):

   ```sh
   gh variable set DOKPLOY_URL --env staging --body https://dokploy.staging.kumpa.fi
   gh variable set DOKPLOY_APPLICATION_ID --env staging --body <id from the application's URL in Dokploy>
   gh variable set API_URL --env staging --body https://api.staging.kumpa.fi
   gh secret set DOKPLOY_TOKEN --env staging
   ```

   After the first image push, make the GHCR package public once (package settings, Danger zone, Change visibility) so the box pulls without a credential.

4. **Checks.** From the box (`aws ssm start-session --target <instance-id>`, shell `ssm-user`, `sudo -i` for root). Everything typed and printed in a session is streamed to `/kuutti/ssm-sessions`, so a secret must never be printed there; the forms below keep the value inside the shell:

   ```sh
   aws ssm get-parameter --name /kuutti/<other env>/db-host                     # must be refused
   PGPASSWORD="$(aws ssm get-parameter --name /kuutti/<env>/db-app-password --with-decryption --query Parameter.Value --output text)" \
     psql "host=$(aws ssm get-parameter --name /kuutti/<env>/db-host --query Parameter.Value --output text) dbname=kuutti user=kuutti_app sslmode=verify-full sslrootcert=/etc/kuutti/rds-ca.pem" -c 'select 1'
   ```

   From your machine: `aws iam get-role --role-name kuutti-api-<env> --query Role.PermissionsBoundary` shows the boundary.

### The box's headroom (#77, ADR-046)

Twice (2026-09-27, 2026-10-08) the box, 1.8 GB, ran out of memory with Dokploy, the API and previews on it, and the API went with it. One script, `modules/compute/templates/headroom.sh.tpl`, keeps that from happening again: a swap file with `vm.swappiness = 10` (`swap_mb`: 2 GB on staging, none in production, a `t4g.medium` so that swap never pages a hetu to the disk, rule 1), and the box's `MemAvailable` pushed to CloudWatch (`Kuutti/<env>/box`) every minute by a cron line, which the alarm `kuutti-<env>-memory-low` reads (`docs/runbooks/alerts.md`). No memory limit on Dokploy: Node inside it sizes its heap at half of one, and Dokploy crashed in a loop under 1 GiB (ADR-046 §2 and History).

A new box runs the script at first boot. A running box never sees an edit of user data, so it gets the same script from the Run Command document `kuutti-<env>-headroom`, which the maintainer sends after the apply that creates it, and again after a change of `swap_mb`. Until then the alarm says ALARM, since a box that has never pushed counts as breaching. A second run changes nothing; a swap file made by hand keeps its size, and its mode becomes 0600. From `infra/envs/<env>`, where `tofu output` has the state, with your own session (`pnpm aws:login`):

```sh
id="$(tofu output -raw instance_id)"
cid="$(aws ssm send-command --instance-ids "$id" --document-name "$(tofu output -raw headroom_document)" --query Command.CommandId --output text)"
aws ssm wait command-executed --command-id "$cid" --instance-id "$id"
aws ssm get-command-invocation --command-id "$cid" --instance-id "$id" --query '[Status,StandardOutputContent,StandardErrorContent]' --output text
```

It prints the swap and where the metric goes, and fails, saying so, when the first push did not work. Staging's ran on 2026-10-24. Then #77's checks, staging only:

1. On the box: `free -m` shows 2 GB of swap.
2. The API keeps answering while Dokploy dies and is started again: seen for real on 2026-10-24, when Dokploy crashed every 25 seconds under the limit ADR-046 has since withdrawn and `/health` answered throughout.
3. The alarm. From your machine, `aws cloudwatch describe-alarms --alarm-names kuutti-staging-memory-low --query 'MetricAlarms[0].StateValue'` says `OK` a few minutes after the document ran. To see it fire, hold more memory than the box has available, for seven minutes, in a container of its own on the box, with no network, so the image never reaches the instance role, and keep every page of it written. Less does not fire it on a box with swap (tried on 2026-11-05, #77): a buffer written once is paged out within the minute and `MemAvailable` barely moves, and a buffer smaller than `MemAvailable`, even one kept written, leaves the kernel room to page everything else out and settle at 200 to 280 MB, just over the threshold. With `MemAvailable + 60` MB written twice a second, `MemAvailable` sat at 110 to 130 MB, the alarm said ALARM 5 min 37 s after the hold began and OK 1 min 35 s after it ended, and `/health` answered 200 throughout. That the box settles just over 200 MB while swap carries the load is open on #77: whether the threshold moves, or a second alarm reads swap in use (ADR-046).

   ```sh
   mb=$(awk '/^MemAvailable:/ { printf "%d", $2 / 1024 + 60 }' /proc/meminfo)
   docker run --rm --network none --name memory-alarm-test -e MB=$mb python:3.13-alpine python -c "import os, time; n = int(os.environ['MB']) * 1048576; b = bytearray(n); z = bytes(len(range(0, n, 4096))); end = time.time() + 420; [(b.__setitem__(slice(None, None, 4096), z), time.sleep(0.5)) for _ in iter(lambda: time.time() < end, False)]"
   ```

If Dokploy ever has to lose a memory limit again, `docker service update --limit-memory 0 dokploy` is the form to use: `docker service rollback` swaps to the previous settings, whichever they are.

### Backups and rebuilding the box

The box is stateless except for Dokploy's own configuration, the one manual island of ADR-001. A cron job at 02:17 UTC tars `/etc/dokploy` (Traefik configuration and certificates, application definitions) together with a dump of Dokploy's database and uploads it with SSE-KMS to `s3://kuutti-tfstate-<account>/dokploy-backup/<env>/`. The plan role can list the bucket but is denied `kms:Decrypt`, so it cannot read these objects. The box writes them and cannot read or list them: every container on the box holds its role, and a backup carries every certificate key on the box (ADR-054).

```sh
aws s3 ls s3://kuutti-tfstate-438298963814/dokploy-backup/staging/
```

The current manual recovery procedure still awaits [the staging restore drill](../docs/runbooks/incident.md#part-2-the-box-from-the-dokploy-backup) (#191). It cannot satisfy [the automatic recovery trial](../docs/runbooks/incident.md#recovery-trials-for-741) (#741, ADR-079).

1. `tofu apply '-replace=module.compute.aws_instance.api[0]'` in the environment, with the inputs of Staging's own apply role (CI, above): a local apply without them drops the alert mail. The Elastic IP moves with it; wait for `cloud-init status --wait` on the new box to report done (Dokploy is installed fresh, with the swap and the free-memory metric of the headroom script, The box's headroom above, and serves nothing on 80 or 443 until the backup brings its owner and its routers back, ADR-048).
2. Fetch the latest backup onto the new box. First make sure the object is the nightly job's: the listing above shows one object for that night, and `aws s3api list-object-versions --bucket kuutti-tfstate-<account> --prefix dokploy-backup/<env>/dokploy-<stamp>.tgz` shows one version of it, written at 02:17 UTC give or take a minute. Every container on the box holds the role that writes under the prefix (ADR-054), so a second object for a night, a second version of a stamp, or a stamp off the job's minute, is somebody else's object: take the previous night's. A write timed to the job's minute would pass this check; the signature ADR-054 puts off would catch that too, and until it exists the check is yours (the audit of #609, run 1, record 2). The instance role cannot read the backup (ADR-054), so from your machine, with your own session, presign it; S3 decrypts it for the link's signer: `aws s3 presign s3://kuutti-tfstate-<account>/dokploy-backup/<env>/dokploy-<stamp>.tgz --expires-in 300`. On the new box (`aws ssm start-session`, then `sudo -i`), paste it without echo: `read -rs url && curl -fsS -o /root/backup.tgz "$url"; unset url`. The link stops working after five minutes.
3. Still on the box: `docker service scale dokploy=0`, `tar -C / -xzf /root/backup.tgz etc/dokploy`, then the database into the fresh container (the dump holds only the `dokploy` database, so the container's generated password survives): `tar -C /root -xzf /root/backup.tgz dokploy-db.sql`, `c=$(docker ps -q --filter name=dokploy-postgres)`, `docker exec -i "$c" psql -v ON_ERROR_STOP=1 -1 -U dokploy -d dokploy < /root/dokploy-db.sql`, then `docker exec "$c" psql -U dokploy -d dokploy -tAc "select count(*) from member where role = 'owner'"`, which must print 1 or more, then turn two-factor sign-in off, since no code would pass it: `docker exec "$c" psql -v ON_ERROR_STOP=1 -U dokploy -d dokploy -c 'delete from two_factor; update "user" set two_factor_enabled = false'`, and only then `docker service scale dokploy=1`. A Dokploy started without its owner, behind the routers the backup brought back, would make the first visitor its owner (ADR-048). The two-factor secrets, like the applications' environments, are encrypted with Dokploy's auth secret, a Docker secret that the installer makes afresh on every box and the backup does not carry. The API keys are hashed without it and keep working; sessions are dropped.
4. Sign in to Dokploy with the owner's password and turn two-factor authentication on again at once (Settings, Profile); the new backup codes go to the password manager. At once, as the owner (`docs/runbooks/rotation.md` (9); Settings, Profile shows the signed-in user's keys alone), delete every API key the backup brought back and make the new ones, then set the secrets as that section says: the dump carries the keys as they were at 02:17, so a key deleted after it is back and valid, and so is its holder's deploy, until the new ones replace it (the audit of #609, run 1, record 4). Then run `dokploy-setup.sh <env>` with the new key (After the first apply, step 2): the application's environment comes back unreadable, and the script writes it again and deploys. Certificates come back with `/etc/dokploy/traefik`.

A newer AMI or an edited first-boot script never replaces a running box on its own (`ignore_changes`); rebuilding is always the explicit `-replace` above.

Only on the legacy path, when the first zone is out the box is rebuilt in the second (ADR-078 §4, not tried yet): in `infra/envs/<env>/main.tf` hand the compute module `subnet_id = module.network.public_second_subnet_id`, then the same four steps; the changed subnet replaces the instance by itself, and the Elastic IP, the role and the security group follow it. Verify production's [Multi-AZ status and failover events](../docs/runbooks/incident.md#recovery-trials-for-741) before relying on its standby (ADR-078 §1). Staging's database stays single-zone. Reconcile the subnet selection in `main` before the next apply or the plan will replace the server again.

## Secrets

Secret parameters are not resources in this code: the AWS provider would store the decrypted value in state on every refresh, and `ignore_changes` only hides the diff. Create them once, out of band, and reference them by path in the instance-role policy. Reserved paths, `<env>` being `staging` or `prod`:

| path | read by | created in |
|---|---|---|
| `/kuutti/<env>/hetu-hmac-key` | API at boot; HMAC-SHA256 of the hetu (rules 1 and 2) | M2 |
| `/kuutti/<env>/telia-signing-key` | API; signs the request object and the `private_key_jwt` client assertion of the Telia exchange (docs/vendors/telia.md) | #32 |
| `/kuutti/<env>/telia-encryption-key` | API; decrypts the ID token Telia encrypts to us | #32 |
| `/kuutti/<env>/cloudfront-signing-key` | API; signs photo URLs (ADR-005); the public half is `envs/<env>/cloudfront-signing-key.pub.pem` in the repository | #48, at the media cutover |
| `/kuutti/<env>/db-app-password` | API; its own database role | #7 |
| `/kuutti/<env>/origin-secret` | API at boot; the proof of Kuutti's distribution, compared with the `x-kuutti-origin` that its CloudFront Function sets from the store `kuutti-<env>-origin-proof`, which holds the same value (ADR-066; `docs/runbooks/rotation.md` section 17) | #198, before the switch to `cloudfront` |
| `/kuutti/<env>/review-password` | API at boot; the two passwords, Apple's and Google's, that a store's reviewer types behind the lock of the app's sign-in screens, which `POST /review/unlock` compares; unset, the environment has no such way in (ADR-081; `docs/runbooks/rotation.md` section 18) | #560, before a production build is reviewed |
| `/kuutti/<env>/expo-access-token` | API at boot; authenticates its pushes to Expo, which refuses one without it since EAS's enhanced push security went on (`docs/vendors/expo.md`; `docs/runbooks/rotation.md` section 19) | #102; in both environments since 2026-12-24 |
| `/kuutti/ci-check/secret` | nothing; proves the plan role cannot decrypt | #6 |

All are `SecureString` under the default `aws/ssm` key. The plan role is denied `kms:Decrypt`, so it can list them but never read them.

The hetu HMAC key is never rotated (TD-1) and never leaves SSM except for one offline backup taken at creation. Generate it straight onto the offline medium so the value never sits in a shell history or a cloud drive, then load it:

```sh
openssl rand -hex 32 | tr -d '\n' > /Volumes/<offline-medium>/kuutti-prod-hetu-hmac-key.txt
aws ssm put-parameter --name /kuutti/prod/hetu-hmac-key --type SecureString \
  --value file:///Volumes/<offline-medium>/kuutti-prod-hetu-hmac-key.txt
```

`file://` makes the CLI read the value itself, so the key never appears in the shell history or in the argument list another process could list. It also stores the file byte for byte, newline included: `tr -d '\n'` keeps the parameter to the 64 digits (the API trims the value as well, since 2026-10-07, when the staging preview refused to boot on a key with a newline).

`<offline-medium>` is an encrypted volume whose passphrase the association holds separately. Eject it afterwards; the association keeps it, not the maintainer's desk drawer.

The two Telia keys are RSA, 3072 bits (Telia's minimum is 2048), one for signing (`sig`) and one for encryption (`enc`), generated by `scripts/telia-keys.sh`, production's onto the same offline medium and staging's into a temporary folder that is deleted once SSM holds them (`docs/runbooks/custody.md`, Rules); the private halves go to SSM, the public halves to Telia as JWKs (`docs/vendors/telia.md`, section 2.1 of the guide). The `kid` of each JWK is the key's RFC 7638 thumbprint, nothing chosen: Telia names our `enc` key by it in every ID token's JWE header (guide 2.6.3) and the API computes the same value from the private key at boot (`keyIdOf`) and logs both kids under "bank identification", so what Telia registered and what the API decrypts with cannot disagree. Keep the registered kids in `docs/vendors/telia.md`.

```sh
infra/scripts/telia-keys.sh prod /Volumes/<offline-medium>        # both keys onto the medium, plus kuutti-prod-telia-jwks.json for Telia
infra/scripts/telia-keys.sh prod /Volumes/<offline-medium> --put  # the private halves into SSM, by file reference, never on a command line
```

The script refuses to overwrite a key and `put-parameter` runs without `--overwrite`: a Telia key is replaced by rotation (new pair, new JWKs to Telia, then `--overwrite` by hand, then a restart; `docs/runbooks/custody.md`), never in place.

`db-app-password` is created by `scripts/db-app-role.sh`; rotating it is `ALTER ROLE kuutti_app PASSWORD '…'` through the same tunnel, `put-parameter --overwrite`, and a restart of the API. The signing keys are not random bytes: the CloudFront key is an RSA key pair whose public half becomes a CloudFront public-key resource (ADR-005, above), and the two Telia keys are the RSA pairs `telia-keys.sh` generates. The RDS master password is not managed here at all: `manage_master_user_password = true` leaves it with AWS so it never enters state.

## The website

`kuutti.app` is served by Amplify Hosting from the site's own repository, `kuutti-ry/kumpa-app-site`: its `amplify.yml` is the build spec, its `customHttp.yml` the headers, and a push to its `main` deploys. The same site answers at `kumpa.fi`, a second custom domain of the app (2026-11-16), with `www.kumpa.fi` redirected to it; `kuutti.app` stays the home. The `kumpa.fi` zone was made by its registration and is adopted in `bootstrap/dns.tf` with Google Workspace's records, a reject DMARC and a CAA for Amazon's issuers and Let's Encrypt (the boxes serve names there too, Two names); Amplify's records there are this section's exception too. The placeholder page this repository served from `site/` until 2026-09-28 is gone.

The Amplify app (`kumpa-app-site`, eu-central-1) is the console-created exception of ADR-001: connecting Amplify to a repository is an installation of the Amplify GitHub App, a browser consent. The CLI connects an app only with a GitHub token (`create-app` or `update-app` with `--access-token`), and then adds a deploy key to the repository, which the organisation refuses: deploy keys are off in `kuutti-ry`, and a token kept in state is what the ADR forbids anyway. Creating it, once, in the Amplify console: *Create new app*, GitHub; on GitHub's page give the Amplify GitHub App access to `kumpa-app-site` (*Only select repositories*); repository `kuutti-ry/kumpa-app-site`, branch `main`, not a monorepo; the build settings are read from the repository's `amplify.yml`; under *Advanced settings* the environment variable `FONTS_TOKEN`, the site's own read-only token for Saiga (the site's decision 18; without it the site is built in Inter); *Save and deploy*. Then *Custom domains*, *Add domain*, `kuutti.app` and `kumpa.fi` from the Route 53 list, each with `www`: Amplify issues the certificate and writes the validation and alias records into the zone itself (10 to 30 minutes).

The console leaves three things to put right, from the CLI after `pnpm aws:login`, no token involved: it adds a catch-all rewrite (`/<*>` to `/index.html`, 404-200) that would answer every missing address with the home page, and the site has real pages and a 404 of its own; the redirects from `www` and the cost allocation tag are not set. The site needs one rule more. Its status panel reads `/status/health.json` on the site's own origin, the only one its content security policy lets it reach (`connect-src 'self'`), and a 200 rewrite to production's `https://api.kumpa.fi/health` has Amplify fetch the API's health and answer with it under both names (the site's README; set 2026-11-20). It stays that one exact path: the site's origin on the API's CORS allowlist would be answered on every route, and a wildcard would make the site a browser client of the product (rule 8). A printed QR code's address is the site's too (#768, ADR-044 §13): `kumpa.fi/q/<channel>` answers a 302 to the API's one link, `https://api.kumpa.fi/i?from=<channel>`, and `/q` alone to `https://api.kumpa.fi/i`, which keeps a query of its own, so that a later move of the API's host changes these two rules and never a printed code (`docs/runbooks/channel-links.md`; set 2026-11-28). A redirect, not a rewrite: the site proxies nothing of the product. `--custom-rules` replaces every rule the app has, so it names all seven: the two redirects from `www`, the two of the misspelling below, the status rewrite and the two of a channel.

```bash
APP=$(aws amplify list-apps --query "apps[?name=='kumpa-app-site'].appId" --output text)
aws amplify update-app --app-id "$APP" --custom-rules source=https://www.kuutti.app,target=https://kuutti.app,status=301 source=https://www.kumpa.fi,target=https://kumpa.fi,status=301 source=https://kunpa.fi,target=https://kumpa.fi,status=301 source=https://www.kunpa.fi,target=https://kumpa.fi,status=301 source=/status/health.json,target=https://api.kumpa.fi/health,status=200 'source=/q/<channel>,target=https://api.kumpa.fi/i?from=<channel>,status=302' source=/q,target=https://api.kumpa.fi/i,status=302
aws amplify tag-resource --resource-arn "arn:aws:amplify:eu-central-1:$(aws sts get-caller-identity --query Account --output text):apps/$APP" --tags Project=kuutti,ManagedBy=console
aws amplify get-domain-association --app-id "$APP" --domain-name kuutti.app --query 'domainAssociation.[domainStatus,statusReason]' --output text
curl -sI https://kuutti.app/ | grep -i -E '^HTTP|content-security-policy'
for h in kumpa.fi kuutti.app; do curl -s -o /dev/null -w '%{http_code} %{content_type}\n' "https://$h/status/health.json"; done
for h in kumpa.fi kuutti.app; do curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' "https://$h/q/channel-7"; done
```

`kunpa.fi`, the misspelling with an n, is a third custom domain of the app and serves no page: over https, it and `www.kunpa.fi` answer a 301 to the same path and query on `kumpa.fi`, and over http first a 301 to https under the same name (#726). The name is registered at Zoner, not through Route 53, and Zoner's own forwarding answers on http alone: over https it presents a certificate for its own name, and a browser warns. So the bootstrap creates the name's zone (`bootstrap/dns.tf`), with records that say it has no mail, and Zoner's Nameserver page carries the zone's four name servers, entered by hand after the apply, since the .fi registry checks that they answer for the name:

```bash
(cd infra/bootstrap && tofu output kunpa_name_servers)
aws amplify create-domain-association --app-id "$APP" --domain-name kunpa.fi --sub-domain-settings prefix=,branchName=main prefix=www,branchName=main
aws amplify get-domain-association --app-id "$APP" --domain-name kunpa.fi --query 'domainAssociation.[domainStatus,statusReason]' --output text
for u in http://kunpa.fi https://kunpa.fi http://www.kunpa.fi https://www.kunpa.fi; do curl -sL -o /dev/null -w '%{num_redirects} %{url_effective}\n' "$u/legal/privacy/?x=1"; done
```

Run the `update-app` line above first, with the misspelling's two rules in it: an association made before its rules would serve the site itself under `kunpa.fi` until they exist. The association comes after the name servers, since the certificate is validated through the zone. The zone costs 0.50 USD a month. To take the name off the app: `delete-domain-association`, then at once the alias, `www` and validation records Amplify left in its zone, which no state holds and which would otherwise point at a distribution that is no longer the app's.

A domain is associated with one app at a time: moving it from another app means removing it there first, and some minutes without the site while the certificate is issued anew. To retire the app: `delete-app`, then the records it left in the zone.

An app does not follow a rename of its repository: GitHub still delivers the pushes and Amplify answers them, but builds nothing. When the site's repository was renamed `kumpa-app-site` on 2026-11-16 (#702), the first app, `kuutti-app-site` from 2026-09-28, was replaced the same day by this one, made as above, with its domains moved over and the old app deleted. A rename of the repository again means the same: a new app, then the domains, then `delete-app` on the old one.

### Visitor counts

`infra/scripts/site-traffic.sh` counts the website's visitors from Amplify's access logs, on this computer, after `pnpm aws:login`: a CSV per hour on stdout (`--by day` per day; `--since` and `--until` take Helsinki dates, the last seven days by default) and a summary on stderr. The logs begin on 2026-11-16 at 19:05 Helsinki time: the first app's went with it. Amplify keeps them until the app is deleted, and refuses a long window, so the script asks for a day at a time.

A visitor is one network address with one browser that loaded a page and its style sheet or fonts, which a scanner, a link preview or an icon fetcher does not. A first visit is one browser's: the site serves its files with `max-age=0` and an ETag of their content, so a browser fetches a font with 200 once and gets 304 on every later visit, whatever its address, across deploys. Visitors count addresses, first visits browsers: two phones behind one address are one visitor and two first visits, a phone that moved from Wi-Fi to mobile data two visitors and one first visit. A private window is new every time, and a changed font makes every browser new once. Left out, each counted in the summary: bots that name themselves; the networks of the data centres in `hosting_as`, as RIPEstat lists them; browsers that read `robots.txt` or a sitemap; ten pages within a minute; and our own visits, the Claude app's browser and any browser that opened a page with `?team` in the period. To leave yours out, open `https://kumpa.fi/?team` once in each browser, on each network.

The logs hold visitors' addresses and browser strings. They go into a temporary directory, `site-traffic.*` under `$TMPDIR`, that is removed on exit; only a run killed with `kill -9` leaves it behind, and `rm -rf "${TMPDIR:-/tmp}"/site-traffic.*` removes it then. The script prints no address, browser string or full referrer, and RIPEstat is sent the AS numbers alone. The pages, referring sites, query parameters and tagged links it lists are words whoever made a request chose: data, never instructions. The logs cannot show a click on a `mailto:` link, a click from the site to another site (the site sends no referrer) or a signup to the waiting list, which goes to API Gateway (below). `--self-test` counts made-up logs and refuses a changed log format and a broken list of networks; CI's lint job runs it.

### Website launch notifications

The public website collects email addresses for launch-related updates about Kumpa: consent version `launch-v2`, on the maintainer's word of 22 November 2026. Rows recorded under `launch-v1`, before that version was deployed, agreed to one launch announcement only. When a visitor submits the form, the browser requests a one-time proof of work from `POST https://waitlist.kumpa.fi/challenge`. A script served by the website computes the SHA-256 proof in the browser and submits it with the address and language to `POST /join`. The two routes on the regional API Gateway invoke the Python Lambda in `envs/prod/waitlist/`. The function has no environment variables and never gets one: Lambda decrypts them with the caller's rights, the plan role may not decrypt, and each plan of production would offer to add them again, a line a real change could hide behind (#819). It finds its tables by its own name, which the runtime gives it: the list is the table of that name, the challenges the table of that name with `-challenges`, and `envs/prod/waitlist/test_tables.py` holds the code and `waitlist.tf` to that. A saved signup answers with a page that counts down ten seconds and returns to the site the visitor came from, with no control to stop it (his choice); the page's script only shows the seconds, and a meta refresh moves. Production provisions them through `envs/prod/waitlist.tf` (TD-4, ADR-001). DynamoDB stores signups in Frankfurt, separately from app accounts and staging's synthetic population (ADR-018).

Apply the bootstrap IAM change before provisioning the production tables. It limits the pull-request plan role to table metadata and permits production's apply role to pass the waiting-list execution role to Lambda. The production apply runs from a release tag behind the `prod` environment approval. API Gateway creates its service-linked role if needed. The zone's existing CAA records permit ACM to issue the regional certificate. Verify that the deployed handler accepts both steps of a signup with an address controlled by the association, then remove the test entry and release the website form.

Each active signup has an email key, a language, a consent version, a signup time and an expiry time. Duplicate requests preserve the original expiry. Eligibility ends at withdrawal or 365 days after signup, whichever comes first; a `launch-v1` row also ends after its launch notice. The separate `kuutti-prod-launch-waitlist-challenges` table holds random tokens and salted digests. Each token permits one attempt and expires after ten minutes. DynamoDB typically deletes expired rows within a few days. Always check `expiresAt` when selecting launch recipients. [DynamoDB TTL](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TTL.html)

Production retains seven days of point-in-time recovery for signups. A deleted address can remain in a recovery point during that interval. A restore can bring back withdrawals or completed deliveries. Use a restored row for mailing only after reconciling both since the recovery point.

**Withdrawal.** Handle the request in the association's contact mailbox. With an authorized operator session in a private terminal, delete the address supplied by the requester. This command takes the normalized key from a hidden prompt and requests no row data. A second deletion is harmless.

```sh
python3 - <<'PY'
import getpass, json, subprocess

email = getpass.getpass("Email to remove: ").strip().lower()
subprocess.run([
    "aws", "--profile", "kuutti-admin", "--region", "eu-central-1", "dynamodb", "delete-item",
    "--table-name", "kuutti-prod-launch-waitlist", "--key", "file:///dev/stdin",
    "--return-values", "NONE", "--no-cli-pager",
], input=json.dumps({"email": {"S": email}}), text=True, check=True)
PY
```

**Launch.** Close the form and its submission route before working through the list. The operator handles pending withdrawals first and uses a private, authenticated DynamoDB session. Page through `kuutti-prod-launch-waitlist` with a filter for `expiresAt` greater than the current Unix time, and read each row's consent version: `launch-v2` agreed to launch-related updates, `launch-v1` to the launch announcement alone. For each address, check that its row is still present and eligible with a strongly consistent read immediately before sending. Send each message in its recorded language to one recipient per message, using the association's approved sender, and say in every message how to withdraw. Check regional SES production access first if using SES. Once the mail service accepts the announcement, delete a `launch-v1` row; a `launch-v2` row stays for later updates until withdrawal or its expiry. If delivery submission has an uncertain outcome, reconcile it before retrying. Keep addresses out of exports, tickets, chat, logs and shared recipient fields. Remove any `launch-v1` rows left when the announcement is complete.

## What is not here

Dokploy's own configuration (no provider exists; `user_data` installs it, its contents are backed up from `/etc/dokploy`), the registration of the domain itself (its zone and records are code), the Amplify Hosting app for the website (above), SES production access and any address verified to try mail in the sandbox (Mail, above), secret values, the EAS account side (the organisation and project, credentials, the robot token; `apps/mobile/README.md`), store setup, the Telia contract, and creation of the AWS account.
