# Rotating keys and secrets

How each key, password and token the service uses is replaced, who may do it, how to check it worked, and what breaks while it happens (#199). One key is never replaced: the hetu HMAC key (section 6). Companion to `custody.md`, which says where each one lives and who holds it; no secret value is written here.

Every step here is the maintainer's, or an organisation owner's where it says so. An agent working in this repository runs none of them on its own: signing in is the maintainer's (CLAUDE.md, Commands; `infra/README.md`, Tools), and a step goes to the agent only on the maintainer's word for that step, as on 2026-12-26 (Carried out, below).

There is no rotation calendar. Rotate when a value may have been seen by someone who should not have it, when a person who could read it leaves (below), and at the yearly custody review if the maintainer wants a rehearsal. `<env>` is `staging` or `prod`; production exists since 2026-10-24 (ADR-049), without bank identification and photos, so its Telia, HMAC and CloudFront lines are for later.

## Before any rotation

- Sign in: `pnpm aws:login`, then `export AWS_PROFILE=kuutti-admin` in that shell: the default profile neither reads nor writes a secret (`infra/README.md`, Tools). For `gh`, an owner's login (environment secrets need admin rights on the repository).
- No merges to `main` while you rotate on staging. Every merge deploys staging (`build.yml` → `deploy.yml`) and so restarts the API with whatever SSM holds at that moment. Production deploys from a `v*` tag that passes the release gate, or by the deploy button (`deploy-button.yml`, ADR-049 §7), which a named person starts.
- The API reads its parameters once, at boot (`loadConfig` in `apps/api/src/lib/config.ts`). A changed parameter does nothing until the API restarts.
- **Restart on staging.** Redeploy the `api` application in [Dokploy](https://dokploy.staging.kumpa.fi) with the admin login. A rerun of the latest `main` build also publishes an update.
- **Restart in production.** Since the [handover](../../infra/README.md#automatic-api-replacement-741), the server runs the `kuutti-api` container directly. Use a protected API-only deployment of a different approved digest, or restart that container on the active server in a maintenance window. Reapproving the same digest and mode leaves the running process alone. Verify the fresh boot before revoking the old credential.
- **Check after a restart:**

  ```sh
  curl -fsS https://api.staging.kumpa.fi/health | jq '{status, db, migrations, commit}'   # prod: https://api.kumpa.fi
  aws logs tail /kuutti/<env>/api --since 10m | grep -E 'bank identification|"media"|error reporting'
  ```

  `status` must be `ok` and `db` must be `ok`. The boot lines name the Telia key ids (`keys`) and the CloudFront key id (`keyPairId`); they are public values.
- Never print a secret in a Session Manager session: everything typed and shown there is streamed to `/kuutti/ssm-sessions` (`infra/README.md`, Checks).
- Update the password-manager entry named in `custody.md` in the same sitting.

## The list

| secret | where it lives | read by | who rotates | section |
|---|---|---|---|---|
| `/kuutti/<env>/db-app-password` | SSM SecureString | the API at boot; migrations | maintainer (AWS admin) | 1 |
| RDS master password (`kuutti_admin`) | Secrets Manager, held by AWS | `db-app-role.sh`, `db-audit-owner.sh` when run | AWS | 3 |
| `/kuutti/<env>/telia-signing-key`, `/kuutti/<env>/telia-encryption-key` | SSM SecureString; production also the offline medium | the API at boot | maintainer, as Telia's technical contact | 4 |
| Telia's own signing keys | Telia's JWKS | the API, from discovery | Telia | 5 |
| `/kuutti/<env>/hetu-hmac-key` | SSM SecureString; production also the offline medium, and on paper in the sealed envelope | the API at boot | **nobody: never rotated** | 6 |
| `/kuutti/<env>/cloudfront-signing-key` | SSM SecureString, no offline copy (`custody.md`); the public half in `infra/envs/<env>/` | the API at boot | maintainer | 7 |
| `/kuutti/<env>/origin-secret`, and the key `origin-secret` of the store `kuutti-<env>-origin-proof` | SSM SecureString; a CloudFront key value store; the offline medium | the API at boot; the distribution's CloudFront Function on every request | maintainer | 17 |
| `/kuutti/<env>/review-password` | SSM SecureString; the stores' own forms (App Store Connect's review notes, Play Console's Sign in details) | the API at boot | maintainer | 18 |
| `/kuutti/<env>/expo-access-token` | SSM SecureString, the same value in both environments; no other copy | the API at boot | an Expo owner or Admin, with the maintainer (AWS admin) | 19 |
| session and admin-session tokens, sign-in codes | hashes in the database | the API | nothing to rotate | 8 |
| `DOKPLOY_TOKEN`, the Dokploy admin login | GitHub environments; Dokploy | `deploy.yml` | the Dokploy admin and a repository admin | 9 |
| `EXPO_TOKEN`, one token of the robot `ci` per environment | GitHub environments `staging`, `prod` | `deploy.yml`, `eas-build.yml` | an Expo owner or Admin and a repository admin | 10 |
| `SENTRY_AUTH_TOKEN`, one token per environment; the DSNs, one key per environment in each project | GitHub environments `staging`, `prod`; EAS environments `preview`, `production`; SSM `sentry-dsn` (String) | `deploy.yml`, EAS builds; the API and the app | the Sentry owner and a repository admin | 11 |
| GitHub variables, AWS access from CI | repository and environment variables; OIDC roles | the workflows | an owner | 12 |
| `FONTS_TOKEN`, read-only on `kuutti-ry/kumpa-app-fonts` alone | EAS environments `preview`, `production`, visibility secret. Never GitHub. The website's Amplify app holds a token of its own, rotated in `kumpa-app-site` (its decision 18) | EAS builds, `eas-build-pre-install` (`scripts/fonts.ts`, ADR-052) | the maintainer | 13 |
| the Google Play service account's JSON key; Play's upload key, EAS's keystore of `fi.kumpa` | EAS's credentials of `fi.kumpa`, no other copy. Never GitHub | EAS Submit and EAS builds, for any holder of `EXPO_TOKEN`; the `staging` and `production` profiles' `--auto-submit` (ADR-057) | the maintainer (Google Cloud, expo.dev, Play Console) | 14 |
| the App Store Connect API key of the association's Apple team; its APNs key | EAS's credentials of the team and of `fi.kumpa`, no other copy. Never GitHub | EAS Submit, for any holder of `EXPO_TOKEN`, through the `staging` and `production` profiles' `--auto-submit` (ADR-063); Expo's push service (ADR-055) | the maintainer, as the team's Account Holder (App Store Connect, the developer site, expo.dev) | 15 |
| the FCM key: the JSON key of the service account `expo-push` of the Firebase project `kumpa-app` | EAS's credentials of `fi.kumpa`, no other copy. Never GitHub | Expo's push service, for Android phones (ADR-055) | the maintainer (Google Cloud, expo.dev) | 20 |
| the keys of production's app updates: the root and the signer (ADR-088) | the root: the offline medium and its second copy, nowhere else. The signer: the secret `UPDATES_SIGNER` of the GitHub environment `prod`, and the medium | the root: `updates-keys.sh`. The signer: `deploy.yml`'s update job and `updates-rollback.yml` | the maintainer | 21 |

## 1. Database application password

`kuutti_app` is the API's own role; `infra/scripts/db-app-role.sh` created it and its parameter. The method is the one `infra/README.md` names under Secrets: `ALTER ROLE` through the tunnel, `put-parameter --overwrite`, restart.

**Who:** the maintainer, with the AWS session. It reads the master password the same way `db-app-role.sh` does.

**Steps.** Terminal one, the tunnel (the same port forward the script opens):

```sh
cd infra/envs/<env> && tofu init -lockfile=readonly
aws ssm start-session --target "$(tofu output -raw instance_id)" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "host=$(tofu output -raw db_host),portNumber=5432,localPortNumber=15432"
```

Terminal two, from the repository root. Note the time when you start; the timed run below wants it.

```sh
cd infra/envs/<env>
host=$(tofu output -raw db_host)
secret=$(tofu output -raw db_master_secret_arn)
cd -
new=$(openssl rand -hex 24)
master=$(aws secretsmanager get-secret-value --secret-id "$secret" --query SecretString --output text | jq -r .password)
conn="host=$host hostaddr=127.0.0.1 port=15432 dbname=kuutti user=kuutti_admin sslmode=verify-full sslrootcert=$PWD/apps/api/certs/rds-eu-central-1-bundle.pem"
# The SQL goes through stdin, as in db-app-role.sh, so the password is in neither psql's
# argument list nor its history. put-parameter does carry it as an argument, as the script's does.
# The && writes the parameter only if psql succeeded: a refused tunnel, a wrong path or a
# bad master password stops here and leaves the parameter as it was.
PGPASSWORD="$master" psql -v ON_ERROR_STOP=1 -q "$conn" <<SQL &&
ALTER ROLE kuutti_app PASSWORD '$new';
SQL
aws ssm put-parameter --name /kuutti/<env>/db-app-password --type SecureString --overwrite --value "$new" >/dev/null &&
echo "role and parameter changed"
unset new master
```

Restart only after `role and parameter changed` is printed, then at once, and close the tunnel. Without that line, do not restart: read the cases below.

**Check.** `/health` answers `"db":"ok"` after the restart. From the box, the check of `infra/README.md` (After the first apply, step 4) connects as `kuutti_app` with the parameter's value and prints `1`.

**What breaks meanwhile.** From the `ALTER ROLE` until the new process is up, the running API keeps the connections it has open but cannot open new ones. The pool sets no idle timeout (`packages/db/src/pool.ts`), so pg's default closes idle connections within seconds, and requests then fail with 5xx. `/health` turns `degraded`; after two minutes `kuutti-<env>-api-unreachable` fires and five 5xx in five minutes fire `kuutti-<env>-api-5xx` (`alerts.md`). Both clear after the restart. A process that boots between the two commands (a merge's deploy) fails its migrations and its `/health`. Anyone holding a tunnel `DATABASE_URL` with the old password (the moderator commands of `infra/README.md`, Photo moderation) reads the parameter again.

**If the `ALTER ROLE` succeeded and the `put-parameter` failed** (psql printed nothing, then an AWS error): the new value is lost with the `unset`. Run the block again from `new=` with a fresh value; nothing restarts in between.

**If psql failed:** the role and the parameter still hold the old password, and nothing is broken. Fix the cause (the tunnel, the path, the session) and run the block again.

**If the parameter changed but the role did not** (the lines were run one by one, say): put the previous version back before any restart, or the next boot fails its migrations. AWS CLI commands the repository does not use elsewhere; check `--help` first:

```sh
aws ssm get-parameter-history --name /kuutti/<env>/db-app-password --query 'Parameters[].[Version,LastModifiedDate]' --output text
old=$(aws ssm get-parameter --name "/kuutti/<env>/db-app-password:<previous version>" --with-decryption --query Parameter.Value --output text)
aws ssm put-parameter --name /kuutti/<env>/db-app-password --type SecureString --overwrite --value "$old" >/dev/null
unset old
```

The `--query` of the first line prints the version numbers and dates only, never a value.

## 2. Database preview password: gone

The previews went on 2026-11-16 (ADR-070), and with them `/kuutti/staging/db-preview-password` and the role `kuutti_preview`, deleted and dropped on 2026-11-18 (ADR-070, Open, 3). The number stays, so that the other sections keep theirs.

## 3. Database master password

`manage_master_user_password = true` (`infra/modules/data/main.tf`): AWS generates and holds it in Secrets Manager, and it never enters state. Nothing in the API uses it. `db-app-role.sh` and `db-audit-owner.sh` read it fresh each time they run, so a new value breaks nothing.

AWS rotates this secret on its own schedule. Neither the schedule nor an on-demand rotation is described in the repository: the maintainer checks it with `aws secretsmanager describe-secret --secret-id "$(tofu output -raw db_master_secret_arn)"` and, to rotate now, `aws secretsmanager rotate-secret` with the same id (AWS CLI commands the repository does not use elsewhere; check `--help` first).

## 4. Telia signing and encryption keys

Two RSA pairs per environment, `sig` and `enc` (`docs/vendors/telia.md`). The API signs request objects and client assertions with the first and decrypts the ID token with the second. It holds exactly one of each (`createTunnistusClient` of `@kuutti-ry/tunnistus-oidc`).

**Who:** the maintainer, who is Telia's technical contact (Appendix 4 of the agreement). Only the technical contact may exchange keys with Telia. For production keys Telia also asks the contact to sign the offered keys through its e-signature service with strong identification.

**Steps.**

1. Mount the offline medium. Generate the new pair into a **new directory** on it: `telia-keys.sh` refuses to overwrite a key, and its file names are fixed, so the old pair must stay where it is. For staging, here and in section 7, use a new folder made by `mktemp -d` in place of the medium and delete it once the check below has passed: staging's keys have no copy outside SSM (`custody.md`, Rules).

   ```sh
   mkdir /Volumes/<offline-medium>/telia-<yyyy-mm>
   KUUTTI_TELIA_CONTACT=<the association's mailbox> infra/scripts/telia-keys.sh <env> /Volumes/<offline-medium>/telia-<yyyy-mm>
   ```

   Do not use `--put`: it runs `put-parameter` without `--overwrite`, which fails on a parameter that exists. The script prints the two new kids.
2. Send `kuutti-<env>-telia-jwks.json` (public keys only) to Telia from the project mailbox, as the first registration was sent (`docs/vendors/telia.md`, Registering a client). Agree with Telia on the moment it starts using the new keys. Whether Telia can hold the old and the new `enc` key at once, and which one it encrypts to while it does, is not in the repository: ask before the first production rotation.
3. At the agreed moment, put both private halves by file reference and restart:

   ```sh
   d=/Volumes/<offline-medium>/telia-<yyyy-mm>
   aws ssm put-parameter --name /kuutti/<env>/telia-signing-key --type SecureString --overwrite --value "file://$d/kuutti-<env>-telia-sig.pem"
   aws ssm put-parameter --name /kuutti/<env>/telia-encryption-key --type SecureString --overwrite --value "file://$d/kuutti-<env>-telia-enc.pem"
   ```

4. Ask Telia to remove the old keys. Then destroy the old private files on the medium. Write the new kids into `docs/vendors/telia.md` (Registered kids) in a pull request.

**Check.** The boot line `bank identification` lists `keys` with the two new kids, the same the script printed. Then one bank login end to end: on staging a Telia test person (`docs/vendors/telia.md`); on production a member of the team.

**What breaks meanwhile.** Logins only. If Telia encrypts to the new `enc` key while the API still holds the old one, or the other way round, every login fails at the token exchange (`no applicable decryption key selected`, `docs/vendors/telia.md`). If Telia no longer accepts the old `sig` key, the request object is refused. People already signed in are not affected: sessions do not touch Telia. A malformed key fails the boot on staging and production (`apps/api/src/boot.ts`): the API stays down. Put the old file back with `--overwrite` and restart.

## 5. Telia's own keys

Nothing to do. The API reads Telia's endpoints and keys from discovery and pins nothing; a token signed with a key it does not hold makes it fetch the JWKS again (`docs/vendors/telia.md`, The endpoints; security checklist, Telia broker keys). Telia announces its keys in advance in the metadata (Key Rotation note, guide 2.7.1).

## 6. The hetu HMAC key: never rotated

CLAUDE.md rule 2 and TD-1: the key is never rotated and never leaves SSM, except the one offline backup taken at creation (`infra/README.md`, Secrets).

**Why.** The hetu is never stored (rule 1). `HMAC-SHA256(hetu)` with this key is the identity's only key in the database: `identity.hetu_hmac`, and through it the staff roles (`moderator_roles`), the open bans and suspensions, the deletion count and the thirty-day cooldown (TD-7, ADR-007, ADR-024). A new key would give every person a different hash at their next login. Without the hetu there is no way to move the old hashes over. Every member would come back as a stranger: banned people clean, staff without their role, the cooldown gone. The key's loss is the same event, which is why the offline copy is the whole plan (`custody.md`).

**If it leaks.** Do not rotate. Treat it as an incident (`incident.md`, #191) and work out what leaked with it.

1. **What the key is worth.** Alone, nothing: it signs nobody in, and a login needs the bank. With the `hetu_hmac` column it is every member's identity code: the hetu has few possible values (a date of birth, a three-digit individual number and a check character), so whoever has both can try them all. The key is the lock that keeps the column from being a list of identity codes.
2. **Where it could have come from.** SSM (`/kuutti/<env>/hetu-hmac-key`, readable by that environment's instance role and by AWS admins), for production the offline medium and the sealed envelope, and for staging, until 2026-12-27, a copy on the laptop. Until 2026-11-16 a pull request's preview ran its code with the staging instance role, which can read every `/kuutti/staging/*` parameter (ADR-070).
3. **Close that path.** A box that may be compromised is rebuilt (`infra/README.md`, Backups and rebuilding the box). Every other secret its role could read is rotated by the sections above.
4. **Find out whether the database, a snapshot or a backup left too.** If it did not, the members' identity codes are still safe, and the database is now the only lock: keep it that way. If it did, the identity codes of every member are exposed. That is a personal data breach the association must handle; the notification duties are for the association's counsel (draft, not legal advice).
5. A new key scheme would change rule 2 and TD-1. That is the maintainer's decision and an ADR, not a step of this page.

**Staging** hashes Telia's test persons and the synthetic population only (`custody.md`: disposable). Replacing its key is still not a rotation: every staging identity would read as new at its next login. Whether to do that after a leak, and what then happens to the personas, is the maintainer's call and is not described here.

## 7. CloudFront signing key

The private half signs every photo URL. A profile photo's lives fifteen minutes (ADR-005 §3); a photo sent in a conversation's lives until the next five-minute mark and fifteen minutes more, so up to twenty minutes (ADR-031 §10). The key group trusts every public half committed as `infra/envs/<env>/cloudfront-signing-key.pub.pem` (the current one) or `cloudfront-signing-key.*.pub.pem` (more), each named by a hash of its PEM (`infra/modules/media/main.tf`). The apply writes the current key's id to `/kuutti/<env>/cloudfront-key-pair-id`. The API reads that id and the private half at boot and does not check that they match.

**Who:** the maintainer for the key and SSM. The pull requests go through review as usual. On staging each merge applies; on production each step needs a `v*` tag and the `prod` approval (`infra-prod.yml`).

**Steps.**

1. A new pair, offline, as at the cutover (`infra/README.md`, Media):

   ```sh
   openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out /Volumes/<offline-medium>/kuutti-<env>-cloudfront-signing-<yyyy-mm>.pem
   openssl pkey -in /Volumes/<offline-medium>/kuutti-<env>-cloudfront-signing-<yyyy-mm>.pem -pubout -out infra/envs/<env>/cloudfront-signing-key.next.pub.pem
   ```

2. **Pull request one:** commit `cloudfront-signing-key.next.pub.pem`. The plan adds one public key; the group then trusts both. Nothing else changes.
3. **Pull request two, the switch:** rename the current file to `cloudfront-signing-key.previous.pub.pem` and `…next.pub.pem` to `cloudfront-signing-key.pub.pem`. The apply writes the new `cloudfront-key-pair-id`. As soon as that apply job ends:

   ```sh
   aws ssm put-parameter --name /kuutti/<env>/cloudfront-signing-key --type SecureString --overwrite \
     --value "file:///Volumes/<offline-medium>/kuutti-<env>-cloudfront-signing-<yyyy-mm>.pem"
   ```

   then restart.
4. **Pull request three**, at least twenty minutes later (the longest a URL lives, a sent photo's, ADR-031 §10): delete `cloudfront-signing-key.previous.pub.pem`. The apply removes the old public key. Destroy the old private file on the medium; staging also replaces its laptop copy.

**Check.** `aws ssm get-parameter --name /kuutti/<env>/cloudfront-key-pair-id --query Parameter.Value --output text` equals `keyPairId` in the API's `media` boot line. A photo opens in the app, and its URL carries `Key-Pair-Id=` with that id.

**What breaks meanwhile.** Photos only. Between the switch's apply and the restart that follows the `put-parameter`, a process that boots (for example the deploy of the same merge) holds the new id with the old private half, or the other way round. Every URL it signs answers 403 until the restart. Keep that gap short. A URL signed before the switch keeps working for the rest of its life, up to twenty minutes, because the old public key is still trusted until step 4.

**If the private half leaked:** anyone can sign URLs for objects under `/media/` and pass by the exposure budget (ADR-008). Run the steps at once and do not wait longer than the twenty minutes before step 4.

## 8. Session tokens and sign-in codes: nothing to rotate

There is no session secret on the server. Access tokens, admin tokens and one-time sign-in codes are random 256-bit values, and a refresh token is two of them, its session's own secret and the part each refresh replaces (ADR-059); the database keeps only their SHA-256 hashes (`apps/api/src/identity/sessions.ts`, `admin-session.ts`, `codes.ts`). A refresh rotates both tokens with reuse detection. Admin sessions last eight hours.

To end every session at once (after a database leak, say), as `kuutti_app` through the tunnel of section 1:

```sql
UPDATE session SET revoked_at = now(), revoked_reason = 'logout_all' WHERE revoked_at IS NULL;
UPDATE admin_session SET revoked_at = now() WHERE revoked_at IS NULL;
```

`logout_all` is the reason the app's own "log out everywhere" writes. Every device fails its next request and goes back to the bank login; staff sign in again on the panel. This is not a command anywhere else in the repository: run it only as part of an incident.

## 9. Dokploy key and the admin login

Only staging uses `DOKPLOY_TOKEN` for deployments. Production's Dokploy server retired with #741. Its former GitHub settings no longer authorize a live deployment (ADR-079).

**Steps.** In [staging Dokploy](https://dokploy.staging.kumpa.fi), sign in as the admin and generate a new API key under Settings, Profile. As a repository admin, use the prompt to enter the value.

```sh
gh secret set DOKPLOY_TOKEN --env staging            # the admin's key
```

Then delete the old key on the same Dokploy page.

The key in use was made on 2026-12-26 (#192), is named `github-staging-deploy-2026-12-26` there and expires on 2027-12-26, a year on like the key before it: replace it before that day, or every deploy to staging fails at the step below.

The previews' member `ci-preview` had a key of its own, limited to the `previews` project. Its copy in GitHub went with the environment `preview-cleanup`, and the member was removed from staging's Dokploy on 2026-11-18, its key with it (ADR-070, Open, 4): the owner is the only member, and no second key is left to delete after a leak.

**Check.** The next deploy's step "Point the Dokploy application at the image and deploy" passes; the deploy button on the commit already running shows it without waiting for a merge.

**What breaks meanwhile:** if the old key is deleted before the new one is set, deploys fail at that step.

The Dokploy admin password and its two-factor authentication are changed in the same Settings, Profile page. Store them in `Kuutti / Dokploy <env>` (`custody.md`).

## 10. Expo robot token

`EXPO_TOKEN` is the authority to publish updates to every channel, `production` included, because Expo's updates are not code-signed (ADR-004). Production builds that carry the root of section 21 do not listen to Expo's channels, so there it publishes to nobody (ADR-088). It exists in the environments `staging` and `prod`, never at repository level (security checklist). Revoking the old token at Expo ends those copies too. The environments `preview` and `preview-cleanup` are deleted, which revoked nothing. The token made with `preview-cleanup` was revoked at Expo on 2026-11-18. Since 2026-12-26 (#192) each environment holds a token of its own, `github staging 2026-12-26` and `github prod 2026-12-26` by their notes on expo.dev, so one is replaced or revoked without the other. Both are the robot's, with its whole authority: either publishes to every channel. The one token both environments held until then was revoked that day. What `preview` held could no longer be read: if it was that token, every branch could read it until 2026-11-16, and its revocation ended such a copy (ADR-070, Open, 5).

**Steps.** On expo.dev, as the organisation's owner or Admin, create a new access token for the robot user `ci` (Developer role; `apps/mobile/README.md`, Setting up EAS), one for each environment you replace, its note naming the environment and the day. Then, each prompt with its own token:

```sh
gh secret set EXPO_TOKEN --env staging
gh secret set EXPO_TOKEN --env prod
```

Then revoke the old tokens on expo.dev. The page's "last used" lags by a day or so and does not show whether an old token is still in use: a deploy that passes after the secret's new date does.

**Check.** `gh secret list --env <env>` shows the new date. The next merge's deploy publishes its update to `staging`; production's token is proven by a deploy there that is not API-only, or by a `production` build.

**What breaks meanwhile:** the EAS steps of `deploy.yml` (after the API is already deployed) and `eas-build.yml` fail until the new token is set.

**If it leaked:** revoke first, before setting the new one. Then look at what was published to the `staging` and `production` channels since the leak (the project's updates on expo.dev). Roll a bad one back as ADR-004 says: republish the previous commit, or `eas update:republish`. Channel edits stay the maintainer's. The token also reached Google Play through EAS, which uses the Play key for any holder and hands the upload key to every cloud build (ADR-057 §3): in Play Console, read each testing track's history; halt on a closed or open track what nobody started, and replace an internal release, which cannot be halted, with a staging build from a known-good `main`. Then replace the Play key and reset the upload key (section 14). It also reached App Store Connect through EAS (ADR-063 §3): read the app's TestFlight builds, expire any nobody started, and replace the App Store Connect key (section 15). Every cloud build is also handed the team's distribution certificate, so replace that too (section 16).

## 11. Sentry DSNs and the source-map token

**The DSNs** are public by design: they only let someone send events (`sentry-setup.md`). Each environment sends with a key of its own in each project since 2026-12-24: `Default` is staging's, `production` production's. Replace one only when it is abused. In the Sentry project, Settings, Client Keys: create a new key of the same name. The API's: `aws ssm put-parameter --name /kuutti/<env>/sentry-dsn --type String --overwrite --value '<api DSN>'`, then restart; the boot line `error reporting` shows `"reporting":true`. The app's: replace `EXPO_PUBLIC_SENTRY_DSN` in the EAS environment (`preview`, and `production`), then publish an update or a build. The repository only creates EAS variables (`eas env:create`); to change one, use `eas env:update` (an EAS CLI command the repository does not use yet; check `--help`) or the project's page on expo.dev. Disable the old key in Sentry only when no installed build sends with it any more. To turn the API's reporting off at once: `aws ssm delete-parameter --name /kuutti/<env>/sentry-dsn`, then restart.

**The source-map tokens** (`SENTRY_AUTH_TOKEN`) are two organisation tokens since 2026-12-24, each replaced alone: `ci-source-maps` in the GitHub environment `staging` and the EAS environment `preview`, and `ci-source-maps-prod` in `prod` and `production`. An organisation token has the one scope `org:ci`; a personal token used in its place needs `project:releases` and `org:read` and nothing more. Each is a secret in exactly its two places:

1. Sentry, Settings, Developer Settings, Organization Tokens: create a new token of the same name.
2. `gh secret set SENTRY_AUTH_TOKEN --env staging`, or `--env prod`.
3. The EAS environment `preview`, or `production`, visibility secret: replace the value as for the DSN above.
4. Revoke the old token in Sentry.

**Check.** The next deploy's step "Upload the update's source maps to Sentry" passes, and the next EAS build uploads its maps. A `production` build without them fails, but a `preview` environment build goes on (`devices.md`), so read its log for a `warning: sentry-cli` line: a dead token shows nowhere else.

**What breaks meanwhile:** revoke the old token before the new one is in place and the upload step fails the deploy job (the update is already out), and EAS builds fail. Set first, revoke last.

Personal Sentry tokens made for settings work are revoked when the work is done (`sentry-setup.md`, section 1).

## 12. GitHub: secrets, variables, AWS access

- **Environment secrets** are the three above, `DOKPLOY_TOKEN`, `EXPO_TOKEN` and `SENTRY_AUTH_TOKEN`, and `prod`'s `UPDATES_SIGNER` (21). `FONTS_TOKEN` is EAS's alone (13). The workflows read no other secret and none at repository or organisation level. Setting one needs admin rights on the repository (the organisation's owners).
- **Variables** are not secrets: role ARNs, the state bucket, URLs, ids and switches (`AWS_REGION`, `TF_STATE_BUCKET`, `AWS_PLAN_ROLE_ARN`, `AWS_APPLY_ROLE_ARN` (the repository's is production's, the environment `staging` has its own, ADR-083), `AWS_PERMISSIONS_BOUNDARY_ARN`, `AWS_EXPORT_ROLE_ARN`, `ALERT_EMAIL`, `STAGING_ENABLED`, `EAS_ENABLED`, `EAS_PLATFORMS`, `EAS_BUILDS_ISSUE`, `DOKPLOY_URL`, `DOKPLOY_APPLICATION_ID`, `DOKPLOY_ENVIRONMENT_ID`, `API_URL`, `ADMIN_URL`, `ADMIN_BUCKET`, `ADMIN_DISTRIBUTION_ID`, `ADMIN_API_URL`, `UPDATES_URL`, `UPDATES_BUCKET`, `REVIEW_API_URL`, `APP_SENTRY_DSN`). Nothing to rotate; a wrong one is set again with `gh variable set` from the commands in `infra/README.md`.
- **AWS access from CI** is OIDC only: the roles trust this repository's numeric ids and an environment or branch, and no AWS key exists anywhere in GitHub (`infra/README.md`, After bootstrap). Nothing to rotate. `GITHUB_TOKEN` lives for one run.
- **Owners' own tokens and second factors** follow `SECURITY.md`, Maintainer accounts.

## 13. The fonts token

`FONTS_TOKEN` lets a build read Saiga, Kuutti's typeface, from the association's private repository `kumpa-app-fonts` (ADR-052): a fine-grained token with Contents read on that repository alone, or a GitHub App's, the maintainer's choice. It lives in exactly these places, and in no GitHub secret, since no workflow ever has the typeface (`check-workflow-permissions.py` refuses one that names it):

1. GitHub, Settings, Developer settings, fine-grained tokens: a new one, resource owner `kuutti-ry`, repository `kumpa-app-fonts` only, Contents read-only. GitHub asks its owner to confirm the sign-in first, and an organisation owner's token works at once.
2. The EAS environments `preview` and `production`, visibility secret: `eas env:create --name FONTS_TOKEN --environment preview --visibility secret` (and `production`), or `eas env:update` for a new value. A member's laptop needs none: `pnpm fonts` uses the member's own `gh` login.
3. Revoke the old token on GitHub. The website's token is another one, in its Amplify app; this does not touch it.

The tokens in use were made on 2026-12-26 (#192): `kumpa-eas-fonts-2026-12` for EAS, one variable for both environments, and `kumpa-app-site-amplify-fonts-2026-12` for the website. Both expire on 2027-12-26: replace them before that day, since a dead token fails nothing and only changes the typeface (below). GitHub's "Never used" beside a token proves nothing either way: the two old ones read so on the day a build had fetched the typeface with one.

**Check.** The next EAS build's log shows `Saiga: …, verified` for each file in its install phase, and the build draws in Saiga.

**What breaks meanwhile:** nothing fails. A build without the token, or with a dead one, says so in its log and is drawn in the system font (`scripts/fonts.ts --soft`). Do not let one reach the store that way.

**If it leaked:** revoke it; the token reads the font files and nothing else. Whether Spoke is told is the maintainer's call (ADR-052).

## 14. Google Play: the service account key and the upload key

**The service account key** lets EAS upload a bundle to Google Play and release it on the app's testing tracks, never to production (ADR-057 §3). It lives in one place, EAS's credentials of `fi.kumpa` (Service credentials, the Google service account key for EAS Submit), and no copy is kept, on a laptop or in GitHub.

1. Lift the organisation's ban on keys for the project as in `docs/vendors/google-play.md`, step 4 (`gcloud org-policies set-policy`, both constraints), and make a new key outside the checkout: `gcloud iam service-accounts keys create ~/eas-submit.json --iam-account=eas-submit@<project>.iam.gserviceaccount.com`. The lift takes a minute or two to reach IAM, and a key asked for before that is refused with "Service account key creation is disabled": ask again. The Cloud console does the same without `gcloud`: IAM & Admin, Organization Policies, the managed constraint "Disable service account key creation" for the project, Manage policy, Override parent's policy with one rule, enforcement off; then the service account's Keys, Add key, JSON, which the browser downloads.
2. On expo.dev, the project's Credentials, Android, `fi.kumpa`: upload the new key in place of the old, or with `eas credentials -p android`, Google Service Account. Then `rm ~/eas-submit.json`.
3. Delete the old key (`gcloud iam service-accounts keys list --iam-account=…` gives its id, then `gcloud iam service-accounts keys delete <id> --iam-account=…`) and put the policy back (`gcloud org-policies delete <constraint> --project=<project>`, both; in the console, Inherit parent's policy), then read it back as enforced. Deleting a key needs no lift. Put the policy back as soon as the key exists, before the upload: on 2026-12-26 it was off for four minutes.

**Check.** The next `staging` build's submission ends finished on expo.dev, and its release is on the internal testing track.

**What breaks meanwhile:** a submission between the old key's deletion and the new one's upload fails, and its bundle reaches nobody until `eas submit --platform android --profile staging --id <build id>`. Upload first, delete last.

**If it leaked:** delete the key in Google Cloud first. On a track it releases only bundles with the upload key's signature, but it can release those on any testing track and halt them on a closed or open one, and it can upload a bundle signed with any key to internal app sharing, which reaches the e-mail list of `docs/vendors/google-play.md`, step 3, and shows in no track's history. Read the tracks' release history in Play Console, and treat what internal app sharing handed out since the leak as unknown.

**The upload key** is EAS's keystore of `fi.kumpa`, which also signs the development and preview APKs; EAS holds it and nobody rotates it on a schedule. When it is lost or out: make a new keystore for the app on EAS (`eas credentials -p android`), and in Play Console, Manage Play app signing, request an upload key reset with the new key's certificate as a PEM file (`keytool -export -rfc` on the keystore, which `eas credentials` can download), then delete the downloaded keystore and its passwords from the disk. No bundle can be uploaded until Google has made the change. Then register the new key under Android developer verification (`docs/vendors/google-play.md`, step 7) and put its fingerprint in place of the old one in `/kuutti/<env>/android-cert-fingerprints` (`devices.md`, Verified links). A phone with an expo.dev APK signed with the old key cannot update to one signed with the new: it uninstalls first.

## 15. Apple: the App Store Connect API key and the APNs key

**The App Store Connect API key** lets EAS upload a build of `fi.kumpa` to App Store Connect, from where it reaches TestFlight's internal group (ADR-063 §3). It is a team key of the association's Apple team, with the App Manager role by ADR-063 §3, which the key in use has since 2026-12-26 (`EAS Submit 2026-12`; the first one read Admin and is revoked, ADR-063, History). A team key reaches every app of the team, and its role cannot be changed afterwards. It lives in one place, EAS's credentials of the team, assigned to the app's submissions, and no copy is kept, on a laptop or in GitHub. Apple offers its private half once, when it is made.

1. Let EAS make the new one, as the Account Holder: in `apps/mobile`, `eas credentials -p ios`, the profile `staging`, App Store Connect: Manage your API Key, a new key, the role App Manager, assigned to the app's submissions. Or make it in App Store Connect (Users and Access, Integrations, Team Keys; the Account Holder or an Admin), with the role App Manager, download the `.p8` outside the checkout, upload it the same way with its key id and issuer id, and delete the file.
2. Revoke the old key in App Store Connect (the same page). A revoked key cannot be brought back, and stays listed for 30 days. Before that, see that no App Store Connect integration of the Expo project still uses the old key: EAS refuses to delete the record of a key an integration holds, and Expo cannot remove the integration's webhook at Apple with a revoked key, so it is then deleted by hand (Users and Access, Integrations, Webhooks).

**Check.** The next `staging` build's iOS submission ends finished on expo.dev, and the build shows in TestFlight.

**What breaks meanwhile:** a submission between the old key's revocation and the new one's assignment fails, and its build reaches nobody until `eas submit --platform ios --profile staging --id <build id>`. Assign first, revoke last.

**If it leaked:** revoke it in App Store Connect first. With App Manager it can create versions of every app of the team and submit them for Apple's review, change their listings and prices, and manage TestFlight's groups and testers; only Apple's review stands between a version and the App Store. Read the app's versions, its TestFlight builds and groups, and Users and Access for anything nobody started.

**The maintainer's own App Store Connect key**, for the `asc` command-line tool, is in the maintainer's Keychain and not at EAS. Nothing depends on it but that tool: make a new one in App Store Connect (Users and Access, Integrations) if it is still wanted, and revoke the old one. Its role reads App Manager on App Store Connect's page (2026-12-26; ADR-063, Open 7).

**The APNs key** lets Expo's push service wake iPhones for `fi.kumpa` (ADR-055). It lives in EAS's credentials of the app, with no copy. Make a new one at developer.apple.com (Certificates, Identifiers & Profiles, Keys, Apple Push Notifications service), or let `eas credentials -p ios`, Push Notifications, make it; upload it there, then revoke the old one at Apple. A push between the revocation and the upload fails, and its receipt says so (`docs/vendors/expo.md`). Apple caps how many keys a team holds, so an unused one is revoked rather than kept. **If it leaked:** with a phone's device token it can send that phone a notification that reads as Kuutti's, so upload the new key and revoke the old one at once.

The distribution certificate and the provisioning profiles are section 16's.

## 16. Nothing to rotate

- **S3.** Deployed environments have no S3 keys: the API writes through its instance role. `S3_ACCESS_KEY` and `S3_SECRET_KEY` exist for the local stand-in only (`apps/api/src/lib/config.ts`).
- **The instance role's credentials** are short-lived and issued by AWS to the box. A box that may be compromised is rebuilt and every secret under its prefix is rotated (`incident.md`).
- **Encryption keys of SSM, S3 and RDS** are AWS-managed (`aws/ssm`, SSE-S3, RDS storage encryption). Their rotation is AWS's.
- **TLS certificates** renew themselves: ACM for CloudFront, Let's Encrypt through Traefik on the box.
- **Store signing credentials** (the Android keystore, the iOS distribution certificate and profiles) are held by EAS (`apps/mobile/README.md`, Setting up EAS). This page does not rotate them on a schedule; a lost or leaked Android keystore is section 14's upload key. Play's own signing keys are Google's (`docs/vendors/google-play.md`). A leaked iOS distribution certificate is revoked at developer.apple.com and EAS makes a new one at the next interactive run (`eas credentials -p ios`); the profiles made with it are made again.
- **The Firebase file** (`apps/mobile/google-services.json`, ADR-055) is public by design and in the repository: it names the project `kumpa-app` and carries an API key that only says which project a phone registers with. It changes only with the project or its Android app. GitHub's secret scanning knows the key's shape and raises an alert for it, which is closed as no secret, on the maintainer's word.
- **Developer keys** for maintainer tools such as the demo pictures (`docs/demo/photo-prompts.md`) live in the developer's own environment and are revoked at their provider.
- **Human logins** (the mailbox, AWS root and Identity Center, GitHub, Expo, Dokploy, Sentry) are `custody.md`'s; a lost device is `SECURITY.md`'s.

## 17. The origin secret (ADR-066)

The value Kuutti's distribution sends to the box as `x-kuutti-origin`, which the API compares with its own copy before it believes CloudFront's viewer address. It lives in two places that must agree: the key `origin-secret` of the CloudFront key value store `kuutti-<env>-origin-proof`, and the SecureString `/kuutti/<env>/origin-secret`. Neither is a resource, so the value is in no state (ADR-001). CI's plan role may not read the store (the bootstrap's `ci_plan_deny_data`), so that deny must be applied before a value is first written. The value needs no other copy: a lost one is replaced, by these same steps, never restored. So it is made in the shell and never written to a file.

**Steps.** Let the API take both the old and the new value, move the store, then let the API drop the old one:

```sh
new=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')
old=$(aws ssm get-parameter --name /kuutti/<env>/origin-secret --with-decryption --query Parameter.Value --output text | awk '{print $NF}')
aws ssm put-parameter --name /kuutti/<env>/origin-secret --type SecureString --overwrite --value "$old $new"
# Redeploy the API (step "Restart" above);
# /health still says "originProof":"valid" with the old value.
arn=$(aws cloudfront describe-key-value-store --name kuutti-<env>-origin-proof --query KeyValueStore.ARN --output text)
etag=$(aws cloudfront-keyvaluestore describe-key-value-store --kvs-arn "$arn" --query ETag --output text)
aws cloudfront-keyvaluestore put-key --kvs-arn "$arn" --key origin-secret --value "$new" --if-match "$etag"
# Within a minute or so every edge sends the new value. Then:
aws ssm put-parameter --name /kuutti/<env>/origin-secret --type SecureString --overwrite --value "$new"
# Redeploy the API again.
unset new old
```

The first time, there is no old value. One command writes both, and prints `1` and `1`, never the value (as on staging on 2026-11-06):

```sh
V=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n') && aws ssm put-parameter --name /kuutti/<env>/origin-secret --type SecureString --value "$V" --query Version && ARN=$(aws cloudfront describe-key-value-store --name kuutti-<env>-origin-proof --query KeyValueStore.ARN --output text) && aws cloudfront-keyvaluestore put-key --kvs-arn "$ARN" --key origin-secret --value "$V" --if-match "$(aws cloudfront-keyvaluestore describe-key-value-store --kvs-arn "$ARN" --query ETag --output text)" --query ItemCount; unset V
```

Then redeploy. Should SSM take the value and the store refuse it, do not run it again (SSM refuses a second first write): put SSM's value into the store with the `put-key` above, its `--value` read by `aws ssm get-parameter --name /kuutti/<env>/origin-secret --with-decryption --query Parameter.Value --output text`.

**Check.** `curl -s https://api.staging.kumpa.fi/health` (production `https://api.kumpa.fi/health`) says `"originProof":"valid"` after each step. `wrong` means the store and SSM disagree. `missing` means the function sent nothing: the store has no key, the function is not attached, or its read failed.

**What breaks meanwhile:** nothing, if the steps keep their order. If the API is left in `cloudfront` mode with a value the store no longer sends, every request has no address, and they share one bucket until the two agree again.

**If it leaked:** anyone holding it can forge a viewer address through a CloudFront distribution of their own. Rotate at once. In `traefik` mode the value proves nothing to the limiter, so a leak has no effect where that mode holds, production before its cutover among them.

## 18. The reviewers' passwords (ADR-081)

What a store's reviewer types behind the lock of the sign-in screens. Each environment's API compares it with its own `/kuutti/<env>/review-password`: a production build asks production's, a staging build staging's. It signs nobody in and guards no data (ADR-081 §3), so it has no offline copy: a lost one is replaced. Besides the parameter store each is in its own store's form, where a reviewer reads it, and nowhere else: never in the repository, an issue, a pull request or a chat.

**Its form.** Two values separated by a space, one for each store: Apple's first, Google's last (ADR-081 §3; the maintainer, 2026-12-29). Each has at least 32 characters and no space of its own, and neither is `env.example`'s placeholder, with which a deployed API refuses to start. Both environments hold the same two, so that a store's password opens the lock on a staging build too. A reviewer types it from a form, so it is one that is easy to read off; the command below makes six groups of five characters.

**To put one into a store's form.** Signed in as `kuutti-admin` (Before any rotation), on the laptop and never in a Session Manager session, this copies Google's and shows nothing; `$1` in place of `$NF` copies Apple's:

```sh
aws ssm get-parameter --name /kuutti/prod/review-password --with-decryption --query Parameter.Value --output text | awk '{printf "%s", $NF}' | pbcopy
```

**Steps, to replace one store's.** The API takes two values and no more, so the old one ends at the restart that brings the new one. Do it while that store reviews nothing:

```sh
new=$(openssl rand -hex 15 | sed 's/.\{5\}/&-/g; s/-$//')
for env in staging prod; do
  old=$(aws ssm get-parameter --name /kuutti/$env/review-password --with-decryption --query Parameter.Value --output text)
  aws ssm put-parameter --name /kuutti/$env/review-password --type SecureString --overwrite --value "$new ${old##* }" --query Version   # Apple's; Google's: "${old%% *} $new"
done
unset new old
```

Then restart both APIs (Restart, above), and put the new value into that store's form: App Store Connect's review notes, or both entries of Play Console's Sign in details (`docs/runbooks/store-review.md`). Google reviews a changed page again.

**Check.** A wrong password is refused where a password is held, and the route is not there where none is:

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://api.staging.kumpa.fi/review/unlock -H 'content-type: application/json' -d '{"password":"not-it"}'   # prod: https://api.kumpa.fi
```

`403` with a password held, `404` with none. The lock itself is the other check: on a build that names the test environment, the password of that store's notes turns the phone (`docs/runbooks/store-review.md`).

**What breaks meanwhile:** nothing for members. A reviewer who reads the old value in the form is refused from the restart until the form has the new one, which is why this waits until that store reviews nothing.

**If it leaked:** anybody with the released app can turn their own phone to the test environment and meet invented people, as anybody with a staging build can. Replace it by the steps above. To close the way in at once, delete the parameter and redeploy: the route answers 404 and the phone says that the test environment cannot be opened now.

## 19. The push access token (ADR-055 §8)

What the API shows Expo with every push. EAS's enhanced push security is on for the project since 2026-12-24 (`docs/vendors/expo.md`), so Expo refuses a send without it, and a device's push token alone lets nobody send. It is a token of the Expo robot `push`, which exists for this alone and has the Viewer role; never CI's robot, whose token can publish updates (section 10). Staging and production are one Expo project, so one token serves both: the same value is `/kuutti/staging/expo-access-token` and `/kuutti/prod/expo-access-token`, and it is nowhere else. So staging's box holds what production sends with: its role cannot read production's parameter, but the value is the same. A token of either would send for both anyway, since Expo knows one project; a token each would add only that staging's could be revoked alone. It has no offline copy: a lost one is replaced.

**Steps.** A robot holds several tokens at once, so the old one works until it is revoked and no push is lost. On expo.dev, as the organisation's owner or an Admin, create a new access token for the robot `push`; Expo shows it once. Type it hidden into both environments: the command waits for the paste and a Return, prints two version numbers and never the value. The value passes through the clipboard and the arguments of two `aws` processes on the laptop, so copy something else afterwards.

```sh
read -rs T && for env in staging prod; do aws ssm put-parameter --name /kuutti/$env/expo-access-token --type SecureString --overwrite --value "$T" --query Version; done; unset T
```

Redeploy both APIs (Restart, above), then revoke the old token on expo.dev.

**Check.** Each API's first lines after the restart say that it holds a token, and nothing after them says a push was refused:

```sh
aws logs tail /kuutti/<env>/api --since 15m | grep -E '"msg":"push( not sent)?"'
```

`"authenticated":true` in the line `push` means a token was read, not that Expo takes it: that shows at the next push. A line `push not sent` with the reason `AUTHENTICATION_ERROR` means the value is not a token Expo knows, with `UNAUTHORIZED` that none was sent.

**What breaks meanwhile:** nothing while the old token lives. An API that holds a revoked or mistyped token has every push refused until it restarts with a good one; a refused push is not sent again (ADR-055 Open 4), and the app shows everything when it opens.

**If it leaked:** revoke it on expo.dev first, then the steps above; pushes stop in between, in production too, whichever environment it leaked from. Alone it sends nothing: a push also needs a device's push token, and those are in each environment's own database, production's phones in production's alone. With both, somebody could send those phones a notification that reads as Kumpa's. It publishes nothing and changes nothing: with the Viewer role Expo shows it the project's name and settings and refuses the credentials and the environment variables (read on 2026-12-24).

## 20. The FCM key (ADR-055)

**The key** lets Expo's push service send to Android phones through the association's Firebase project `kumpa-app`. It is the JSON key of the service account `expo-push`, which holds one role on the project, Firebase Cloud Messaging API Admin, and it lives in one place, EAS's credentials of `fi.kumpa` (Service credentials, the FCM V1 service account key), with no copy on a laptop or in GitHub. Making it the first time is `docs/vendors/expo.md`, What the association sets up, step 2.

**Who:** the maintainer: Google Cloud as the owner login, EAS as the admin member.

**Steps.**

1. Lift the organisation's ban on keys for the project as `docs/vendors/google-play.md`, step 4, does for `kuutti-play` (`gcloud org-policies set-policy`, each constraint enforced), and make a new key outside the checkout: `gcloud iam service-accounts keys create ~/expo-push.json --iam-account=expo-push@kumpa-app.iam.gserviceaccount.com`.
2. In `apps/mobile`, `eas credentials -p android`: a build profile, Google Service Account, Manage your Google Service Account Key for Push Notifications (FCM V1), and upload the new key in place of the old; or on expo.dev, the project's Credentials, Android, `fi.kumpa`, Service credentials. Then `rm ~/expo-push.json`.
3. Delete the old key (`gcloud iam service-accounts keys list --iam-account=…` gives its id, then `gcloud iam service-accounts keys delete <id> --iam-account=…`) and put the policy back (`gcloud org-policies delete <constraint> --project=kumpa-app`, each one lifted).

**Check.** On staging a push reaches an Android phone, a message to a signed-in test person's phone that is not in the app, and no receipt says `InvalidCredentials` or `MismatchSenderId` fifteen minutes later (the API logs the code alone; `docs/vendors/expo.md`, When something goes wrong).

**What breaks meanwhile:** between the old key's deletion and the new one's upload no push reaches an Android phone, and none is sent again (ADR-055, Open 4). Upload first, delete last.

**If it leaked:** delete the key in Google Cloud first. With a phone's registration token, which Expo and Google hold and the project does not list, it sends that phone a notification that reads as Kumpa's. It reads nothing: the project holds no data and none of Firebase's other products.

## 21. The keys of the app's updates (ADR-088)

Production's app takes only updates signed by a **signer** that the **root** it was built with has issued. The root's private key is on the offline medium and its second copy, nowhere else. The signer, key and certificate in one, is the secret `UPDATES_SIGNER` of the GitHub environment `prod` and stays on the medium too.

**Who:** the maintainer, with the medium at hand and `gh` signed in as an admin of the repository.

**A new signer,** once a year. A production deploy's last step turns red when fewer than 60 days are left; the update itself is out by then. After the last day phones take no update until this is done, and go on running what they have.

```sh
infra/scripts/updates-keys.sh signer /Volumes/<offline-medium> --put
```

It issues a signer for 13 months, puts it in `prod` in the place of the old one, and leaves a copy on the medium. No pull request and no new build. If the old one's last day has passed, deploy the running commit again: `updates-rollback.yml` refuses an update whose signer has expired, so it brings back none from before.

**Check.** `gh secret list --env prod` shows the new date. The next production deploy is green to its last step, "Is the signer good for another sixty days?".

**What breaks meanwhile:** nothing. Phones that already have an update keep it.

**If the signer leaked:** issue a new one the same day, as above. The old one stays good for phones until its own last day, because the app never asks whether a certificate was revoked. So the bucket is what stands between the leak and the phones: read who wrote to it (`incident.md`, The update path), and deploy a commit you know if something foreign is there, never a rollback, which would sign what lies in the bucket. If somebody holds both the signer and a way into the bucket, treat the root as leaked.

**If the root leaked, or was lost:** make another on a new folder of the medium (`updates-keys.sh root`), issue a signer from it, and replace `apps/mobile/updates-root.crt` in a pull request. Every installed app keeps the old root until its person installs a new store build, so this means new builds in both stores. After a loss there is time until the running signer's last day. After a leak there is none.

## When someone with write access leaves

Write access lets a person start `main`'s workflows by hand, `eas-build.yml` among them, and so use what they hold; until 2026-11-16 it also let a pull request's preview run its code on the staging box with the staging instance role and the `preview` environment's tokens (ADR-004 §3, ADR-070). When a person with write leaves the team, after their access is removed:

- `EXPO_TOKEN` in both environments (section 10);
- `FONTS_TOKEN` in the EAS environments `preview` and `production` (section 13): anyone with write access could start a build that holds it;
- if they had write before 2026-11-16, on staging what the role could read: `db-app-password` (1), the Telia keys (4), the CloudFront key (7), the origin secret (17). The staging HMAC key is section 6's staging paragraph.

An organisation owner who leaves also had admin rights: add the deploy key (9) and the Sentry token (11).

## Timed runs

#199 asks for one rotation run by this page and timed: the database application password on staging (section 1). Fill a row each time.

| date | env | section | who | from `ALTER ROLE` to `/health` ok | total | notes |
|---|---|---|---|---|---|---|
| not run yet | staging | 1 | maintainer | | | |

## Carried out

- 2026-12-26 (#192): sections 9 to 11 and 13 to 15, for staging's Dokploy key, both environments' Expo tokens, staging's source-map token, both fonts tokens, the Play key and the App Store Connect key. Each new one was tried by itself before it was stored, then proven in use: a deploy by the button to each environment, a build of the website, a `preview` build and a `staging` build submitted to both stores. Only then were the old ones revoked, and production's `DOKPLOY_TOKEN`, which nothing read since #741's handover, was deleted. The maintainer signed in and gave the word for each step; the agent made and stored the keys from his signed-in browser and the laptop's own logins, and no value was shown. Not replaced: Telia's keys and the HMAC key (sections 4 and 6), the keys made on 2026-12-24 (production's source-map token, the push access token and the FCM key), the APNs key, the database passwords, the CloudFront and origin secrets and the apps' signing keys.

## Open

- How Telia handles two registered `enc` keys at once, and how a switch moment is agreed (section 4). Ask id-maintenance before the first production rotation.
- The schedule of AWS's own rotation of the RDS master secret (section 3).
- Whether staging's HMAC key is ever replaced after a leak, and what then happens to the personas (section 6).
