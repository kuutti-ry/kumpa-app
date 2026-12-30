# A store review: the reviewers' way in, and what to check before each submission

Apple's and Google's reviewers have no Finnish bank ID, and Kumpa has no other way in. So the build they review is the staging build: it talks to the staging API, where the sign-in goes through the broker's test bank and every person is invented (ADR-018). That is the maintainer's choice of 2026-11-05 on #560. A production build brings its reviewers to the same place through a lock on its sign-in screens (ADR-081; The production build, below), and until one is submitted the build under review stays the staging build. This runbook says what to check before a submission to either store, who looks, what the forms say, what not to do while a review runs, and what to do when a reviewer cannot get in. How each store's pages were filled is in `docs/vendors/app-store.md` and `docs/vendors/google-play.md`.

A reviewer is given two people, both at the test bank's Nordea, with a user ID and no password:

| User ID | Who | Where they land |
|---|---|---|
| `DEMOUSER4` | Sanna, a member with a history | in the app: a finished profile, people to decide about, likes waiting, four people on her Later list, conversations to open (`docs/demo/population.md`) |
| `DEMOUSER1` | Onni, a member with a history | in the app, as Sanna does (#560) |

Whichever test user of the bed a reviewer types instead, they land in the app too, but for one: every other one that works is a member with a profile and, but for Helmi of the Mobiilivarmenne emulator, who has no photos yet, pictures, people to go through, likes and conversations (#560, the maintainer, 21/11/2026; `docs/vendors/telia.md` 1.4, `docs/demo/population.md`). The one is `DEMOUSER2`, Aino, the bed's newcomer since 20/12/2026 (the maintainer), there for the team to walk the sign-up on a store's build: whoever types it lands in the sign-up steps, as a new person does, and neither store's text names it. Nobody who signs in through the bed is refused as banned or finds a deleted account; those states are shown on the mock bank alone. Until the night's reset after that change merged, `DEMOUSER1` was Onni in the sign-up steps; both stores' texts now call Onni a member (What the forms say).

## Who looks

The maintainer, on the day of the submission, or a member of the team he names. An agent may run the reads below at his asking; the walk on a phone is a person's, and the bank's own page is typed by a person.

## Before sending

1. **Staging answers, and is `main`.**
   ```sh
   curl -s https://api.staging.kumpa.fi/health
   ```
   `status` and `db` read `ok`, `migrations` reads `current`, and `commit` is `main`'s tip.
2. **The links verify.** The return from the bank is a verified link (ADR-074), and each store's build is signed with that store's keys:
   ```sh
   curl -s https://api.staging.kumpa.fi/.well-known/apple-app-site-association
   curl -s https://api.staging.kumpa.fi/.well-known/assetlinks.json
   ```
   The first names `2NC5W5B372.fi.kumpa`, the second `fi.kumpa` with its fingerprints (`docs/runbooks/devices.md`, Verified links).
3. **The night's reset ran.** `gh run list --workflow demo-reset.yml --limit 3`: the last one green. A red one names the personas it spared. The reset leaves the cast as it was written: once a change of `packages/db/src/seed/cast.ts` reaches staging, the population is written again before the reset (`docs/demo/runbook.md`, staging's step 2), or the cards the reviewers see keep the cast's old words.
4. **Both people get in, on the store's own build**: TestFlight's for Apple, the closed test's from Play for Google, never a development or preview build, which is signed with other keys. With the form's text in hand and nothing else: `DEMOUSER4` lands in the app as Sanna, `DEMOUSER1` in the app as Onni, each with People to see and a conversation to open. Do it after the reset and before the submission, and sign in as nobody else's reviewer account afterwards (While a review runs).
5. **An iPhone proves the app.** With the team id set, the API verifies an attestation that comes and refuses the sign-in when it fails (ADR-069). After step 4 on an iPhone:
   ```sh
   aws logs tail /kuutti/staging/api --since 1h --filter-pattern '"session issued"'
   aws logs tail /kuutti/staging/api --since 24h --filter-pattern '"attestation_refused"'
   ```
   The first shows the iPhone's line with `"attested":true`; the second shows nothing.
6. **The pages the forms name answer**: `https://kumpa.fi/legal/privacy/`, `https://kumpa.fi/help/`, `https://kumpa.fi/child-safety/`, `https://kumpa.fi/delete-account/`.
7. **Apple's record.** `asc validate --app 6836197661 --version-id <id>` ends without errors; `asc review details-for-version --version-id <id>` shows the notes, read again against What the forms say; the version is set to manual release while the build is a staging build.
8. **Google's record.** App content, Sign in details, read again in the console the same way; managed publishing is on (Publishing overview).

## What the forms say

Apple's notes carry the steps (the notes' other parts: `docs/vendors/app-store.md`, The first review). Google's Sign in details carries them in two entries of at most 500 characters each, "Member with a history" with `DEMOUSER4` and "Second member" with `DEMOUSER1`, each closing with what the reviewer finds and that the account is restored every night.

