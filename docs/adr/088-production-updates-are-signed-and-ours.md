# ADR-088: Production's app updates are signed, and served from our own storage

- Status: accepted 2026-12-30 (#906, the maintainer's word "Accept ADR-088" in chat, asked with `updates.kumpa.fi` as the permanent address; built as written here, and tried on an iPhone simulator and an Android emulator; none of it is switched on before the root certificate is in the repository, §6; what waits on the maintainer is under Open)
- Date: 2026-12-29
- Follows: TD-2 (EAS as the update channel, departed from here for production's updates alone), TD-4 (one vendor, one account), ADR-004 (§4, whose signing this is), ADR-001 (OpenTofu, and CI's roles), ADR-005 (the photos' distribution, not shared), ADR-025 (a static bucket behind CloudFront, uploaded by a deploy), ADR-049 §7 (the deploy button), ADR-052 (Saiga never in a public file), ADR-081 (reviewer mode), CLAUDE.md (Decisions); issues #906, #905 and #25

## Context

An update replaces the app's JavaScript on installed phones without a store review. Production's updates go through Expo and are not signed, so whoever holds `EXPO_TOKEN` or gets into the Expo account can run code inside a bank-verified app. ADR-004 §4 accepts that for the release and leaves signing to #906.

Expo signs updates on its Production plan only, at 199 USD a month before tax. Its free plan covers 1,000 people a month, and the plan after it has no signing. Our own storage costs under a dollar a month for 5,000 people. #906 has the numbers and their sources.

The certificate that checks a signature is part of the native app, so signing reaches a phone only with a new store build.

What the update library does was read in its code, `expo-updates` 57.0.29, the version `main` uses:

- **It takes a signature from inside the file.** The manifest may come as one part of a multipart file, with the signature in that part's own headers. So an update can be signed ahead of time and served as a plain file.
- **It takes a chain of certificates.** With one native setting on, an update may bring the certificate of the key that signed it, and the app checks that certificate against the root it holds.
- **It checks dates, not revocation.** An expired certificate is refused. A revoked one is not noticed.
- **Only the manifest is signed.** The bundle and the pictures are held to the hashes in it, and a file listed without a hash is accepted unchecked.

## Decision

1. **Production's updates are signed, and come from our own bucket.** The store's production build asks our address and refuses an update that is unsigned, signed by another key or altered. Staging's and development's builds stay on Expo's free plan, unsigned, as ADR-004 leaves them.

2. **The app holds a root certificate, and a second key signs.**

   | | root | signer |
   |---|---|---|
   | what it does | issues signers | signs updates |
   | private key | offline only, never in GitHub, AWS or Expo | the secret `UPDATES_SIGNER` of the GitHub environment `prod`, behind its reviewer |
   | certificate | in the repository, `apps/mobile/updates-root.crt`, built into the production app | with its key, in the same secret; it travels with each update |
   | valid for | 30 years | 13 months |
   | if the key is lost | no new signer can be issued; a new store build before the signer expires | issue another; no new build |
   | if the key leaks | a new store build for everybody | issue another; the old one works until it expires |

   Both are RSA keys of 4,096 bits, since RSA with SHA-256 is the only signature the library knows. `infra/scripts/updates-keys.sh` makes both. Replacing a signer is one command and no pull request.

3. **What serves an update is files.** A private bucket and a CloudFront distribution of its own, at `updates.kumpa.fi`, in OpenTofu (`infra/modules/updates`, production only).

   - A small CloudFront function picks the manifest by the platform and the runtime version in the request's headers. It accepts only the two platforms and a well-formed runtime version.
   - CloudFront adds the header `expo-protocol-version: 1`, without which the phones refuse the answer.
   - The bundle and the pictures are named by their hash, and the edge keeps them for a day. The edge keeps a manifest for a minute. A phone is told to keep neither: it stores the updates it takes by itself, and a cached copy only gets in the way (see The trial).
   - CI compresses the bundle with gzip, since CloudFront compresses nothing over 10,000,000 bytes.
   - Every signed manifest is also kept in `history/`, for §7. The distribution may not read that folder.
   - It never shares the photos' distribution or its signed links (ADR-005), and it writes no access log.
   - An alarm mails when more than one request in twenty has failed with a server error for 15 minutes.

4. **CI signs, in a job that runs nobody else's code.** The production deploy exports the update in one job, where the app's dependencies run and which can neither sign nor write the bucket. What goes into the bundle, the API's address among it, comes from the GitHub environment `prod`, which only the repository's admins can change, and nothing from Expo's account: whoever got into that could otherwise have us sign an app that talks to somebody else's server. A second job installs nothing: it takes the result into a folder of its own, away from the scripts it runs, held to the SHA-256 the first job answered with, builds the manifest and signs it with Node's own crypto (`packages/signed-updates`, no dependencies), and uploads it with the role that uploads the panel. The files go first and the manifests last, so no phone sees a manifest whose files are missing. `check-workflow-permissions.py` holds the key to that job and to §7's, and lets nothing beside it but this package and three of GitHub's own actions.

   Before signing, it refuses a manifest in which any file has no hash, one made for another address, and a path that leads out of the export. After the upload it asks for the update as a phone would, on both platforms, and checks the signature and every hash. A failure turns the deploy red.

   The signer's date is looked at last, once the update is out: under 60 days turns the run red. That is how the maintainer hears of it, and it never holds back a fix.

5. **The manifest carries the app's own configuration,** as Expo's does. The app reads its version and commit from it, and the project id that a push token needs. Without them pushes would stop at the first update.

6. **Two things switch it on, and both are needed:** the root certificate in the repository, and the variable `UPDATES_URL`, in EAS's environment `production` for the store's build and in GitHub's `prod` for its updates. `app.config.ts` then sets the address, the root, the channel's name and, through a small config plugin, the chain setting, which has no field in `app.json`.

   - Until the root is committed everything stays as it was, builds and deploys alike, so this holds back no release.
   - A build with the profile `production` that has one without the other, or another address, stops with an error. It must not quietly fall back to Expo's unsigned one, from an older commit either.
   - The two variables have one value, so the build and the export get the same runtime version. Signing refuses an export made for another address.
   - Only production's fingerprint moves, and it moves again with another root. Staging's and development's builds stay reachable. `plugins/withSignerCertificate.test.js` holds all of this.
   - The channel's name is sent as `expo-channel-name: production`. The app reads it to know that it is the store's build.

7. **A rollback publishes an earlier update again,** under a new id and time, signed the same way. Phones only move to a newer time, so putting the old file back does nothing. `updates-rollback.yml` is given the name of the update to return to and waits for `prod`'s reviewer. Before it signs again it checks the old update's own signature, and that the name signed in it is the one asked for, on both platforms: whoever can write to the bucket could otherwise put an old, vulnerable update in the place of a good one and have us give it a new time. An update whose signer has since expired is refused too, and its commit is deployed again instead. Like every update, it reaches only the native builds it was made for.

8. **Expo's channel `production` is retired** with the first build that carries the root. The deploy stops publishing there. The builds before it still listen to it, unsigned, and only the team and the stores' testers have them; they are expired in both stores once the new ones are out.

## The trial

On 2026-12-30, with release builds of the app on an iPhone simulator and an Android emulator, throwaway keys, and a local server that runs the module's edge function over a folder filled by CI's upload script (`packages/signed-updates/test/trial.ts`). Both apps were opened twice for each case, and the server's log confirmed that each was really given the file.

| the update | iPhone and Android |
|---|---|
| good | fetched, and running at the next start |
| unsigned | refused |
| signed by a key without its certificate | refused |
| signed under another root | refused |
| signed by an expired signer | refused |
| one thing changed in the manifest | refused |
| one byte changed in the bundle | refused |
| the same bundle, repaired | fetched, and running at the next start |
| signed by a renewed signer under the same root | fetched, and running at the next start |
| an earlier export, signed again as a new update | fetched, and running at the next start |

After a refusal each app went on with the JavaScript it had, whether that was its own or an earlier update. Through all of it the app read its channel and its environment as `production`.

The trial changed two things. The files had been marked to be cached for a year, and Android went on reading a damaged bundle from its own cache after the file had been repaired. The manifest had been marked for a minute, and an iPhone opened again within that minute was given the old one. Now only the edge keeps either.

An Android app built on a laptop gets another runtime version than its export, because the build writes into packages that the fingerprint covers. The trial gave it the export's, as EAS gives its builders theirs. The first store builds have to show that EAS's own agree (`infra/README.md`, App updates).

Not tried, for want of a store build, a phone or the reviewers' password: an update from the real bucket, a real phone, reviewer mode in an updated app, and a push to one. They belong to #906's last steps, with one rollback, timed.

## Consequences

- A leaked `EXPO_TOKEN` can no longer change what production's phones run, once their builds carry the root. It can still start builds and use the store keys that EAS holds (ADR-057, ADR-063), so it stays as sensitive as `docs/runbooks/rotation.md` says.
- Harm then takes two things: the signer's key and a way to write to the bucket. The bucket alone lets someone withhold an update, or offer an older signed one to a phone that has nothing newer.
- What is signed is what the export job made, and that job runs the app's dependencies. A bad dependency merged to `main` is signed like everything else, as it is built into every store build.
- The signer has a date. If it passes, installed apps take no updates until another is issued, and go on running what they have.
- The address is built into every production app, so `updates.kumpa.fi` has to be kept for as long as an app is installed. Whoever took over the name could still not sign.
- Production's phones no longer show Expo their address at every start. Expo still carries pushes (ADR-055). The privacy policy says otherwise today, and changes with the first such build.
- A phone with a native build that has no update yet is answered 403, not the 204 Expo gives. The app goes on with what it has, and reports the failed check to Sentry. Every deploy publishes for the builds of its own commit, so it is seen only between a new build and its first deploy.
- We lose Expo's dashboard for production's updates, and fix this path ourselves when it breaks.
- An upgrade of `expo-updates` can change the protocol, so each Expo upgrade repeats the trial (`packages/signed-updates/README.md`).
- Saiga stays out: it is embedded by the native build and no export carries it (ADR-052). The two free typefaces ride the update, as their licences allow.

Left out on purpose: an update that sends phones back to the JavaScript they were built with (the earlier update of §7 does the same job), a rate rule on this distribution (the files are public and small, and the billing alarm sees a flood), and a nightly look at the signer's date (every deploy looks, and 60 days without a deploy is unlikely; if it happens, a new signer and a deploy of the same commit put it right).

## Open, the maintainer's

1. **Where the root key is kept, and where its second copy is.** Losing the only copy costs a new store build.
2. **When to switch it on.** Committing the root before the next production builds (#905, section 5) lets the same builds carry it. After them, it takes one more build for each store.

## Alternatives considered

- **Expo's Production plan.** Little work and nothing to maintain, but about 3,000 USD a year with tax for one control, in an association whose app is free.
- **No updates in production.** The safest, and free. Every fix would wait for a store review, and an app this young will need quick ones.
- **Staying unsigned.** What ADR-004 §4 accepts for the release, for want of this.
- **One certificate, as Expo's tool makes it.** Simpler by one plugin and one key, but a lost or leaked key would mean a new store build for everybody.
- **A route in our API that builds and signs the answer.** The signing key would then live on the server that faces the internet, and updates would stop whenever the API does, which is when a fix is needed most.
- **AWS KMS as the signer.** The key could never leak, but a run that could ask for a signature could still sign anything, and it adds a service. It can replace the signer later without a new build, since the app trusts the root.
- **Serving staging the same way.** It would exercise the path every day, but staging's phones are the team's and Expo's free plan covers them. The trial and the check after each upload take its place.

## History

- 2026-12-29: #906 opened with the costs and a proposed design. A reading of the library's code added the root and the signer. Drafted the same day, and the maintainer released ADR-004 §4's hold on the store release.
- 2026-12-30: built, on the maintainer's word in chat ("just do 906"). What the building changed from the draft: the root certificate in the repository is the switch (§6), the signer's certificate travels with its key and is not in the repository (§2), the 60 days turn a deploy red after the update is out and stop none (§4), and the distribution may not read `history/` (§3). The trial above, the same day, took the phones' own caches out of the path (§3). A security review of the finished change took Expo's account out of the export, gave the artifact a folder of its own (§4), made a build with half of the switch stop (§6) and held a rollback to the name it was asked for (§7).
- 2026-12-30, later: accepted by the maintainer in chat, the address with it. Once a store build carries it, it can't change without another.
- 2026-12-31: the switch was rehearsed on a laptop with a throwaway root, nothing published. `eas-cli` gives production's build the runtime version that the export has, on both platforms, and EAS's builder stops a build that arrives at another one (`@expo/build-tools` 27.11.0), so the store builds can't quietly differ from their updates. The role that CI applies and uploads with may do all of it, and production's plan adds the 18 resources and changes nothing. What the rehearsal changed: the production deploy now goes before the store builds, since it is what shows that the signer belongs to the root; a test reads the root's file in the pull request that brings it; another is red after an upgrade of `expo-updates` until the trial has been run again; and the steps name what the old way leaves behind (`infra/README.md`, App updates).
