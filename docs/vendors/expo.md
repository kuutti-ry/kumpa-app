# Expo (650 Industries, Inc.)

What Expo is to Kuutti, and what it receives. Expo builds the app (EAS Build), delivers its JavaScript updates (EAS Update, ADR-004) and, since #102, carries its pushes (ADR-055). The project is `kuutti` under the account `kuutti` (`apps/mobile/app.json`, `owner` and `extra.eas.projectId`); the maintainer acts through the admin member `superseacat`, CI through a robot user's `EXPO_TOKEN`. No credentials in this file.

## The push service

The API sends each push to `https://exp.host/--/api/v2/push/send` (`apps/api/src/lib/push.ts`), up to a hundred a request; Expo hands each to Apple's push service (APNs) or Google's (FCM), which wake the phone. Expo's documentation of the service: https://docs.expo.dev/push-notifications/sending-notifications/.

### What Expo receives, per push

| What | Why |
|---|---|
| The Expo push token of one installation of the app | where the push goes; the token names an installation to Expo, Apple and Google, nothing about the person to them |
| One line of the app's own words, in the device's language: "You have a new message" or "You have a new match" | what the phone shows |
| `data`: the kind alone (`message` or `match`), never the conversation, whose one id on both people's phones would pair them | where the app goes on a tap |
| `collapseId` and `tag`: the kind | so a later push replaces an earlier one of its kind |
| `ttl`: seconds until the quiet hours begin or the Finnish day ends, whichever is sooner | so a phone that was off is not told in the night or days later |
| `channelId` `default`, a priority, `sound: "default"` | how the phone shows it |
| When, and the API's address on the network | as for any request |

And from the phone: at each start of the app while it may notify, and on a return to the front when a registration is owed, the app asks Expo for its push token (`getExpoPushTokenAsync`), which shows Expo the phone's address and the app's installation. A return with nothing owed asks nothing. On Android the token starts at Google: Firebase's messaging library in the build registers the installation with the association's Firebase project, and Expo makes its token from Google's (What Google's Firebase receives and keeps, below).

Never a message's text, a name, an account's id or anything of a profile; `apps/api/src/notifications/push.test.ts` fails on a payload that carries one. Apple and Google receive the same through Expo.

### What Expo keeps

