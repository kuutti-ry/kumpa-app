# ADR-083: Staging applies as a role of its own

- Status: proposed (#25, on the maintainer's choice of 2026-12-25 in chat among the ways to close the path: a role limited to staging, with no click added; built as written here and applied by him on 2026-12-25, "Carrying it out" below; accepting it is his), amended 2026-12-29 by ADR-072 (§8 there: staging's records and the boundary's sender are `kumpa.fi`'s alone, #703; see History)
- Date: 2026-12-25
- Follows: TD-4 (one vendor, one account), TD-19 (the parameter store and the instance role), ADR-001 (the CI roles and the permissions boundary, amended here), ADR-018 (staging holds invented people), ADR-025 (its Open list named this), ADR-043 §6 (whom staging may mail), ADR-049 (production is applied from a tag, behind a reviewer), ADR-066 and ADR-067 (what the plan role may not read), ADR-078 (the reboot alarm), CLAUDE.md rule 2; issue #25

## Context

`kuutti-ci-apply` applied both environments. It is AWS's `PowerUserAccess` with scoped IAM, and its trust admitted the GitHub environments `staging` and `prod` alike. `prod` waits for a reviewer. `staging` takes `main` and waits for nobody, so the approval stood in front of a job and not of the role: whatever ran on `main` in the environment `staging` could change or delete anything of production's. Three jobs could be made to, `apply staging`, the panel's upload and any new workflow that names the environment, and the review of the pull request was all that stood in the way.

Two roles with the same rights would change nothing, since a right in AWS is over the account and not over an environment. What has to differ is the policy, and only staging's, because staging is the side with no person in front of it.

CloudTrail's ninety days to 2026-12-25 show how little staging's applies need: 125 runs, of which 28 wrote anything, and one of the 27 since 2026-11-18.

## Decision

1. **Staging has an apply role of its own, `kuutti-ci-apply-staging`,** declared in `infra/bootstrap/apply-staging.tf`. Its trust asks for the environment `staging` and for the ref `refs/heads/main`, so that the environment's setting is not the only thing that says `main`. No reviewer is added: every merge still applies and deploys staging by itself.

2. **It reads what the plan role reads,** less two things. Of the state bucket it reads `staging/*` alone, so neither production's state nor any backup of Dokploy. `kms:Decrypt` is refused except through EC2, which starts a box on its encrypted volume with it.

3. **It writes from an allow-list held to staging.** A write is held by the first of these that the service offers:

   | held by | what |
   |---|---|
   | a name in the ARN | the state object, the two buckets, SSM parameters and documents, log groups, topics, alarms, the database, the edge's address sets, the box's IAM role |
   | the tag `Environment` already on the resource | EC2 and the network, a distribution's invalidations |
   | the name of a host | Route 53 records: `*.staging.kumpa.fi` |
   | an id written in the policy | CloudFront's cache, origin-request and response-headers policies, the health check |

   What none of them holds is not in the list. A tag in the request holds nothing, since the caller writes it, and neither does the first resource of a call that names a second one IAM does not ask about (point 4). It is `PowerUserAccess` with denies that was refused here, not the length of the list: a deny list fails open on the way nobody thought of (a snapshot of production's volume, a command on its box, a new box under its role), and an allow-list fails closed, as a red `apply staging`.

4. **Some rare acts stay the maintainer's,** by a local apply of `envs/staging` after reading the plan, because nothing could hold them to staging or because they hand over more than staging:

   - **CloudFront's distributions and functions, with their certificates and new policies.** A function of staging's may name production's key value store, and a distribution of staging's production's function, and IAM asks about the store and the function in neither call. So a role that changes staging's could have a page print production's origin proof (ADR-066).
   - **Metric filters, the edge's web ACL and saved log queries.** A filter on staging's log writes into any namespace, production's as well, where a forged value would raise an alarm or hold one quiet; a web ACL counts under a metric's name it gives itself; a saved query is changed by its id alone, whosever it is.
   - **What makes a box or hands on a right:** rebuilding the box (`ec2:RunInstances` with `iam:PassRole`), a signing key or key group (CloudFront's take no resource, so a role that changes staging's changes production's), a new IAM role, a snapshot or a restore, and the one alarm that reboots a box (ADR-078), since an alarm acts on whatever box it names.

   Staging's applies made a write of the first two kinds in 13 runs of the ninety days, the last on 2026-11-17. `infra/README.md` (Staging's own apply role) has the command. It begins with `tofu init -lockfile=readonly`, and so do the workflows: the staging role may write staging's state, a plain `init` installs any provider a state names, and the plan then runs it with the rights of whoever plans.

5. **Staging's box has a boundary of its own, `kuutti-boundary-staging`.** The staging role edits the box's policies, so what keeps those to staging has to stand where it may not reach. The account's boundary has `PowerUserAccess`'s shape and would let a policy naming `/kuutti/prod/*` through. The new one lists what the box does on staging and the Session Manager agent's calls. The staging role may change the box's role only while it carries this boundary, and may set no other. Neither apply role may change a `kuutti-ci-*` role or a `kuutti-boundary*` policy.

6. **Production keeps `kuutti-ci-apply` with its rights as they were,** behind `prod`'s reviewer, and that role stops trusting `staging`. Scoping it too would protect staging, which holds invented people, at the price of a second list on a path a person approves each time.

7. **The session preferences move to the bootstrap** (`sessions.tf`): the document `SSM-SessionManagerRunShell` and the log group `/kuutti/ssm-sessions` are the account's, and a role that could edit them could turn off the log of a shell on production's box. They are imported there and forgotten by staging's state, never destroyed.

8. **One table says what the roles may do, and CI asks AWS.** `.github/scripts/apply-roles.sh` holds rows of role, answer, actions and resource, and `infra-oidc.yml` puts each to IAM's policy simulator on every change of `infra/`, as the plan role: staging's writes are allowed, the same writes on production are refused, and so are the ways round a tag or a boundary. The box's boundary is judged by itself, under a policy that allows everything, because the role's own policy is one staging may rewrite. `apply-roles.test.sh` shows that the check can fail, and that every write of the policy has a row that allows it and one that refuses it elsewhere. The gate of `infra-oidc.yml`, by hand from `main`, tries for real what the simulator cannot judge: assuming production's role, and a write under production's state; and it reads that the box's role carries the boundary.

9. **The plan role loses the reads of data** found on the way, and staging's role with it: tailing a log live (`logs:StartLiveTail`), SES's suppression list (`ses:GetSuppressedDestination`, `ses:ListSuppressedDestinations`), Amplify, whose answers hold the website's environment variables (`amplify:Get*`, `amplify:List*`), and Performance Insights, whose answers hold the text of the statements a database ran (`pi:Get*`, `pi:Describe*`). `ReadOnlyAccess` holds them, and a branch's workflow could have used them on production. CloudTrail's ninety days show no such read of Amplify's app or branches, or of Performance Insights, by a CI role.

## Carrying it out

All of it is the maintainer's, with the pull request open, and steps 1 to 3 in one sitting: between them the session preferences belong to two states.

1. `pnpm aws:login`, then in `infra/bootstrap` on the pull request's branch `tofu plan -var 'deploy_environments=["staging","prod"]'`, and `tofu apply` with the same `-var` once the plan reads as expected: the new role, its policies and the boundary added, the two session objects imported, nothing destroyed. With the `-var`, `kuutti-ci-apply` keeps `staging` until step 3 has proven the new role.
2. `gh variable set AWS_APPLY_ROLE_ARN --env staging --repo kuutti-ry/kumpa-app --body "$(tofu output -raw ci_apply_staging_role_arn)"`. The environment's variable wins over the repository's, which production goes on using.
3. Run the pull request's `Infra OIDC` again, which is red until step 1, then merge. `apply staging` puts the box's role under its boundary and forgets the two session objects; green, it is the proof step 4 waits for.
4. `tofu apply` in `infra/bootstrap` on `main`, without the `-var`: `kuutti-ci-apply` now trusts `prod` alone. Until this step production is as open as before, and nothing turns red if it is forgotten but step 5.
5. `gh workflow run infra-oidc.yml --repo kuutti-ry/kumpa-app --ref main -f gate=staging`: green means that staging runs as its own role and is refused production's role and state.
6. The next morning, that staging's API answers and that the night's Dokploy backup is in the bucket: a right missing from the boundary shows there and not in a run.

Merged before step 1, `apply staging` goes red at the box's boundary, which does not exist yet, and changes nothing of production; it is run again after step 1.

## Consequences

- A run on `main` in the environment `staging` holds no write on production's AWS resources, whoever wrote the workflow, but for production's metrics; that and what the two still share are under What it does not do.
- A red `apply staging` is now an ordinary event: a write or an id the policy lacks. It is fixed in `apply-staging.tf` with a row in the table, and applied by the maintainer, whose apply the bootstrap always is. An agent cannot finish such a run, so a change that needs it, or one of point 4's, says so in its pull request.
- A policy of CloudFront's or a health check that staging replaces has a new id, which the list does not know until it is written there.
- A right added to the box's role in `modules/compute` or `modules/media` is added to staging's boundary first. Without it nothing turns red: the call is refused on the box. The table's rows for the box are where a missing one is found before that.
- Nothing is added to the bill.

**What it does not do.** Production runs `main`'s code at the next release, so a person still reads what lands there. Whoever may apply production may reach its HMAC key by replacing its box, which the reviewer and the tag guard (CLAUDE.md rule 2). SES's reputation, the account's quotas and the bill stay shared. Staging's box may mail its testers alone, but by its role's own policy, which staging's apply role may rewrite; the boundary holds the sender, `noreply@kumpa.fi`, and not the recipient, since the testers' list is a repository variable. The token that sends pushes is one value in both environments, which sends nothing without a device's own token and may view the organisation's projects at Expo (`docs/runbooks/rotation.md`). And staging's box can still write a metric of production's: CloudWatch makes metrics of log lines in its embedded format, in whatever namespace the line names, and asks for `logs:PutLogEvents` alone, so a forged value could raise an alarm of production's or hold one quiet. No policy sees that; an account setting stops it (Open). The staging role still reads production's metadata, as any pull request's plan does.

## Open, the maintainer's

- Which refs `prod` admits (`v*` tags today, `main` as well once the deploy button is to take it, ADR-049 §7). The trust of `kuutti-ci-apply` names no ref until that is settled.
- A customer-managed KMS key for `/kuutti/prod/*`, whose policy names the instance role and the maintainer: about 1 USD a month, and a second lock on rule 2 against everything but an approved apply.
- Turning off CloudWatch's metrics from log lines for the account, which nothing of Kuutti's uses: `aws logs put-account-policy --policy-type METRIC_EXTRACTION_POLICY --policy-name no-metrics-from-log-lines --policy-document '{"EmbeddedMetricFormat":{"Status":"Disabled"}}'`. By the CLI, since OpenTofu's AWS provider does not document that type yet. Until then the last sentence of What it does not do stands.

## Alternatives considered

- **Two roles with the same rights:** changes the name in CloudTrail and nothing else.
- **A reviewer in front of `apply staging`,** with a small role for the panel's upload: about forty lines and no list to keep, and it closes the unattended path. The approved run would still hold all of production, and a click asked at every change of `infra/` stops being read. It was the agent's recommendation this close to the opening, for its smaller risk of a red run; the maintainer chose no clicks.
- **A second AWS account for staging:** the strongest, and it needs none of the list. It means a second bootstrap, staging rebuilt, its zones delegated and two accounts to keep, against the rule of one account. Nothing here stands in its way later.
- **Scoping production's role as well:** point 6.
- **An SCP:** service control policies do not reach the organisation's management account, which this one is.

## History

- 2026-12-29 (#910, ADR-086 §3): the boundary of staging's box names one call more, `transcribe:StartStreamTranscription`, for the check of a voice answer.
- 2026-12-29 (#703, ADR-072 §8): amended. `kuutti.app` has no host of staging any more, so the role writes records under `*.staging.kumpa.fi` alone, and the boundary admits `noreply@kumpa.fi` alone.
- 2026-12-27 (#25): carried out. Steps 1 to 4 were the maintainer's on 2026-12-25. Step 5 passed on 2026-12-27: staging ran as its own role and was refused production's role and state ([run](https://github.com/kuutti-ry/kumpa-app/actions/runs/52071066362)), and the same check behind `prod`'s reviewer ran as `kuutti-ci-apply` ([run](https://github.com/kuutti-ry/kumpa-app/actions/runs/52072850822)). Step 6: staging answers, and its Dokploy backups of 26 and 27 December are in the bucket.
- 2026-12-25: written, and built in the same pull request.
