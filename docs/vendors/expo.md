# Expo (650 Industries, Inc.)

What Expo is to Kuutti, and what it receives. Expo builds the app (EAS Build), delivers its JavaScript updates (EAS Update, ADR-004) and, since #102, carries its pushes (ADR-055). The project is `kuutti` under the account `kuutti` (`apps/mobile/app.json`, `owner` and `extra.eas.projectId`); the maintainer acts through an Admin login of their own, never the owner's, CI through a robot user's `EXPO_TOKEN`. No credentials in this file.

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
- **Nothing else of Firebase is set up**: the project holds the Android app alone, Google Analytics was declined when Firebase was added, no Crashlytics, database or sign-in is configured, and the build holds no analytics library (`.claude/rules/mobile.md`).

### What the association sets up, the maintainer's

1. **Apple**: an APNs key (`.p8`) of the Apple team that holds `fi.kumpa`, the association's Kuutti ry (ADR-063 §4, §7), attached on EAS with `eas credentials` to `fi.kumpa`: the team's key that served `fi.kuutti.app` serves it too. Without it no push reaches an iPhone.
2. **Google**: a Firebase project of the association's own, its file in the build, and its key at EAS.
   - **The project** is `kumpa-app` (number 573104944464), in the association's Google Cloud organisation beside `kuutti-play` (`docs/vendors/google-play.md`), on Firebase's free plan with no billing account, made on 2026-12-24 on the maintainer's word of that day. It holds the Android app `fi.kumpa` (`1:573104944464:android:33b43a97371aa788c3e855`), which is another app to Firebase than `fi.kuutti.app` would have been, and nothing else. As the owner login, `<org>` being the organisation's id:
     ```sh
     gcloud projects create kumpa-app --organization=<org> --name=Kumpa
     gcloud services enable firebase.googleapis.com --project=kumpa-app
     ```
     Firebase itself was added in its console (console.firebase.google.com, Get started, Add Firebase to Google Cloud project), with Google Analytics switched off at its step: Firebase's API answers 403 to `projects/kumpa-app:addFirebase` for a login that has not accepted Firebase's terms, and only the console asks for them. The API did the rest, with the login's token (`gcloud auth print-access-token`, never printed) and the header `x-goog-user-project: kumpa-app`: `POST https://firebase.googleapis.com/v1beta1/projects/kumpa-app/androidApps` with `{"packageName":"fi.kumpa","displayName":"Kumpa"}` made the app, and `GET …/androidApps/<app id>/config` answers the file, base64. Firebase made two things in the project by itself that Kumpa does not use: a browser API key, which is in no file, and the service account `firebase-adminsdk-fbsvc`, of which nobody has made a key.
   - **The file** is `apps/mobile/google-services.json`, named by `android.googleServicesFile` in `app.json`: every Android build carries it, and without it an Android phone gets no Expo push token at all (the app reports the failed fetch and tries again at its next start). It is public by design: it names the project and the app, and its API key only says which project a phone registers with. That key, "Android key (auto created by Firebase)", is held to the two services a registration uses, `fcmregistrations.googleapis.com` and `firebaseinstallations.googleapis.com`, in place of the twenty-seven Firebase gave it (`gcloud services api-keys update <key id> --project=kumpa-app --api-target=service=<one> --api-target=service=<other>`). It carries no restriction by signing certificate, which would need EAS's certificate and Play's both (ADR-057, Consequences) and refuses a registration with `403 PERMISSION_DENIED` where one is missing. `plugins/withNoFirebaseAutoInit.test.js` holds the file to the app's package. The file moved Android's fingerprint and left the iPhone's; the plugin beside it moved both.
   - **The key** that lets Expo send is the JSON key of the service account `expo-push` of the project, which may only send messages: its one role on the project is Firebase Cloud Messaging API Admin, the one Expo's documentation names (https://docs.expo.dev/push-notifications/fcm-credentials/, of November 02, 2026). It was made on 2026-12-24, on the maintainer's word of that day, and lives in EAS's credentials of `fi.kumpa` as the FCM V1 key, with no copy anywhere else. One run did it: the organisation's ban on service account keys lifted for this project alone (`docs/vendors/google-play.md`, step 4; a project's own `gcloud org-policies` command needs `orgpolicy.googleapis.com` enabled on it), the key made into a temporary folder, uploaded and assigned, the file deleted and the ban put back, about a minute in all.
     ```sh
     gcloud iam service-accounts create expo-push --project=kumpa-app --display-name="Expo push to Android"
     gcloud projects add-iam-policy-binding kumpa-app --condition=None \
       --member=serviceAccount:expo-push@kumpa-app.iam.gserviceaccount.com --role=roles/firebasecloudmessaging.admin
     # with the ban lifted, outside the checkout, since eas credentials offers the JSON files it finds in the project's directory:
     gcloud iam service-accounts keys create <a temporary folder>/expo-push.json --iam-account=expo-push@kumpa-app.iam.gserviceaccount.com
     ```
     The upload is `eas credentials -p android` in `apps/mobile`, as the admin member: a build profile, Google Service Account, Manage your Google Service Account Key for Push Notifications (FCM V1), Set up a Google Service Account Key for Push Notifications (FCM V1), Upload a new service account key (never the existing one, which is Play's), and the file's path. On 2026-12-24 it went without the menus, through the two calls of eas-cli's own code that the menus end in (`createGoogleServiceAccountKeyAsync`, then `updateAndroidAppCredentialsAsync` with the key as the FCM V1 one), under the member's session. Read back afterwards: EAS names `expo-push`'s key for FCM V1 and still Play's for submissions, `gcloud iam service-accounts keys list` shows the one key, no file of it is left, and the ban reads enforced for the project. `MismatchSenderId` in a receipt means the key and the file are of different projects. Replacing it: `docs/runbooks/rotation.md`, section 20.
3. **Enhanced push security** in EAS (project settings), after step 4: Expo then refuses a push without the project's access token, so a token that leaked cannot be sent to by anybody but the API. On since 2026-12-24, switched once staging had restarted with its access token: Expo refuses a send that carries none (`UNAUTHORIZED`, 403) and gives a ticket to one that carries the API's, both tried that day with a made-up device token that no phone holds.
4. **The access token**, of an Expo robot made for this alone, never CI's (`EXPO_TOKEN`, which can publish updates): the robot `push` of the organisation, with the Viewer role, the least there is, which Expo accepts for a send under push security. With that token Expo shows the project's name and settings and refuses its credentials and its environment variables (read on 2026-12-24). Staging and production are one Expo project, so one token serves both: the same value is the SecureString `/kuutti/<env>/expo-access-token` in each environment, made on 2026-12-24 and written with the CLI in the same run, never a resource (ADR-001, `infra/README.md`), with no copy anywhere else, so a lost one is replaced. The API reads it as `EXPO_ACCESS_TOKEN` at boot and logs only whether it has one. Replacing it is `docs/runbooks/rotation.md`, section 19.

`push` is `expo` in staging's configuration (`infra/envs/staging/main.tf`), so staging sends. Production's (`infra/envs/prod/main.tf`) has it since 2026-12-24, written by the next tag's apply and read at the deploy after it. It came only with the access token in place and enhanced push security on, so that nobody holding a stored token can send to its people's phones; a production API with `push` and no access token refuses to start. A development machine logs instead (`PUSH=log`), and `PUSH=expo` there sends for real to a dev client's token.

### When something goes wrong

- A ticket or receipt with `DeviceNotRegistered` deletes the token: the app was removed, or the phone no longer lets Kuutti notify. The app registers again at its next start if it may.
- `InvalidCredentials` (a receipt): the APNs key or the FCM key in EAS is wrong or gone; step 1 or 2 again.
- An Android phone that allows notifications and gets no token: its build is older than the Firebase file (#184), or the file's API key no longer reaches the two services of step 2.
- `MessageRateExceeded`, a 429 or a 5xx: nothing is retried (ADR-055 Open 4); the push is lost and the app shows everything when it opens. The API logs the code alone, never a token, and spaces its requests 200 ms apart, under Expo's 600 a second.
- `PUSH_TOO_MANY_EXPERIENCE_IDS`: a token of another Expo project was in the request (a build of another project, or one registered by hand). The API deletes the tokens of the smaller projects and sends the rest again.
- `UNAUTHORIZED` (403) for every push: the request carried no access token, which enhanced push security asks for. `AUTHENTICATION_ERROR` (401): it carried a value Expo does not know as a token. Either way the API logs `push not sent` with that reason; the token is `docs/runbooks/rotation.md`, section 19.

## EAS Build and EAS Update

The app's native builds and its updates: ADR-004 (what guards the update path), `apps/mobile/eas.json`, `docs/architecture/delivery.md`. At every start the app asks Expo's update service whether there is a newer version, which shows Expo the phone's address; the app sends nothing about the account there (the privacy policy, sections 6 and 7). Production's builds that carry our root certificate ask our own address instead (ADR-088), so Expo no longer sees those phones at a start; the privacy policy's sentence changes with the first such build in the stores.