1. Open Kumpa, accept the terms and tap "Sign in with your bank". A page opens inside the app: Safari's sheet on an iPhone, a tab of the phone's own browser on Android (ADR-080). Google's step 1 starts with "I already have an account" on the first screen.
2. On the broker's page (Telia) choose Nordea.
3. Enter the user ID `DEMOUSER4` and tap OK. No password is asked.
4. If a page with the button VAHVISTA (confirm) appears, tap it.
5. You return to Kumpa as Sanna.

What the checks of 2026-11-18 and 2026-12-09 found, and the forms must keep true:

- **The reset's hour.** The reset is scheduled for 02:17 Helsinki time (`demo-reset.yml`, ADR-018). GitHub started it between 08:39 and 10:00 Helsinki time on the four mornings of 15 to 18 November 2026, and between 02:40 and 03:12 on the eight nights of 2 to 9 December. Apple's notes say "every night at 02:17 Finnish time (about 4:15 pm Pacific)", and that a person signed out then signs in again; Google's entries say that the account is restored every night.
- **No wrench.** No build has the wrench or the technical screen behind it any more (#861), so a set of notes written for a build from 0.156.0 on says nothing of them; the notes of an older staging build still describe them, since nothing in a build may be hidden from a reviewer (Apple's guideline 2.5.19).
- **The bank's confirm page** did not appear in two recorded sign-ins, hence "if" in step 4.
- **A member stands where the last person left them.** After a sign-in as any test user, what was decided, written or changed there stays until the next reset; a deleted account is refused until then.
- **`DEMOUSER1` is a member (#560).** Apple's notes say "A second member: DEMOUSER1 at Nordea is Onni.", and Google's second entry is "Second member". A change to either text while a review runs is the maintainer's word: it changes a record under review (`asc review details-update`), and Google reviews a changed page again.
- **A video.** The maintainer keeps an unlisted video of the sign-in on each platform. Neither form links one now.

## The production build: the lock (ADR-081)

A production build talks to production, where no reviewer can sign in. On its two sign-in screens a lock in the top right corner, named "For app reviewers", takes the store's review password and turns that one phone to staging; the app starts again, says "Test environment" on the sign-in screens, and from there the steps, the two people and everything else here hold as they are. For Google it is in force since 2026-12-29: both environments hold the passwords, the production builds name the test environment, and Sign in details name the lock. Apple's notes still describe the staging build, and change when a production build goes to App Review.

Before the first production build is sent, besides Before sending:

1. **Both environments hold the passwords, and both APIs know the lock**: the check of `docs/runbooks/rotation.md` (18) answers `403` on each. A `404` means that no password is held there, that the API was not redeployed since, or that it is older than the lock.
2. **The build names the test environment.** On the store's own build, signed out, the lock is in the corner of the first screen. No lock means that the build's EAS environment has no `EXPO_PUBLIC_REVIEW_API_URL`, or one that is no https address (`apps/mobile/README.md`, API URLs).
3. **The walk, on the store's own build**, with the notes in hand and nothing else: the lock, the password, the app starts again and says where it is; then the steps above as Sanna; then sign out, "Leave the test environment", and the lock is back.

What the notes add in front of the steps. The lock is named, with where it is and what it does (Apple's guideline 2.5.19); each store's own password goes into that store's form and nowhere else (`docs/runbooks/rotation.md`, 18):

> Kumpa signs people in only through Finnish banks, which a reviewer does not have. On the first screen, tap the lock in the top right corner ("For app reviewers") and enter the review password. The app restarts in our test environment and says so on its sign-in screens; every person there is invented. To return to the real service, sign out and tap "Leave the test environment".

Google's entries hold 500 characters each, so the same in fewer words. The password stands in their text, in quotation marks, and the form's own Password field stays empty: the bank asks for none (the maintainer, 2026-12-29). Its place in Apple's notes is the maintainer's.

- **Apple may read the lock as a demo mode** (guideline 2.1(a)), which wants its approval before a submission. Asking is the maintainer's (#560).
- **Production's JavaScript meets staging's API.** A reviewer's phone runs the tag's JavaScript against `main`'s API (ADR-081, Consequences). A merge that removes, renames or retypes what the production build reads, or adds a value to an enum it reads, breaks the review while staging's own build, updated with the merge, still works. So the walk of step 3 is on the production build, before sending and again after any change of a contract on `main` while a review runs.
- **Tries are counted.** Production allows ten a minute from an address, and past them the app says "Too many tries. Wait a minute and try again."

## While a review runs

- **The two people are the reviewers'.** Nobody of the team signs in as `DEMOUSER4` or `DEMOUSER1`, on any build: a decision made as Sanna or as Onni is what the reviewer finds. The other test users are the team's and the testers' to explore (`DEMOUSER3`, OP, Aktia, Säästöpankki, the Mobiilivarmenne emulator), and `DEMOUSER2` is theirs to sign up as, once between two resets; what they like or write may reach a reviewer's person only as a card, a like or a match would reach anybody, and the night undoes it.
- **No reset by hand, and no demo on staging**, beyond the nightly reset the notes announce (`demo-reset.yml`'s dispatch, `demo-population`, `demo-stories`).
- **A merge to `main` reaches the reviewer.** Staging's API follows `main` (ADR-070), and the store build takes the `staging` channel's JavaScript when it starts (ADR-004). A merge that breaks the sign-in or the first screens on staging breaks the review; a native change does not reach the build, which then keeps its last JavaScript against the newer API. A production build's reviewer has production's JavaScript against that newer API all the time (The production build).
- **The broker's test bank is not ours.** If it is down, so is the way in: `docs/vendors/telia.md`.

## If a reviewer cannot get in

A refusal comes to the Account Holder by mail and shows in App Store Connect (App Review) or in Play Console (Publishing overview, and the Inbox).

1. Steps 1 to 5 of Before sending, again: staging, the links, the reset, the walk on the store's build, the log.
2. The log around the reviewer's hour: `aws logs tail /kuutti/staging/api --since 6h --filter-pattern '"attestation_refused"'`, and the 4xx and 5xx of the sign-in routes (`docs/runbooks/alerts.md`).
3. Fix what is ours, on `main`. A wrong text in the notes or the steps is changed in the record.
4. Apple: reply in App Review with what changed, and submit again. A refusal under 4.3(b) is not a way-in problem: #374 has the plan. Google: change the page and send the change for review.

## After the verdict

- **Apple approves:** the version reads Pending Developer Release, and stays there. A staging build is never released; the release submission carries the production build (#193).
- **Google approves:** the changes wait under "Changes ready to publish" while managed publishing is on. Publishing is the maintainer's click, which takes every change waiting there (`docs/vendors/google-play.md`, The closed test), and reaches the closed test's testers alone.

## History

- **2026-11-18.** The first submissions of Kumpa. Google approved the closed test the same day; nobody of the team watched its reviewers sign in. Apple's version 0.127.0 (build 4) went in that afternoon. The walk of step 4 by a stranger, on each store's build, has not been done yet (#560).
- **2026-12-09.** Google's second review: the closed test's release 3 (version code 3, `main` at #797), the listing's eight screenshots, three of them labelled as made with AI, and Sign in details reworded to the steps above. Sent in the morning and approved the same morning; they wait for the maintainer's publishing. Nobody of the team has opened release 3 from Play yet.
- **2026-12-23.** The lock for a production build is built (#560, ADR-081), and on Android the bank's page opens inside the app (ADR-080, amended). No environment holds a review password and no build names the test environment yet, so the reviewed build is still the staging build.
- **2026-12-29.** The first production build goes to Google's review: version code 9 (0.163.0) on the closed test, with the lock and Google's password in both entries of Sign in details and voice recordings in the Data safety answers. Both APIs take the two stores' passwords and refuse a wrong one. Google approved it by the next morning, and it was published to the closed test's testers on 2026-12-30, with the Data safety answers and the listing in Finnish and Swedish. The walk of the lock on the store's own build has not been done. iPhone build 14, from the same commit, is on TestFlight for the team and not with App Review.
