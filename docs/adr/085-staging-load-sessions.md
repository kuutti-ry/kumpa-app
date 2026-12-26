# ADR-085: Short-lived staging sessions for the queue load test

- Status: accepted (#686, approved by the maintainer in chat on 2026-12-26)
- Date: 2026-12-26
- Follows: TD-1 (bank identity), TD-19 (seeded staging environment), ADR-014 (invented people), ADR-018 (container and database checks), ADR-026 (request limits), ADR-041 (velocity checks), ADR-062 (queue), ADR-081 (store review).

## Context

The [November run](../runbooks/capacity.md#the-table) measured repeated reads on a small demo. Testing the whole pool requires a like or pass on each card. A decision changes a person's day. The reviewers need their accounts intact, and no test bank login maps to the generated population. Session Manager records terminal input and output.

## Decision

1. **Keep the job inside staging.** Bundle `demo-load.js` separately from the API. Require `--env staging`, the staging process checks and verification of the managed database target under ADR-018 for setup and recovery. Pin the database to the `kuutti-staging` RDS endpoint in `eu-central-1` with verified TLS and the image’s CA bundle. Matching must already be open for setup. Hold a database lock through cleanup and refuse an overlapping fixture. No HTTP route, bank change, app change or production use.
2. **Add an isolated set of identities.** Generate 5,000 new accounts with seed 73 and the usual distribution, including unfinished accounts and outdated consents. Give generated profiles two approved placeholder photo rows each. There are no image objects. Measure eligible people with `subjectsOfPond` and distinguish them from the existing population, which stays in the same pool. Never replace the demo or give an existing account a session.
3. **Send only digests through the terminal.** The laptop creates random access tokens in memory. The operator passes their ordered SHA-256 digests to the job. The job issues 15-minute sessions for 50–400 distinct eligible accounts in this set. There is no usable refresh token. Only normal authenticated requests to staging carry the tokens. The runner verifies the expected accounts against IDs derived from the ordered digests before load. It confines likes to the temporary population. A pass records a decision in the driver's own queue.
4. **Bound the run.** Reserve a quiet window between completed demo resets, clear of store review, testers, deploys and scheduled jobs. Require at least 50 drivers per visit per second at the highest rate so each visit can request a page. Keep the existing budgets, refusal rules and stop conditions. Apply only the temporary staging limit and edge exception approved for that window. Record their prior state and restore it even after failure.
5. **Remove what the job created.** The operator requests cleanup immediately after the run. The job also attempts cleanup on EOF, interrupt and expiry. After a lost connection, hard kill or uncertain outcome, the operator runs the idempotent cleanup command. Remove only identities proven to belong to the fixture and their dependent data. If ownership is uncertain, stop and investigate. The [runbook](../runbooks/capacity.md#staging-queue-test) covers verification and recovery.

## Consequences

The API still enforces sessions, matching and rate limits. During the run the extra profiles can appear in the shared demo, and their placeholder images will not load. The test measures queue decisions and URL issuance. It gives no upload, image transfer or bank throughput figure. Session expiry bounds access, but leftover database rows after a crash require cleanup. A limit change needs two API restarts. Session Manager may retain digests in its logs.

## Open, the maintainer's

The staging measurement and any decision on queue optimization remain open. Deployment and testing depend on a clear review window at both stores and the operational checks in the runbook.

## Alternatives considered

- Driving the bank personas would spend their daily allowances and change what reviewers see.
- A public login for generated accounts would expose a new sign-in path. Passing bearer tokens through the staging shell would put credentials in the session log.
- Replacing the demo population and resetting it afterwards would overwrite other testers' work.

## History

- 2026-12-24: the maintainer deferred staging session creation. [#814](https://github.com/kuutti-ry/kumpa-app/pull/814) added local decisions. [#686](https://github.com/kuutti-ry/kumpa-app/issues/686#issuecomment-8029664422) remained open.
- On 2026-12-26 the maintainer first authorized local preparation, then accepted ADR-085 in chat and requested staging deployment and the load test if both stores were clear of review.
