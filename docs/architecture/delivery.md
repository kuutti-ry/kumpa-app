# Delivery

<!-- draws
.github/workflows/build.yml
.github/workflows/deploy.yml
.github/workflows/deploy-button.yml
.github/workflows/updates-rollback.yml
.github/workflows/admin-deploy.yml
.github/workflows/release.yml
.github/workflows/demo-reset.yml
.github/workflows/infra.yml
.github/workflows/infra-prod.yml
.github/workflows/infra-oidc.yml
.github/workflows/eas-build.yml
.github/workflows/ci.yml
.github/workflows/dco.yml
.github/workflows/dependabot-merge.yml
.github/workflows/secret-scan.yml
.github/workflows/e2e.yml
.github/workflows/e2e-admin.yml
.github/scripts/
apps/mobile/eas.json
infra/bootstrap/main.tf
infra/bootstrap/apply-staging.tf
infra/envs/staging/api-failover.json
infra/envs/prod/api-failover.json
infra/modules/failover/templates/user_data.sh.tpl
-->

How a change travels from a pull request to the staging box, the phones and, at a release or by the deploy button, production: which workflow does what, in which order, and what each step may touch, by its GitHub environment, its AWS role and its secrets, named and never shown. It is for a contributor who wants to know what their pull request sets off, and for a reviewer of `.github/workflows`. The checks of `ci.yml`, `e2e.yml` and `e2e-admin.yml` appear only as far as they gate delivery. The view draws ADR-001, ADR-004, ADR-020, ADR-025, ADR-028, ADR-049, ADR-051, ADR-057, ADR-063, ADR-070, ADR-072, ADR-079, ADR-084, ADR-087 and ADR-088.

Four roles reach AWS, all made by `infra/bootstrap` and assumed by a job's GitHub OIDC token (the fourth, `kuutti-ci-export`, is the weekly export's, delivers nothing and is not drawn); no AWS credential exists in any secret. `kuutti-ci-plan` is AWS's read-only access less every data read and decryption, and trusts any pull request of this repository and `main`. `kuutti-ci-apply-staging` reads the same and writes on staging's resources alone, and trusts only a job in the GitHub environment `staging` on `main`. `kuutti-ci-apply` is power-user access with scoped IAM and no hand in Identity Center, where people's own access is made (ADR-001), and trusts only a job in `prod` (ADR-083). The two GitHub environments: `staging` takes deployments from `main` alone, with no reviewer; `prod` takes `v*` tags, and `main` for the deploy button since 2026-12-25 (part 6), behind its reviewer. A pull request deploys nothing before it merges (ADR-070): the environments `preview` and `preview-cleanup` were deleted on 2026-11-16 and 2026-11-18, and no workflow names either.

## Part 1: a pull request

```mermaid
flowchart TB
  accTitle: Delivery, part 1: a pull request
  accDescr: Every push to a pull request runs the fourteen required checks, and builds and smoke-tests the API image without pushing it, in a job that may write nothing, then rehearses the push against a registry on the runner. A change under infra is planned for staging and production by the read-only role. Nothing is deployed. Merging needs the checks green and one approving review, and is a squash. The Maestro flows run only with the label e2e, the panel's flows when what they exercise changed; neither gates the merge. The contract check holds every push to what a build of the base can read and send, and does not gate the merge either.
  n1["A branch of this repository, with a pull request"]
  subgraph gates["What a merge waits for"]
    n2["ci.yml: twelve required checks, no environment, no secret"]
    n3["dco.yml and secret-scan.yml: DCO sign-off and TruffleHog, required"]
    n4["One approving review, or an admin's bypass; no workflow approves"]
    n5["Squash merge into main, the branch up to date"]
  end
  subgraph prwork["What a pull request builds and plans"]
    n6["build.yml image: built and smoke-tested on arm64, never pushed, no right to write"]
    n54["build.yml push rehearsal: the push job's steps against a registry of the runner's own, no login"]
    n7["infra.yml checks formatting, replacement and mail routing without AWS, and plans staging and prod as kuutti-ci-plan"]
    n8["infra-oidc.yml checks data access and simulates mail permissions"]
    n9["e2e.yml and e2e-admin.yml: the Maestro flows with the label e2e, the panel's flows when it changed; not required"]
    n10["ci.yml contract: the API's contract against the base's, for the app builds that are out; not required"]
  end
  n1 -->|"every push"| n2
  n1 -->|"every push"| n3
  n1 -->|"every push"| n6
  n6 -->|"the digest it tested, its registry's storage"| n54
  n1 -->|"infra, workflow or script change"| n7
  n1 -->|"when infra/ changed"| n8
  n1 -->|"with the label e2e; the panel's paths"| n9
  n1 -->|"every push"| n10
  n2 -->|"green"| n5
  n3 -->|"green"| n5
  n4 -->|"approved"| n5
```

### Steps

1. A branch of this repository with a pull request. Every push starts the workflows below. A pull request from a fork, or from Dependabot, gets no secret. No pull request deploys anything (ADR-070).
2. `ci.yml`: `typecheck`, `lint`, `test-api-packages`, `test-mobile`, `i18n`, `licenses`, `audit`, `scenarios`, `schema-drift`, `compose`, `issue-link` and `workflows`, each a required check. None has an environment, a role or a secret. `i18n` also reads the deployed website's `/legal/versions.json`, and `workflows` holds every workflow to its permission rules. `schema-drift` compares migrations with the first parent and rejects changes to existing SQL, snapshots and journal entries (#809).
3. `dco.yml` and `secret-scan.yml`: the checks `DCO sign-off` (every commit signed off) and `TruffleHog` (no secret in the range), the last two of the fourteen the `main` ruleset requires. Beside TruffleHog, `No font in any commit` reads every commit of the range for a font file (ADR-052); it is not required, and no later push cancels it.
4. One approving review, and a second for changes no person is attributed to; a new push dismisses an approval. Repository admins may bypass the rule, and the maintainer's own pull requests merge that way, since GitHub refuses an author's approval of their own. No workflow approves: the organisation's setting that would let Actions approve pull requests is off (Open, #609), so `pull-requests: write` in a pull request's jobs can comment and label but never approve.
5. The merge: a squash, and only with the fourteen checks green on a branch that is up to date with `main` (strict checks). A minor or patch update of Dependabot's is merged by `dependabot-merge.yml`, on a schedule and past the review of step 4, as a GitHub App that the ruleset lets pass on pull requests only: `merge-dependabot.sh` holds it to every check and to one commit that Dependabot itself pushed, not to a branch up to date with `main`, and leaves majors and what can move the phone app's native side to a person. It does the same in the website's repository (ADR-087).
6. `build.yml`, job `image`: the API's image, built once, natively on an arm64 runner, never under emulation, with BuildKit's provenance and an SBOM, into a registry on the runner's loopback (`local-registry.sh`). It is then pulled from that registry by its digest, started against a Postgres 17 service until `/health` says the database is reachable and the migrations current, and checked for its licence and third-party notices. The job holds no scope beyond reading the repository, no secret and no login: a pull request's code and its dependencies run here, in the build and in the container. Both can reach the runner's registry and the Postgres beside it, since the builder shares the runner's network to push there; neither holds anything, and the registry keeps content under its own hash, so what leaves the job is named by the digest the build answered with. For a pull request the image is never pushed: nothing deploys a pull request (ADR-070). The registry's storage leaves the job as one file, an artifact of the run kept for a day, and the file's SHA-256 leaves it as the job's own answer: any job of a run can replace an artifact, and none can change another job's answer.
7. For changes to `infra/`, `.github/workflows/infra.yml` or `.github/scripts/`, the `fmt` job checks formatting and exercises API startup, address handover, OIDC, polling and rollback with fakes. Its OpenTofu tests use a mock provider without AWS credentials. The bootstrap test `mail-feedback.tftest.hcl` plans just the mail feedback path. In parallel, a pull request from this repository gets `init`, `validate` and `plan` for `envs/staging` and `envs/prod` as `kuutti-ci-plan`, each plan a sticky comment. CI never uses the live bootstrap state or applies that root.
8. `infra-oidc.yml`, when `infra/` or its own workflow changed, or by hand: proves that `kuutti-ci-plan` can still be assumed from a pull request, still cannot decrypt a SecureString parameter, and is refused every other read the bootstrap's `ci_plan_deny_data` denies, and that the apply roles and staging's box may do what a table says and no more. `.github/scripts/plan-role-denies.sh` reads the denied actions from that policy's text and probes those it can test safely against nonexistent resources. Each probe must return AccessDenied. The script records why it skips the others. In particular, a real SQS receive could hide a permanent bounce or complaint from the API, so the role check uses IAM simulation for that action (#196). A deny declared but not yet applied by the maintainer fails the run, and so does a denied action with neither a probe nor an explicit exception. `.github/scripts/apply-roles.sh` holds the table: staging's writes, the same writes on production, the ways round a tag or a boundary, and the box's boundary by itself, each put to IAM's policy simulator, which calls nothing (ADR-083). The table checks that the staging box can consume its feedback queue, that it cannot use production’s queue or SES configuration set, and that staging’s recipient limit still applies.
9. `e2e.yml`: the Maestro flows on Android emulators against a local stack on the runner (ADR-020 §6 and §7), on a pull request only with the label `e2e`, and on every push to `main`. `e2e-admin.yml`: the moderation panel's flows in Chromium against the same stack and the panel's production build under its host's headers (ADR-051), on a pull request that changes what they exercise (the panel, the API, the packages, the mock bank, the panel's host module, or the stack's and the workspace's files: `docker-compose.yml`, `env.example`, the manifests, the lockfile, `tsconfig.base.json` and the pnpm action), and on every push to `main`. Neither has an environment or a secret, and neither is a required check: they gate no deploy.
10. The thirteenth job of `ci.yml`, `contract`, runs on a pull request only. It compares `apps/api/openapi.json` with the base and fails on what an app build of the base could no longer read or send, unless a commit message declares the break (`Contract-break:`, ADR-082). It has no environment, role or secret. Making it a required check is the maintainer's decision (ADR-082, Open 1).

