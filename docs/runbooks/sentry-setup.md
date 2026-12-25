# Sentry, once (maintainer)

Error reporting only (TD-19, #11): unhandled errors from the API and the app, with readable stack traces. No tracing, no session replay, no user data: the code strips request bodies, headers and breadcrumb data before anything leaves (`apps/api/src/lib/sentry.ts`, `apps/mobile/src/lib/sentry.ts`, both asserted by tests). Without a DSN the SDK is off; staging has had one since 2026-09-20 (below), and production has its own since 2026-12-24 (sections 3 and 4), read by its API from its next deploy.

The site is sentry.io. **The data region is chosen when the organisation is created and cannot be changed afterwards: choose the EU.** The organisation lives at `https://kuutti-ry.sentry.io` (slug `kuutti-ry`, the GitHub organisation's name since #110; it was `kuutti-fi` from its creation on 2026-09-20, when `kuutti` was already taken, until October 2026) and its API at `https://de.sentry.io`. The upload step in `deploy.yml` (`SENTRY_ORG`) names it; so does the `app.json` plugin block, since the seal-head icons' native change (#409; changing it moves the fingerprint, so it waited for one), and a token's own slug wins over both (section 4).

Done on 2026-09-20: every section. Both proofs of section 5 passed on staging (the API's self-test at boot; the app's test error from both phones with symbolicated frames), the test issues were deleted. What the events still carried afterwards, a per-install user id and a city, is #28: the app now strips the user before sending; the geo is an organisation-level scrubbing rule.

## 1. Account and organisation

1. https://sentry.io/signup/ with the project mailbox (TD-4: accounts belong to the association), not a personal address. Turn on two-factor authentication in User settings, Security, before anything else, and add the entry to `docs/runbooks/custody.md`.
2. Create the organisation: name `Kuutti`, slug **`kuutti-ry`**, **Data storage location: European Union (EU)**.
3. Plan: the free Developer plan is enough for now (one user, a monthly error quota). Sentry also sponsors open-source projects; applying is worth the ten minutes once the repository has some history. The organisation is on the Developer plan, as set up on 2026-09-20, which keeps an error 30 days; a paid or sponsored plan keeps it 90. The privacy policy says no longer than 90 days, true of either (#190). A change of plan is written here.
4. Organisation settings, Security & Privacy: turn on **Require two-factor authentication** and **Enhanced privacy**; leave "Data scrubber" and "Use default scrubbers" on. Set **Prevent storing of IP addresses** on. _Requiring 2FA removes every member who has none, the owner mailbox included: enable 2FA on every account first. Done since: read on 2026-12-24, two-factor authentication is required of every member, and enhanced privacy, both scrubbers and no stored IP addresses are on._

Settings and projects can also be done over the API without pasting a token anywhere visible: create a personal auth token (User settings, Auth Tokens; `org:write`, `project:admin`, `team:write` and the reads), store it with `pnpm exec sentry-cli login` (the default server; `--url https://de.sentry.io` fails, its token check lives on sentry.io only), let the calls read `~/.sentryclirc`, and revoke the token afterwards. Organisation data is served from `https://de.sentry.io/api/0/organizations/kuutti-ry/...`; account endpoints from `https://sentry.io`. The alert-rule endpoints are retired: alerts are checked in the UI.

## 2. Two projects

| project slug | platform to pick | used by |
|---|---|---|
| **`api`** | Node.js | `apps/api` |
| **`mobile`** | React Native | `apps/mobile` |

Skip the setup wizards: the SDKs are already wired. For each project open Settings, Client Keys (DSN) and copy the **DSN**. A DSN is public by design (it only allows sending events), so it is not handled as a secret.

In each project's Settings, General: alert emails to the project mailbox; in Alerts keep the default "new issue" rule and nothing more for now.

## 3. The DSNs go where the code reads them

Staging first; production follows below.

```sh
pnpm aws:login
export AWS_PROFILE=kuutti-admin
aws ssm put-parameter --name /kuutti/staging/sentry-dsn --type String --value '<api DSN>'
cd apps/mobile
pnpm exec eas env:create --environment preview --name EXPO_PUBLIC_SENTRY_DSN --value '<mobile DSN>' --visibility plaintext
```

The API reads `/kuutti/staging/sentry-dsn` as `SENTRY_DSN` at boot; the app gets `EXPO_PUBLIC_SENTRY_DSN` at build and update time from the EAS environment `preview`, which is the one staging builds and updates use.

**Production**, done on 2026-12-24 (#25, #201), has keys of its own, so that its stream can be limited or cut off without touching staging's: a second client key named `production` in each project (Settings, Client Keys, Generate New Key; `Default` stays staging's). The `api` project's is `/kuutti/prod/sentry-dsn`, which the API reads at its next deploy; the `mobile` project's is `EXPO_PUBLIC_SENTRY_DSN` in the EAS environment `production`, which production builds and updates use. They are the two commands above with `prod` and `production`. The EAS CLI now names the command `eas env:set`; `env:create` still works, with a notice.

## 4. The token that uploads source maps

Without source maps the app's stack traces are unreadable. Settings, Developer Settings, **Organization Tokens**, Create New Token, name `ci-source-maps`. (A personal token works too; it then needs the scopes `project:releases` and `org:read` and nothing more.) It is shown once. It is a secret and lives in exactly these places, never at repository level:

```sh
gh secret set SENTRY_AUTH_TOKEN --env staging        # paste at the prompt: updates published by deploy.yml
cd apps/mobile && pnpm exec eas env:create --environment preview --name SENTRY_AUTH_TOKEN --visibility secret   # native builds on EAS
```

Add the token to the password manager entry.

**Production** has a token of its own since 2026-12-24, `ci-source-maps-prod`, so that either can be revoked alone: in the GitHub environment `prod` and the EAS environment `production` (the two commands above with `--env prod` and `--environment production`), and nowhere else. It was copied from Sentry straight into the two and never shown, so there is no entry to read it from: a lost one is replaced (`rotation.md`, section 11). An organisation token has the one scope `org:ci`. `production` has no `SENTRY_ALLOW_FAILURE`, so a production build whose upload fails does not ship (`devices.md`).

**After a rename of the organisation, make the token again.** An organisation token carries the slug it was made under, and sentry-cli uses that slug rather than `SENTRY_ORG` or `app.json`'s, so the old token asks for an organisation that is no longer there: `error: organization not found`, which failed staging's deploys at this step from 2026-10-23, after the rename to `kuutti-ry`. Create the new token as above, put it in every place it lives (the `gh secret set` line again; on EAS `eas env:set` for the same name, never with the value as `--value` on the command line, which the shell's history keeps), and revoke the old one.

EAS Build uploads source maps for both `preview` and `staging` builds using the `preview` environment. Since 2026-11-02 that environment has `SENTRY_ALLOW_FAILURE=true` (plaintext), so a build can succeed even when the upload fails. Check the build log for `warning: sentry-cli` ([devices](devices.md)). For EAS Update, `deploy.yml` uploads the maps from the same export it published. The Metro plugin gives the bundle and its map a matching debug ID.

## 5. Prove it

1. Redeploy staging (any push to `main`, or re-run the latest Build workflow). `aws logs tail /kuutti/staging/api --since 10m | grep "error reporting"` must show `"reporting":true`.
2. **API:** the box can send one marked error at boot, and nothing from outside can trigger it:
   ```sh
   aws ssm put-parameter --name /kuutti/staging/sentry-self-test --type String --value true
   # redeploy, then:
   aws ssm delete-parameter --name /kuutti/staging/sentry-self-test
   ```
   In Sentry, project `api`: an issue "Sentry self-test: the API booted with SENTRY_SELF_TEST=true", environment `staging`, a readable stack trace, and **no request data** on the event. Redeploy once more so the flag is gone from the running process.
3. **Phone app (#201).** On a phone running a `staging` or `preview` build, tap the wrench on the home screen to open **Tech config**. In the **App** card, check that the channel is `staging` and that the version and git commit match the JavaScript you want to test. If the update has just downloaded, close and reopen the app to run it. Note whether it runs an update or the build's own bundle. Tap **Send a test error** once.
4. In Sentry's `mobile` project, open the new **Sentry test from the tech config screen** event by time. On that same event, check the `staging` environment and channel, an `onPress` frame with a source line in `TechConfigScreen.tsx`, and a release matching the **App** card as `<version>-<commit>` (for example `0.147.0-0d6a5a9`). The API commit, native runtime and store build number can all differ. Record the event link and release for #201 only after both checks pass.

If only a bundle offset appears, check the EAS Build log for an embedded bundle or the deploy job's **Upload the update's source maps to Sentry** step for an update. Check that the upload used the same bundle as the event. A readable stack alone does not verify the release.

## What Sentry must never receive

Message text, hetu, email, `seeks`, request bodies, query strings, cookies, IP addresses, the SDK's per-installation user id (the app strips `user` in `beforeSend`, #28), and geolocation derived from the IP (Sentry infers a city at ingest even when the IP is not stored; the organisation-level Advanced Data Scrubbing rule *Remove Anything from `$user.geo.**`* drops it — the deep selector, since `$user.geo` alone leaves the inferred value in place; verified 2026-09-22). The code strips them and tests assert it; the organisation settings of step 1 are the second layer. If an event ever shows any of these, turn the DSN off first (`aws ssm delete-parameter --name /kuutti/<env>/sentry-dsn`, redeploy) and ask questions afterwards.