- **Its policy** (https://expo.dev/privacy, "Last updated October 21st 2025") says Expo "may collect the end-users' push tokens", keeps information "only for so long as reasonably necessary", and that users outside the United States consent to transfer there. It says nothing of a push's content, its tickets or how long they are kept.
- **Receipts** are cleared after 24 hours (the push documentation above).
- **Its subprocessors** (https://expo.dev/privacy/subprocessors, "Last updated October 19, 2026") name Apple and Google, both in the United States, for push notifications.
- **Not found:** a data processing agreement, and where the push service runs. The association asks Expo for both before the app opens to people outside the team; until then the privacy policy says "Not stated by Expo in what the association has", as it does for updates.

### What Google's Firebase receives and keeps, on Android

Android's pushes need a Firebase project of the association's own (step 2 below), so for them Google is the association's processor as well as Expo's.

- **From the phone, when the app asks for its token**: the phone's address and what Firebase's library sends to register one installation of the app, first its Firebase installation ID, an identifier Firebase makes for that installation and the one piece of a person's data its privacy page names for Cloud Messaging; Google answers with the registration token Expo's is made from. Never at the first start and never before the phone lets Kumpa notify: Firebase would register every installation as the app starts, and the manifest switches that off (`apps/mobile/plugins/withNoFirebaseAutoInit.js`), so the registration is made by the app's own asking (ADR-055 §9). Nothing about the person or the account goes with it.
- **Per push**: what Expo hands on, the table above.
- **Its terms** (https://firebase.google.com/terms, "Terms last modified: December 4, 2026") put Cloud Messaging under Google's APIs terms and the Firebase Data Processing and Security Terms (https://firebase.google.com/terms/data-processing-terms, of August 21, 2024), in which Google is the processor, may process the data in any country where it or its subprocessors have facilities, and relies on the standard contractual clauses and its Data Privacy Framework certification for a transfer.
- **What it keeps** (https://firebase.google.com/support/privacy, "Last modified: November 16, 2026"; https://firebase.google.com/docs/projects/manage-installations): an installation's ID until it is deleted, which Google does by itself once an installation has been unused for 270 days; a deleted one leaves Google's systems within 180 days. Cloud Messaging runs on Google's global infrastructure, not in one country. A sign-out the API never took has Google drop the phone's token (ADR-055 §9).
- **Nothing else of Firebase is on**: the project holds the Android app and no Analytics, Crashlytics, database or sign-in, and the build holds no analytics library (`.claude/rules/mobile.md`).

### What the association sets up, the maintainer's

1. **Apple**: an APNs key (`.p8`) of the Apple team that holds `fi.kumpa`, the association's Kuutti ry (ADR-063 §4, §7), attached on EAS with `eas credentials` to `fi.kumpa`: the team's key that served `fi.kuutti.app` serves it too. Without it no push reaches an iPhone.
2. **Google**: a Firebase project with the Android app `fi.kumpa`, which is another app to Firebase than `fi.kuutti.app` was, its FCM V1 service account key uploaded to EAS (`eas credentials`, Android, "Google Service Account Key For FCM V1"), and the project's `google-services.json` in the native build (`android.googleServicesFile` in `app.json`). Without the file an Android phone gets no Expo push token at all (the app logs the failure and tries again at its next start); the file names the Firebase project and is public by design, but adding it moves the fingerprint, so it belongs in the same native change as `expo-notifications` or costs one more build. Without the key no push reaches an Android phone; `MismatchSenderId` in a receipt means the key and the file are of different projects.
3. **Enhanced push security** in EAS (project settings), after step 4: Expo then refuses a push without the project's access token, so a token that leaked cannot be sent to by anybody but the API.
4. **The access token**, of an Expo robot made for this alone, never CI's (`EXPO_TOKEN`, which can publish updates), with the least role Expo lets send under push security, as the SecureString `/kuutti/<env>/expo-access-token` in each environment, made with the CLI and never a resource (ADR-001, `infra/README.md`); the API reads it as `EXPO_ACCESS_TOKEN` at boot and logs only whether it has one. Rotated by putting a new value and restarting the API.

`push` is `expo` in staging's configuration (`infra/envs/staging/main.tf`), so staging sends. Production has no `push` yet and sends nothing: it gets `expo` in the same change as its access token, with enhanced push security on, so that nobody holding a stored token can send to its people's phones. A development machine logs instead (`PUSH=log`), and `PUSH=expo` there sends for real to a dev client's token.

### When something goes wrong

- A ticket or receipt with `DeviceNotRegistered` deletes the token: the app was removed, or the phone no longer lets Kuutti notify. The app registers again at its next start if it may.
- `InvalidCredentials` (a receipt): the APNs key or the FCM key in EAS is wrong or gone; step 1 or 2 again.
- `MessageRateExceeded`, a 429 or a 5xx: nothing is retried (ADR-055 Open 4); the push is lost and the app shows everything when it opens. The API logs the code alone, never a token, and spaces its requests 200 ms apart, under Expo's 600 a second.
- `PUSH_TOO_MANY_EXPERIENCE_IDS`: a token of another Expo project was in the request (a build of another project, or one registered by hand). The API deletes the tokens of the smaller projects and sends the rest again.
- `UNAUTHORIZED` for every push: enhanced push security is on and the environment has no access token, or a wrong one.

## EAS Build and EAS Update

The app's native builds and its updates: ADR-004 (what guards the update path), `apps/mobile/eas.json`, `docs/architecture/delivery.md`. At every start the app asks Expo's update service whether there is a newer version, which shows Expo the phone's address; the app sends nothing about the account there (the privacy policy, sections 6 and 7).