One box drawn since, numbered after the view's last so that the others keep their numbers:

54. `build.yml`, job `push rehearsal`, on a pull request only, with no scope, no secret and no login. On another runner it fetches the artifact of step 6, opens it only if it has the SHA-256 the image job answered with, serves the registry again, and runs `push-image.sh` as `main`'s push runs it (step 55), into a second registry of the runner's own in GHCR's place; then it pulls the image back from there by the digest that was tested. A pull request cannot run the push itself, so a change to the push's steps, to the registry's image or to an action they use is tried here before it meets `main`. It is not a required check.

## Part 2: a merge to main

```mermaid
flowchart TB
  accTitle: Delivery, part 2: a merge to main
  accDescr: A merge builds and smoke-tests the API image, pushes the tested digest and attests it before calling deploy.yml for staging. The workflow serialises deploys and reads the destination from the commit. Off and standby use Dokploy. During elect and drain deployments stop. Production uses the live path through Parameter Store and CloudWatch. It blocks image writes until the alarm configuration confirms handover. The public health check precedes the EAS Update. For production, two more jobs export the app's update and sign it into Kuutti's own bucket in the EAS Update's place, from the commit that adds the root certificate on. The panel follows the deploy. Infrastructure, native builds and end-to-end flows run separately.
  n14["The squash commit lands on main"]
  subgraph buildyml["build.yml"]
    n15["image: built once with provenance and an SBOM, smoke-tested, no right to write"]
    n55["push: that image to GHCR by its digest, as kuutti-api:SHA and :main, packages: write"]
    n16["attest: a signed provenance attestation"]
    n17["deploy staging: calls deploy.yml with the image by its digest"]
  end
  subgraph adminyml["admin-deploy.yml, environment staging, called by build.yml"]
    n18["admin panel: built against the staging API, no credential"]
    n19["admin staging: the bucket's root, the invalidation and the checks, kuutti-ci-apply-staging"]
  end
  subgraph deployyml["deploy.yml, one API rollout at a time per environment"]
    n60["Select API destination from the commit with contents read only. Elect and drain stop here"]
    n61["Live (#741). Scoped OIDC updates SSM for one host or a warm pair and checks CloudWatch"]
    n20["Staging deploy job with DOKPLOY_TOKEN updates Dokploy's api application"]
    n21["Public /health must report the expected commit and db ok"]
    n22["EAS Update to channel staging, EXPO_TOKEN, then source maps to Sentry, SENTRY_AUTH_TOKEN"]
    n28["Production only, off until its root certificate is in the repository (#906): export with no credential of Expo's, then sign with UPDATES_SIGNER into the updates bucket as kuutti-ci-apply"]:::notbuilt
  end
  n23["infra.yml: plans both, checks phase, applies staging as kuutti-ci-apply-staging, environment staging"]
  n24["eas-build.yml: a native build on EAS when the fingerprint changed, environment staging, EXPO_TOKEN"]
  n27["e2e.yml and e2e-admin.yml: the end-to-end flows, after the merge"]
  n14 -->|"every push to main"| n15
  n15 -->|"the digest it tested, its registry's storage"| n55
  n55 -->|"the digest"| n16
  n55 -->|"the image by digest"| n17
  n16 -->|"attested, with STAGING_ENABLED"| n17
  n17 -->|"calls"| n60
  n60 -->|"off or standby"| n20
  n60 -->|"live"| n61
  n61 -->|"fresh reports"| n21
  n20 -->|"done"| n21
  n21 -->|"with EAS_ENABLED"| n22
  n17 -->|"after the deploy"| n18
  n18 -->|"once the panel's variables are set"| n19
  n14 -->|"infra, workflow or script change, with STAGING_ENABLED"| n23
  n14 -->|"with EAS_ENABLED"| n24
  n14 -->|"every push to main"| n27
  n21 -.->|"production, in place of the EAS Update"| n28
  classDef notbuilt stroke-dasharray: 5 5
```

### Steps

14. The squash commit lands on `main`. Nothing below waits for `ci.yml` or `e2e.yml` on `main`: the ruleset held the pull request to the checks before the merge.
15. `build.yml`, job `image`: the same build and smoke test as step 6, with the same rights: none to write. The API reports its version as the root `package.json`'s with the short commit, `0.y.z-<sha7>` (ADR-028). What the job hands on is the digest of the image it tested and its registry's storage.
16. Job `attest`: a provenance attestation of the digest step 55 pushed, signed through Sigstore and kept by GitHub and beside the image (`id-token: write` and `attestations: write`, no AWS role). `gh attestation verify` checks it before any deploy by hand (`infra/README.md`, Build provenance).
17. After both `push` and `attest` succeed, `build.yml` calls `deploy.yml` if `STAGING_ENABLED` is `true`. It passes `staging`, the digest from step 55 and the short commit that `/health` must report. The call allows `contents: read` and `id-token: write` and inherits secrets. Only the `failover` job requests OIDC within `deploy.yml` (step 61).
18. `admin-deploy.yml`, which `build.yml` calls after the deploy, job `admin panel`: in the environment `staging` for its variables only, with no role and no secret, it builds the panel with `VITE_API_URL` set to the staging API. Until `ADMIN_URL`, `ADMIN_BUCKET` and `ADMIN_DISTRIBUTION_ID` are set it stops green and the next job is skipped.
19. Job `admin staging`: in the environment `staging` as `kuutti-ci-apply-staging`, installing nothing, it writes the build to the root of the panel's bucket (the hashed files first, then `index.html` without caching, never under `fonts/`, where the maintainer puts Saiga by hand, ADR-052; whatever else the build does not carry goes, the previews' `pr-<n>/` of before ADR-070 among it), invalidates `/*` and waits, then reads the served pages' headers back, `font-src 'self'` among them, and checks that the API's CORS admits the panel's origin and refuses another (ADR-025 §5).
20. For `off` or `standby`, step 60 skips the `failover` job. The `deploy` job in `staging` uses `DOKPLOY_TOKEN` to point Dokploy's `api` application at the digest and waits up to ten minutes. The box pulls the image without a credential. If `DOKPLOY_URL` is unset, the job ends green and skips the API deployment, health check and update.
21. `wait-healthy.sh` polls the public `API_URL/health` for the expected seven-character commit and `db` equal to `ok`, allowing about five minutes. The `deploy` job does this for Dokploy. In the `live` phase the `failover` job does it before handing over to `deploy` (step 61). The container's loopback liveness probe cannot satisfy this check.
22. The `deploy` job may proceed only after successful selection and either a skipped `failover` for Dokploy or a successful `failover` for `live`. A failed or cancelled rollout blocks the update. With the API ready and `EAS_ENABLED` set to `true`, `eas update` publishes the same commit's JavaScript to the `staging` channel using `EXPO_TOKEN`. The job then uploads source maps to Sentry if it has `SENTRY_AUTH_TOKEN`. This runner has no OIDC permission.
23. Before applying the saved plan, the phase check rejects skipping preparation or handover and changing capacity on a running group (#741). For the changes in step 7, `infra.yml` runs the same tests and plans on `main`. With `STAGING_ENABLED` set to `true`, `apply staging` plans and applies together in `staging` as `kuutti-ci-apply-staging`. A missing permission fails the job. The maintainer can amend the bootstrap or apply a change such as a distribution update by hand (ADR-083). The repository variables `ALERT_EMAIL` and `MAIL_TESTERS` reach OpenTofu as inputs. This workflow and `build.yml` run independently.
24. `eas-build.yml`, while `EAS_ENABLED` is `true`, in the environment `staging` with `EXPO_TOKEN`: for each platform of `EAS_PLATFORMS` (Android unless set), it compares the project's fingerprint with the newest development build's, and starts a build on EAS only when they differ, cancelling older builds of the same profile still queued. On the builder, before the install, the `eas-build-pre-install` hook fetches Saiga, the typeface, with `FONTS_TOKEN`, an EAS secret and no GitHub one (ADR-052); without it the build is in the system font. A job that reads nothing secret first checks, on a production build only, that the catalogues are complete and consent wording has no draft markers. Build links go to the issue named by `EAS_BUILDS_ISSUE`, when set, with `issues: write`.
27. `e2e.yml` and `e2e-admin.yml`: every push to `main` runs the Maestro flows in eight parallel jobs and the panel's flows in one. A failure here says something is broken on `main`; it does not hold the deploy, which has already run.
28. Production's own signed update (ADR-088), in place of step 22's. It is built and switched off: `target` answers `signed` only for `prod` and only at a commit that has `apps/mobile/updates-root.crt`, which waits for #906. From that commit on, the `export` job starts beside `failover`, so one approval covers both. It exports the JavaScript with the addresses that `prod`'s variables hold and nothing from Expo's account, sends the source maps to Sentry, and answers with the SHA-256 of what it packed. The `update` job follows a healthy API (step 21). It installs nothing, takes the file into a folder of its own, opens it only if it has that SHA-256, signs it with `UPDATES_SIGNER`, writes it to the updates bucket as `kuutti-ci-apply` with the manifests last, and asks for it as a phone does. It ends red when the signer has under sixty days left, with the update already out. Until then, and for staging after it, Expo's updates are unsigned: whatever holds `EXPO_TOKEN`, in either environment that has it, can publish to any branch, the ones behind `staging` and `production` included (ADR-004 §4).

One box drawn since, numbered after the view's last:

55. `build.yml`, job `push`: the one job that writes the image to GHCR (`packages: write`; `attest` holds the scope too, for the signature it puts beside the image), for `main` and for `v*` tags alone, after `image` and after `release gate` (step 56), which checks nothing on `main`. It checks out `.github/scripts` and nothing else of the commit, and runs three scripts from there; it builds nothing, installs nothing and starts no builder. It fetches the artifact of step 15 and opens it only if it has the SHA-256 the image job answered with (`local-registry.sh unpack`), so a file another job of the run put in its place is refused unread. It serves the image job's registry again, logs in to GHCR, and `push-image.sh` copies the image from there by the digest that was smoke-tested, under the full commit hash and `main`, with the provenance and the SBOM its build attached. A digest names the bytes, so GHCR holds what the smoke test ran or the copy fails, and the script asks GHCR for that digest before it hands it on. The job's answer is that digest, and no later job reads a tag.

One workflow has no box, since it delivers nothing new. `updates-rollback.yml`, by hand on `main` behind `prod`'s reviewer, publishes an earlier signed update of production's again: it reads the update from the bucket's own history, checks its signature and its name, signs it as a new one and puts it out as step 28 does, sharing that job's lock (`docs/runbooks/incident.md`, A bad app update).

The shared deployment workflow also handles release tags and button deployments.

60. `deploy.yml` serialises the button, merges and tags in `api-rollout-<environment>` with `cancel-in-progress: false`. Its `target` job has only `contents: read`, no environment and no AWS role. It reads `phase` and `capacity` (`single` or `warm`) from `infra/envs/<environment>/api-failover.json` at the checked-out commit, the same input OpenTofu uses. Staging selects `off`. Production uses `live`. Both select `single`. Step 61 verifies the handover before changing the approved image. `standby` still deploys to Dokploy. `elect`, `drain`, a missing file or an unknown value stop the workflow before either deployment job.
61. In `live` (#741, ADR-079) the `failover` job installs no packages. `failover-aws-oidc.sh` assumes the environment's apply role with a session for `cloudwatch:GetMetricData` in `eu-central-1` and `ssm:GetParameter` and `ssm:PutParameter` on the selected image parameters under `/kuutti/<environment>/`. Production also uses `cloudwatch:DescribeAlarms` to confirm that the status alarm now watches the expected group and the original reboot alarm is gone before allowing an image change. With `single`, `deploy-failover.sh` updates `api-image`. With `warm`, it checks for one leader, updates the standby's `api-image-a` or `api-image-b` first and checks the standby and leadership before updating the other. Each stage allows six minutes. Fresh `ApiActive` and `ApiCurrent` reports must agree in the same minute after approval, with one active API and the requested digest confirmed on every host before step 21. On timeout or public check failure the script attempts to restore only the approvals it changed. Conflicting versions stop further writes. Restoring a parameter alone cannot establish that service has recovered.

## Part 3: a release tag

```mermaid
flowchart TB
  accTitle: Delivery, part 3: a release tag
  accDescr: The image job selects the attested image from main, or builds a hotfix that main never built. In parallel the release gate checks the catalogues and consent wording. After both succeed the push job publishes the digest under the tag. The release draft and attestation can run then. Deployment waits for attestation and uses the same destination check as staging. Every job in the prod environment requires approval. The panel follows the API. Infrastructure and native builds run separately. A separate reviewed run from main can apply an API step, create mail alarms or retire the two production Dokploy DNS records.
  n29["The maintainer pushes a tag vX.Y.Z"]
  subgraph buildtag["build.yml on the tag"]
    n30["image: which image the release takes, main's attested image for this commit; no right to write"]
    n56["release gate: valid catalogues and final consent wording, the tag's one install on a runner, no credential"]
    n57["push: that image retagged vX.Y.Z by its digest, after both, packages: write"]
    n31["attest: the tag's attestation"]
    n32["deploy prod waits for attestation and calls deploy.yml as in part 2. Production jobs require review. The panel follows"]
    n33["release: release.yml drafts the release with the image's digest"]
  end
  n62["Manual run from main for the API, mail alarms or Dokploy DNS"]
  n34["After review infra-prod.yml applies the full tag plan or a single approved step"]
  n35["eas-build.yml: the production builds, environment prod, after the reviewer; EAS submits them, part 4"]
  n36["A full release tag through CI, deploy prod included: planned, #25"]:::notbuilt
  n29 -->|"the tag"| n30
  n29 -->|"the tag"| n56
  n30 -->|"the digest it verified"| n57
  n56 -->|"passed"| n57
  n57 -->|"the digest"| n31
  n57 -->|"the image by digest"| n32
  n31 -->|"attested"| n32
  n57 -->|"the image by digest"| n33
  n29 -->|"the tag"| n34
  n62 -->|"one targeted plan"| n34
  n29 -->|"the tag, with EAS_ENABLED"| n35
  n36 -.->|"planned, #25"| n32
  classDef notbuilt stroke-dasharray: 5 5
```

### Steps

29. The maintainer pushes a tag `vX.Y.Z`. The tag ruleset in `infra/README.md` lets only repository admins create, move or delete a `v*` tag, since a tag deploys production. Before it, the version was bumped in the pull request that carried the change (ADR-028).
30. `build.yml`, job `image`, which waits for nobody and holds no right to write. `.github/scripts/reuse-main-image.sh check` asks which image the release takes, and changes nothing: if `main` built this commit, its image, so that production runs the bytes staging ran. The commit's tag in the registry is not taken at its word, since a branch's own copy of `build.yml` can give itself the right to move it (Open): `gh attestation verify` must find the image under it attested by `build.yml` from `refs/heads/main` at this commit (`attested-digest.sh`, which the deploy button asks too, step 48), and the step's answer is the attested digest. Any other image there stops the job, with nothing retagged and nothing built in its place. So does no image at all, or a registry that does not answer, while `main` has a Build run for the commit: a tag cut before `main`'s `push` and `attest` jobs are done waits for them and is run again, and does not build an image of its own that staging never ran. The job does not wait for the release gate, so every `v*` tag asks, including rehearsal tags, and the gate's install is on another runner. Only a tag on a commit `main` never ran Build for, such as a hotfix, is built here from the tag's checkout and smoke-tested, as in step 6.
31. Job `attest`: the attestation again, under the tag's ref, of the digest step 57 answered with, so that a recovery can verify the release's image by its tag.
32. After `push` and `attest` both succeed, `deploy prod` passes the digest from step 57 and the short commit to `deploy.yml` with the permissions of step 17. Deployment selection runs before the environment gate (step 60). Each job in `prod` waits for the reviewer. With `off` or `standby`, Dokploy takes the image and the public API must pass step 21. The `live` path uses the restricted production session in step 61. The same update gate applies to the `production` channel, with production's own EAS environment and tokens (step 22). Production retired its Dokploy server in #741 and has had its own `SENTRY_AUTH_TOKEN` since 2026-12-24 (#201). After the API deployment, `admin prod` calls `admin-deploy.yml` for steps 18 and 19. The panel host has supplied `ADMIN_URL`, `ADMIN_BUCKET` and `ADMIN_DISTRIBUTION_ID` since 2026-11-05.
33. `release.yml` needs only the `push` job and can draft the release while attestation is pending. With `contents: write`, it records the image digest and generates release notes from the commits since the last tag. The maintainer reviews and publishes the draft. Publication makes the release immutable and locks its tag to the commit, even if the release is later deleted (`infra/README.md`, Hardening settings).
34. `infra-prod.yml` uses the same phase check as step 23 before applying. Production follows this path through the review gate, with a plan and apply of `envs/prod` as `kuutti-ci-apply` in the environment `prod`, after the reviewer. It has its own concurrency group and shares no cache with pull-request runs. The waiting-list Lambda's deployment requires a bootstrap grant to pass its specific execution role to Lambda. Pull-request plans can inspect the waiting-list tables' configuration. Their rows are restricted to the collector and authorized operators. All paths use the same `prod` reviewer and concurrency group.
62. A manual run from `main` checks the approved SHA against the current tip before requesting AWS credentials. The manual step selects a transition toward the reviewed production target or a reversal while the old host remains. It targets the API group, legacy instance, API policy, address association and three alarms. Only the exact actions for that single-host transition pass. The separate mail step checks the two mail permissions in the policy against the existing policy while recovery is off. The `mail-alarms` step requires unchanged `live` recovery with single capacity. It can only create the two missing mail feedback alarms with the production alert topic. The [plan check](../../.github/scripts/check-failover-plan.sh) refuses anything else.
35. `eas-build.yml` on the tag: its catalogue and consent checks first, in a job without an environment, so that it answers before the reviewer is asked; then the `production` profile for both platforms in the environment `prod`, with `prod`'s `EXPO_TOKEN`. EAS submits each build once it is built (steps 43, 58 and 59).
36. Production was first applied on 2026-10-24 by the rehearsal tag `v0.64.8-rehearsal.1` (ADR-049), and again by `v0.108.2-rehearsal.1` on 2026-11-05 and `v0.125.0-rehearsal.1` on 2026-11-17: each time step 34 ran, while the release gate stopped the retag, the attestation, the deploy, the release draft and the builds (steps 57, 31 to 33 and 35) under the previous review rule. Since #55, rehearsal tags can also reach the production deploy and store build jobs. The run of step 34 for `v0.126.0-rehearsal.1`, cut on 2026-11-17 for the API and the panel, was cancelled, since nothing under `infra` or `.github` differed from the tag before it. Until the deploy button (part 6, ADR-049 §7) the API was deployed to production by hand after an apply, pinned to a verified commit. The maintainer started `admin-deploy.yml` by hand from a rehearsal tag for production's panel, since the old gate stopped `deploy prod` before it (ADR-049 §2): from `v0.108.2-rehearsal.1` on 2026-11-05 and from `v0.126.0-rehearsal.1` on 2026-11-17. On 2026-12-25, `v0.147.0-rehearsal.1` [applied production](https://github.com/kuutti-ry/kumpa-app/actions/runs/51642179162) and the [deploy button](https://github.com/kuutti-ry/kumpa-app/actions/runs/51744157574) deployed the API and panel ([Deployment](deployment.md), part 5). A full release through steps 29 to 35 remains planned under #25.

Two boxes drawn since, numbered after the view's last:

56. `build.yml`, job `release gate`: `pnpm i18n:check --release`, the same catalogue and consent checks that run on a pull request (#55). A job of its own, with no scope beyond reading the repository, no secret and no login: it is the one place the tag's dependencies are installed on a runner before the image is pushed, and nothing they could leave behind is on the runner that logs in to the registry, nor in the file that runner opens (step 55). After the push, `deploy prod` installs them again for the update it publishes, in the environment `prod` and behind its reviewer (step 32). It runs for every push and checks only on a `v*` tag, so that the push job never waits for a skipped job; `eas-build.yml`'s gate does the same (step 35).
57. `build.yml`, job `push`, the job of step 55, after `image` and `release gate` both: a release the gate refuses leaves no `vX.Y.Z` image behind and hands no digest on, so steps 31 to 33 do not run. With the registry login, `reuse-main-image.sh retag` names the image `vX.Y.Z` by the digest step 30 verified, never by a tag, and nothing is rebuilt. A tag's own image, a hotfix's, is copied out of the image job's registry by the digest that was smoke-tested, as in step 55, under its release tag alone: the commit's tag is `main`'s name for its image, and nothing takes `latest`. The job's answer is the digest it retagged or pushed, and no later job reads a tag.

## Part 4: a store build, by hand or on a release tag

```mermaid
flowchart TB
  accTitle: Delivery, part 4: a store build, by hand or on a release tag
  accDescr: The maintainer starts eas-build.yml from main with the profile staging. EAS builds the staging app for both platforms in the environment staging with EXPO_TOKEN and, once each is built, submits the Android app bundle to Google Play's internal testing track with the service account key EAS holds, and the iOS build to App Store Connect with the App Store Connect API key EAS holds; no GitHub environment holds a Google or an Apple credential. The team installs the app from Play or from TestFlight's internal testing. A production build, which a v tag starts or the maintainer by hand, is made in the environment prod after the release check and the reviewer, and EAS submits it the same way: the bundle to Play's closed testing track as a draft release, which a person rolls out, and the iOS build to App Store Connect, where it waits for a person to submit a version to App Review. No production build has been made yet.
  n37["The maintainer starts eas-build.yml from main with the profile staging"]
  n38["eas build: the staging app for Android and iOS, environment staging, EXPO_TOKEN"]
  n39["EAS Submit: the bundle to Google Play, with the service account key EAS holds"]
  n40["Google Play's internal testing track: the team installs from Play"]
  n41["EAS Submit: the iOS build to App Store Connect, with the API key EAS holds"]
  n42["TestFlight's internal testing: the team installs with TestFlight"]
  n43["eas-build.yml with the profile production, on a v tag or by hand: the production app for Android and iOS, environment prod, after the release check and the reviewer"]
  n58["Google Play's closed testing track: a draft release, which a person rolls out"]
  n59["App Store Connect: the build waits for a person to submit a version to App Review"]
  n37 -->|"by hand, from main"| n38
  n38 -->|"--auto-submit, the Android bundle"| n39
  n39 -->|"track internal"| n40
  n38 -->|"--auto-submit, the iOS build"| n41
  n41 -->|"the internal group"| n42
  n43 -->|"--auto-submit, the Android bundle"| n39
  n39 -->|"track alpha"| n58
  n43 -->|"--auto-submit, the iOS build"| n41
  n41 -->|"the record's builds"| n59
```

### Steps

37. The maintainer starts `eas-build.yml` by hand from `main` with the profile `staging`, for both platforms or, with the platform input, for one.
38. `eas build` in the environment `staging` with `EXPO_TOKEN`: the staging app, with the preview build's channel and EAS environment, as an Android app bundle and an iOS build whose version code and build number EAS counts up (`autoIncrement`, with `appVersionSource: remote`). The release gate does not run: the builds reach the team only, never the public.
39. EAS Submit, on Expo's servers: `--auto-submit` hands the finished bundle to the submit profile of the build profile's name in `eas.json`, `staging` here, which uploads it to Google Play with the key of a Google service account that EAS holds (ADR-057). The key never reaches GitHub. EAS uses it for any holder of `EXPO_TOKEN`, and the service account may release the app on its testing tracks and upload to internal app sharing, never to production (ADR-057 §3). Without the key on EAS the job fails after the build is queued, and the bundle reaches nobody until it is submitted by hand. A failed submission shows on expo.dev, never in the job, which ended when the build was queued.
40. Google Play's internal testing track: the release rolls out to the testers' list, without Google's review while the app's setup is incomplete, and the list holds the team alone, since the app runs the unsigned updates of the `staging` channel (ADR-004 §3). Play signs what it delivers with the keys Google holds; testers install and update the app from Play. Since 2026-11-18 the app's setup is complete and a closed test carries the same bundle, which Google has reviewed once (`docs/vendors/google-play.md`, The closed test); whether an internal release now waits for Google or for a person is not yet seen.
41. EAS Submit, on Expo's servers: `--auto-submit` hands the finished iOS build to the submit profile of the build profile's name, whose `ios` entry names the app in App Store Connect (`ascAppId`), and EAS uploads it with an App Store Connect API key of the association's Apple team that EAS holds (ADR-063 §3). The key never reaches GitHub, and EAS uses it for any holder of `EXPO_TOKEN`. Unlike Play's service account it cannot be held to one app or to testing; the App Store stays out of its reach only because nothing reaches it without a version Apple has reviewed and approved (ADR-063 §3). A failed submission shows on expo.dev, never in the job.
42. TestFlight's internal testing: once Apple has processed the build, it reaches the internal group without Apple's review, and the group holds the team alone, users of the association's team in App Store Connect, for the same reason as Play's list (ADR-004 §3). Testers install and update the app with the TestFlight app; a build stops opening 90 days after its upload, so the staging profile is started again before then. Since 2026-11-18 one such build is also with App Review as version 0.127.0, held for manual release and never to be released (`docs/vendors/app-store.md`, The first review; `docs/runbooks/store-review.md`).
43. A production build: `eas-build.yml` on a `v*` tag (step 35), or started by hand with the profile `production` on a ref the environment `prod` admits, `main` or a `v*` tag since 2026-12-25. The catalogue and consent checks run first, then `prod`'s reviewer, and only then is EAS asked for the production app, with the channel `production` and production's EAS environment. `--auto-submit` hands each build to the submit profile `production` (ADR-057 §7, ADR-063 §6), with the keys of steps 39 and 41. It does not wait for update signing (ADR-004 §4, #906).

Two boxes drawn since, numbered after the view's last:

58. Google Play's closed testing track, `alpha` in the API: the bundle arrives as a draft release and reaches nobody until a person rolls it out in Play Console. Google then reviews it, and with managed publishing on it reaches the closed test's testers when a person publishes it (`docs/vendors/google-play.md`, The closed test). The service account cannot release to production: that is a person's promotion in Play Console, reviewed and published the same way. On 2026-12-25 [Play accepted code 5 as a draft](https://github.com/kuutti-ry/kumpa-app/issues/193#issuecomment-8073463140).
59. App Store Connect: the build joins the record's builds, and the internal group takes it as it takes every build (step 42), so the team's TestFlight copy is the production app until the next staging build. It reaches App Review only when a person puts it on a version and submits that version on the website (`docs/vendors/app-store.md`).

## Part 5: the demo reset, every night and by hand

```mermaid
flowchart TB
  accTitle: Delivery, part 5: the demo reset, every night and by hand
  accDescr: GitHub's schedule starts demo-reset.yml from main every night at 02:17 in Helsinki, and somebody with write access can start it from main at any time. The job assumes kuutti-ci-plan and sends the one Run Command document the role may send to the staging box, which runs the demo's picture fetch and then the reset inside the API's container. The reset's lines come back as the run's log and step summary, and the run is red when a persona was spared.
  n44["demo-reset.yml from main: GitHub's schedule at 02:17 in Helsinki, or somebody with write access"]
  n45["kuutti-ci-plan sends kuutti-staging-demo-reset to the staging address holder only"]
  n46["The api container on the staging box: demo-assets, then demo-reset --env staging"]
  n44 -->|"every night, or by hand"| n45
  n45 -->|"docker exec, as root on the box"| n46
  n46 -->|"the reset's lines and its exit code"| n44
```

### Steps

44. `demo-reset.yml` from `main`: every night at 02:17 in Helsinki by GitHub's schedule, whose time zone keeps the hour Helsinki's all year (#560, the maintainer's hour), and by hand at any time (the Actions tab, or `gh workflow run demo-reset.yml`) by anyone with write access to the repository. It returns staging's twenty-five demo personas to where they begin, so that the reviewers' and the testers' accounts hold their likes, fish and chats every morning and a round of testing starts clean, and it undoes what testers did on them since the last run (#613, ADR-018 §8). A scheduled run is `main`'s copy, and a dispatch from another branch stops at its first step: the plan role trusts pull requests and `main`, and `main`'s copy of the file is the reviewed one. GitHub mails a red scheduled run to whoever last changed the cron line. One run at a time, a dispatch and the night's run waiting for each other; no pull-request trigger.
45. The job assumes `kuutti-ci-plan` by OIDC. `describe-addresses` must return exactly one instance holding the Elastic IP tagged `Name=kuutti-staging`. This keeps the reset on the serving host during a trial or with a warm standby. The job sends `kuutti-staging-demo-reset` ([Deployment](deployment.md), step 60), the only document the role may send, with no parameters. It waits up to half an hour and writes the invocation's output to the log and step summary.
46. The document runs as root on the box. It selects the task of Dokploy's `api` application today and the `kuutti-api` container in the `live` phase (#741). Inside that container, `node dist/demo-assets.js` fills the pictures cache and `node dist/demo-reset.js --env staging` resets the personas and updates their consents to the current wording (ADR-014 §12). Both read staging parameters through the instance role (ADR-018 §§2–4). Exit 0 means everybody was reset. Exit 2 names the personas spared because they hold a staff role or appear in an audit record. Exit 3 means no API container was running.

## Part 6: a deploy by button

```mermaid
flowchart TB
  accTitle: Delivery, part 6: a deploy by button
  accDescr: A person chooses a commit and an environment. A job with no environment checks the starter, the green Build on main and the image attested there for this commit. The deploy workflow selects the destination before any environment job. Production jobs require review. The same rollout and public health checks as part 2 gate the EAS Update. The panel follows a full deployment. API-only runs end after the health check. The button makes no release and builds no app.
  n47["Start deploy-button.yml for staging or prod. API only is optional"]
  subgraph buttonyml["deploy-button.yml"]
    n48["check: who started it, the Build of main for the commit, the attested image; no environment, no secret"]
    n49["deploy calls deploy.yml with the digest. The destination check from part 2 runs first"]
    n52["admin: calls admin-deploy.yml"]
  end
  n50["The environment: prod waits for its reviewer before each job, staging for nobody"]
  n51["The API must pass public /health. Full deployments then run the update steps"]
  n53["admin-deploy.yml: the panel built against the environment's API, then written to its bucket; prod asks its reviewer for each of the two jobs"]
  n47 --> n48
  n48 -->|"the digest and the short commit"| n49
  n49 -->|"valid deployment phase"| n50
  n50 -->|"approved, or staging"| n51
  n51 -->|"full deployment only"| n52
  n52 --> n53
```

### Steps

47. A person with write access starts `deploy-button.yml` on a permitted ref and chooses `staging` or `prod`. The default is a full deployment. Set `api_only` to deploy just the API, for example to run a compatible image before a handover (#741). Both choices use the same starter, attestation, environment and health checks (ADR-049 §7).
48. Job `check`, with no environment and no secret, reading public facts with the run's own token (`actions: read`, `attestations: read`): `.github/scripts/deploy-check.sh`. For `prod`, whoever started this attempt, a re-run's re-runner, must be one of the people the workflow names, the maintainer and the maintainer's two backups, and the environment must still name a reviewer. The answer names the starter, and the jobs of steps 49 and 52 run only for that person, so somebody else's re-run of one job, which does not ask again, deploys nothing. For both environments, `main`'s `build.yml` run for the commit must have ended green (steps 17 to 22), and `gh attestation verify` finds the image under the commit's tag attested by `build.yml` from `refs/heads/main` at this commit (step 16; `attested-digest.sh`, the check a release makes too, step 30). The job answers with the image by its digest and the short commit, and its summary says who started it, what goes and who approves. A refusal ends the run before any environment is asked.
49. Job `deploy` calls `deploy.yml` with the environment, the checked digest and short commit, passing the same permissions and secrets as step 17. A moved tag cannot change the image. The call shares the deployment lock and destination check of step 60.
50. Each environment job in `prod` requires review. This includes `deploy`, both panel jobs and, in the `live` phase, the separate `failover` job. Who the reviewers are, whether a person may approve a run they started, and which refs `prod` admits are settings on GitHub (`infra/README.md`, After bootstrap: GitHub). `prod` admits `main` and `v*` tags; a run started on any other ref ends here, having deployed nothing. `staging` admits `main` and waits for nobody.
51. `deploy.yml` follows steps 20 to 22, 60 and 61. `off` and `standby` use Dokploy. In `live`, only a successful rollout and public health check permit the update job to run. The button skips the release gate and creates no tag, release draft or native build (ADR-049 §7). With `api_only`, the run stops after verifying the API, skipping the package install, EAS Update, source maps and panel.
52. Job `admin` calls `admin-deploy.yml` after a full deploy, with `id-token: write` for the job that writes the bucket.
53. `admin-deploy.yml`, as in steps 18 and 19: the panel built against the environment's API with no credential, then written to the environment's bucket as the environment's apply role.

## What each job may touch

| Workflow, job | When | GitHub environment | AWS role | Secrets | Switches and variables |
|---|---|---|---|---|---|
| `ci.yml`, all thirteen jobs; `dco.yml`; `secret-scan.yml` | every pull request and push to `main`; `contract` on a pull request only | none | none | none | none |
| `build.yml`, `image` | every push and pull request | none | none | none; on a `v*` tag, `GITHUB_TOKEN` with `contents: read` for the one step that asks which image the release takes | none |
| `build.yml`, `push rehearsal` | every pull request | none | none | none | none |
| `build.yml`, `release gate` | `main`, `v*` tags; it checks on a tag | none | none | none | none |
| `build.yml`, `push` | `main`, `v*` tags, after `image` and `release gate` | none | none | `GITHUB_TOKEN`, `packages: write` | none |
| `build.yml`, `attest` | `main`, `v*` tags, after `push` | none | none (its OIDC token goes to Sigstore) | `GITHUB_TOKEN`, `packages: write`, `attestations: write` | none |
| `build.yml`, `deploy staging` → `deploy.yml` | `main` after `push` and `attest` | caller has none | none | inherits for the called jobs | `STAGING_ENABLED` |
| `admin-deploy.yml`, `admin panel` | after each deploy of `build.yml` or of `deploy-button.yml`; by hand from `main` or a `v*` tag | `staging`, or `prod` behind its reviewer, variables only | none | none | `ADMIN_URL`, `ADMIN_BUCKET`, `ADMIN_DISTRIBUTION_ID`, `API_URL` |
| `admin-deploy.yml`, `admin staging`, `admin prod` | the same | `staging`, or `prod` behind its reviewer | `kuutti-ci-apply-staging`, or `kuutti-ci-apply` | none | the same, `AWS_APPLY_ROLE_ARN` |
| `build.yml`, `deploy prod` → `deploy.yml` | `v*` tags after `push` and `attest` | caller has none | none | inherits for the called jobs | none |
| `deploy-button.yml`, `check` | by hand, on `main` or a `v*` tag | none | none | `GITHUB_TOKEN`, `actions: read`, `attestations: read` | none |
| `deploy-button.yml`, `deploy` → `deploy.yml` | after `check`, same starter | caller has none | none | inherits for the called jobs | `api_only` |
| `deploy.yml`, `target` | every call | none | none | none, `contents: read` only | `phase`, `capacity` from the commit |
| `deploy.yml`, `failover` | `live` only, #741 | `staging`, or `prod` behind its reviewer | `kuutti-ci-apply-staging` or `kuutti-ci-apply`, session restricted as in step 61 | none, OIDC | `AWS_REGION`, `AWS_APPLY_ROLE_ARN`, `API_CAPACITY`, `API_URL` |
| `deploy.yml`, `deploy` | after `target` and the expected `failover` result (step 22) | `staging`, or `prod` behind its reviewer | none | `DOKPLOY_TOKEN` for `off` and `standby`, `EXPO_TOKEN` and `SENTRY_AUTH_TOKEN` for updates | `DOKPLOY_URL`, `DOKPLOY_APPLICATION_ID`, `API_URL`, `EAS_ENABLED` |
| `deploy.yml`, `export` | `prod`, once the root certificate is in the repository (step 28) | `prod`, behind its reviewer | none | `SENTRY_AUTH_TOKEN` | `EAS_ENABLED`, `UPDATES_URL`, `API_URL`, `REVIEW_API_URL`, `APP_SENTRY_DSN` |
| `deploy.yml`, `update` | the same, after `export` and a healthy API | `prod`, behind its reviewer | `kuutti-ci-apply` | `UPDATES_SIGNER` | `UPDATES_URL`, `UPDATES_BUCKET`, `AWS_REGION`, `AWS_APPLY_ROLE_ARN` |
| `updates-rollback.yml`, `rollback` | by hand, on `main` | `prod`, behind its reviewer | `kuutti-ci-apply` | `UPDATES_SIGNER` | the same, and the update's name |
| `build.yml`, `release` → `release.yml` | `v*` tags | none | none | `GITHUB_TOKEN`, `contents: write` | `EAS_BUILDS_ISSUE` |
| `demo-reset.yml`, `reset` | `main`: every night at 02:17 Helsinki, by hand | none | `kuutti-ci-plan`, as `main` | none | `AWS_PLAN_ROLE_ARN` |
| `infra.yml`, `fmt` | changes under `infra/`, `.github/scripts/` or to `infra.yml` | none | none | none | none |
| `infra.yml`, `plan` | the same, pull requests and `main` | none | `kuutti-ci-plan` | `GITHUB_TOKEN`, `pull-requests: write` | `ALERT_EMAIL`, `MAIL_TESTERS`, `AWS_PLAN_ROLE_ARN` |
| `infra.yml`, `apply staging` | `main` | `staging` | `kuutti-ci-apply-staging` | none | `STAGING_ENABLED`, `ALERT_EMAIL`, `MAIL_TESTERS` |
| `infra-prod.yml`, `apply prod` | `v*` tags for the full plan, or an API step, mail alarms or Dokploy DNS cleanup on `main` | `prod`, reviewer | `kuutti-ci-apply` | none | `ALERT_EMAIL` |
| `infra-oidc.yml`, `plan role reads no data` | changes under `infra/` | none | `kuutti-ci-plan` | none | `AWS_PLAN_ROLE_ARN` |
| `eas-build.yml`, `i18n release gate` | `main`, `v*` tags, by hand | none | none | none | none |
| `eas-build.yml`, `eas build` | the same | `staging`, or `prod` for a production build | none | `EXPO_TOKEN`; `GITHUB_TOKEN`, `issues: write` | `EAS_ENABLED`, `EAS_PLATFORMS`, `EAS_BUILDS_ISSUE` |
| `dependabot-merge.yml`, `merge` | `main`: on working days by schedule, by hand | none | none | a GitHub App's token for one repository at a time, given to this file on `main` by OIDC: `contents`, `pull-requests` and `workflows: write` | `DEPENDABOT_MERGE_CLIENT_ID` |
| `e2e.yml` | `main`; a pull request with the label `e2e` | none | none | none | none |
| `e2e-admin.yml` | `main`; a pull request that changes what the panel's flows exercise | none | none | none | none |

The workflows read `EXPO_TOKEN` and `DOKPLOY_TOKEN` from the environments `staging` and `prod` alone, never at repository level. `SENTRY_AUTH_TOKEN` is read from `staging` and `prod` only. `UPDATES_SIGNER`, the key that signs production's updates, is read from `prod` alone, by two jobs that install nothing: `check-workflow-permissions.py` refuses it anywhere else. No workflow holds a Google or an Apple credential: EAS submits the staging app to Google Play with the service account key it holds and to App Store Connect with the API key it holds (part 4, ADR-057, ADR-063). The region and switches are repository variables. `AWS_APPLY_ROLE_ARN` is a variable of each environment. No workflow fetches Saiga, holds its token or names its cache, since a runner's caches, artifacts and logs are public (ADR-052): `check-workflow-permissions.py` refuses one that does, in the `workflows` check, and `secret-scan.yml` reads every commit of a push or a pull request for a font file.

## Where it lives

- Workflows: [build.yml](../../.github/workflows/build.yml), [deploy.yml](../../.github/workflows/deploy.yml), [deploy-button.yml](../../.github/workflows/deploy-button.yml), [updates-rollback.yml](../../.github/workflows/updates-rollback.yml), [admin-deploy.yml](../../.github/workflows/admin-deploy.yml), [release.yml](../../.github/workflows/release.yml), [demo-reset.yml](../../.github/workflows/demo-reset.yml), [infra.yml](../../.github/workflows/infra.yml), [infra-prod.yml](../../.github/workflows/infra-prod.yml), [infra-oidc.yml](../../.github/workflows/infra-oidc.yml), [eas-build.yml](../../.github/workflows/eas-build.yml), [ci.yml](../../.github/workflows/ci.yml), [dco.yml](../../.github/workflows/dco.yml), [dependabot-merge.yml](../../.github/workflows/dependabot-merge.yml), [secret-scan.yml](../../.github/workflows/secret-scan.yml), [e2e.yml](../../.github/workflows/e2e.yml), [e2e-admin.yml](../../.github/workflows/e2e-admin.yml)
- Scripts: [.github/scripts](../../.github/scripts) (`aws-oidc.sh`, the OIDC exchange with no third-party action; `dokploy-deploy.sh`; `wait-healthy.sh`; `deploy-check.sh`, what the deploy button asks first; `reuse-main-image.sh`, which image a release takes, asked apart from the release gate, and its retag after it; `attested-digest.sh`, which image is `main`'s for a commit, asked by both; `local-registry.sh`, the registry on the runner that holds the image between its build and its push; `push-image.sh`, the push by digest and the names it gives; `updates-upload.sh` and `updates-fetch.sh`, a signed update into the updates bucket and back; `check-workflow-permissions.py`)
- The deployment phases for [staging](../../infra/envs/staging/api-failover.json) and [production](../../infra/envs/prod/api-failover.json), the [OIDC session](../../.github/scripts/failover-aws-oidc.sh), the [rollout and rollback](../../.github/scripts/deploy-failover.sh), and the [supervisor reporting readiness](../../infra/modules/failover/templates/user_data.sh.tpl) implement the delivery path in [ADR-079](../adr/079-the-box-replaces-itself.md) (#741).
- The roles and their trust: [infra/bootstrap/main.tf](../../infra/bootstrap/main.tf); the environments, the rulesets and the variables: [infra/README.md](../../infra/README.md) (After bootstrap: GitHub; Environments, CI; Admin panel)
- Production's signed updates: [packages/signed-updates](../../packages/signed-updates), [infra/modules/updates](../../infra/modules/updates), [updates-keys.sh](../../infra/scripts/updates-keys.sh)
- The app's channels and profiles: [apps/mobile/eas.json](../../apps/mobile/eas.json), [apps/mobile/app.json](../../apps/mobile/app.json)
- ADRs: [ADR-001](../adr/001-infrastructure-as-code.md) (plans on pull requests, applies behind environments), [ADR-004](../adr/004-eas-update-integrity.md) (updates not signed; who can publish), [ADR-018](../adr/018-staging-is-the-demo.md) §8 (the demo reset, every night and by hand), [ADR-020](../adr/020-end-to-end-flows-with-maestro.md) §6 and §7 (the flows in CI), [ADR-025](../adr/025-admin-host.md) §4 and §5 (the panel's deploy), [ADR-028](../adr/028-versioning-and-the-bump.md) (the version), [ADR-049](../adr/049-production-before-the-first-release.md) (production applied from rehearsal tags, and deployed between tags by the button, §7), [ADR-057](../adr/057-google-play-internal-testing.md) (the staging app on Google Play's internal testing track), [ADR-063](../adr/063-testflight-internal-testing.md) (the staging app on TestFlight's internal testing), [ADR-070](../adr/070-no-pull-request-previews.md) (no pull-request previews), [ADR-084](../adr/084-mail-suppression-and-inactivity.md) (mail suppression and the opt-in reminder), [ADR-088](../adr/088-production-updates-are-signed-and-ours.md) (production's updates, signed and served by us)
- Not drawn, since they deliver nothing: `audit.yml`, `dead-code.yml`, `dependency-review.yml`, `scorecard.yml`, and `export.yml`, the weekly copy of what exists only on GitHub, under its own role `kuutti-ci-export`.
- Issues: #25 (production), #192 (who may deploy production), #77 (the box's memory, which a deploy and three previews at once exhausted before ADR-070), #705 (the previews removed)

## Open

- The switches `STAGING_ENABLED`, `EAS_ENABLED`, `EAS_PLATFORMS` and the environments' variables are set on GitHub, not in the repository; the view draws what runs when they are on.
- Production (#25) still awaits a full release through steps 29 to 35. The deploy button ran for [production from a rehearsal tag](https://github.com/kuutti-ry/kumpa-app/actions/runs/51744157574) on 2026-12-25, after the staging run of 2026-12-24. `prod` admits `main` for reviewed deployments since 2026-12-25 (ADR-049 §7). The release retag in step 57 and the separate push for a hotfix built off `main` have yet to run against GHCR.
- Dependabot's merges (step 5, ADR-087) wait for their App, which the maintainer makes (`infra/README.md`, Dependabot's merges); until `DEPENDABOT_MERGE_CLIENT_ID` is set the job is skipped and a person merges.
- Update signing (ADR-088, step 28) is built and not switched on (#906). Until production's builds carry the root certificate, an `EXPO_TOKEN` from either environment can publish to the `production` channel, so a merge to `main` is the trust of the update path. Through EAS the same token uses the Play key and the upload key on the app's testing tracks (ADR-057 §3), and the App Store Connect key on the association's Apple team (ADR-063 §3).
- Who can write the registry. As `main` has `build.yml`, no job a pull request starts holds `packages: write`, and the two jobs that hold it, `push` and `attest`, install nothing and build nothing (#25; steps 6 and 54 to 57; `check-workflow-permissions.py` and `reuse-main-image.test.sh` hold both). That takes the right away from code nobody meant to give it to: a pull request's dependencies and its build, the image the smoke test starts, and a release tag's install. It does not take it from a person with write access: a branch's own copy of a workflow sets its own scopes, for a pull request's run and for a push's, so such a copy can still put any image under any tag of the API image. The attestation's source ref tells such an image apart (`infra/README.md`, Build provenance), and every workflow that takes an image reads it or needs no tag: the deploy button and a release take only the digest attested from `main` at their commit (steps 48 and 30), and `build.yml`'s deploys, its attestation and the release draft are handed the digest their own run pushed or verified (steps 17, 31 to 33). What such an image can still do is stand in the way: under a commit's tag it stops that commit's release and its button, and who put it there is the first question, before anything is retagged by hand. Closing that would take a registry that accepts a write only with a credential that an environment admitting `main` and `v*` tags alone holds, which is a setting on GitHub and the maintainer's. One reader of a tag is left, by hand: `infra/scripts/dokploy-setup.sh`, which points a new Dokploy at `:main` before the first pinned deploy (ADR-049 §2). A recovery's deploy by hand asks `attested-digest.sh` and gives Dokploy the digest it prints (`docs/security-checklist.md`, each deploy by hand).
- The one required review holds against the `contributors` team by a setting that is not in the repository: "Allow GitHub Actions to create and approve pull requests", off for the organisation `kuutti-ry` since 2026-11-07 (the maintainer's decision on #609, the audit's record 5; read back through the API in all three repositories, at repository level, since the organisation's own reads need an owner's token). While it was on, two routes gave anyone with write an approval of their own pull request: a workflow on a branch of their own, since a workflow file sets its token's scopes, a push runs the branch's own workflows and a dispatch runs the chosen branch's copy of a file `main` also has; and the jobs a pull request starts (`infra.yml` `plan`, and until ADR-070 `preview.yml`'s lanes), which hold `pull-requests: write` because GitHub lets a token comment on a pull request only with that scope (`issues: write` with `pull-requests: read` answered 403 on 2026-11-06, #631) and run the pull request's own scripts. `auto-approve.yml`, which needed the setting to approve the maintainer's own pull requests, went with it: the maintainer merges those with the admin bypass, as four of the five merges before the decision already had. Turning the setting on again, or adding a workflow that would need it, reopens the decision. Two routes stay, named here so nobody reads the rule as more than it is: the setting governs `GITHUB_TOKEN` alone, and of the apps installed on the organisation three hold pull-request write (Expo, Claude, Amplify), driven by no workflow of this repository, and whether a branch workflow could make one of them approve was not verified (the App of Dependabot's merges will be a fourth, driven by `dependabot-merge.yml` on `main` alone, and it approves nothing, ADR-087); and the rule's `require_last_push_approval` is off, so a member with write can push a commit to another member's open pull request, which dismisses the approvals it had, and approve the result, an approval of their own commits if not of their own pull request. Turning that parameter on is the maintainer's call, in the ruleset's snippet in `infra/README.md`.
- Staging uses Dokploy. Production uses the protected `live` path under #741. The shared concurrency group covers `deploy.yml` from every caller. Infrastructure applies and panel uploads run separately. SSM has no atomic compare-and-set, so a manual parameter write during a rollout can still race the version check.
