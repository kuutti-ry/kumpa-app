# @kuutti/signed-updates

Production's app updates, signed by us and served from our own bucket (#906, [ADR-088](../../docs/adr/088-production-updates-are-signed-and-ours.md)). It turns an export of the app into the signed files the bucket holds, publishes an earlier update again, and asks for one the way a phone does. It uses Node's own modules only, because the job that holds the signing key installs nothing.

| file | what |
|---|---|
| `src/update.ts` | the export as the bucket's files, and an earlier update signed again |
| `src/manifest.ts` | what must be true of a manifest before it is signed, and after it comes back |
| `src/signature.ts` | the two certificates, the signature, the days the signer has left |
| `src/multipart.ts` | the one file format phones take a stored signature from |
| `src/phone.ts` | the check after each upload |
| `src/cli.ts`, `src/main.ts` | the commands `deploy.yml` and `updates-rollback.yml` run |
| `test/whole-way.test.ts` | the whole path on one computer: export, signing, CI's upload script, the edge's function, the phone's request |
| `test/root.test.ts` | the root certificate in the repository, once it is there: read before any store build holds it |
| `test/trial.ts` | a server for the trial below; `test/trial.test.ts` asks for the trial after an upgrade |

The rest of the path: `apps/mobile/app.config.ts` and `plugins/withSignerCertificate.js` (the app's side), `apps/mobile/scripts/export-update.sh`, `infra/modules/updates`, `infra/scripts/updates-keys.sh` (the keys).

## The trial, at each Expo upgrade

The tests hold our half to what the update library's code asked for when it was written. Only a release build says whether the library still does, so an upgrade of `expo-updates` gets one on each platform. It needs no account and no real key.

Last run with `expo-updates` 57.0.29, on 30/12/2026, on both platforms. An upgrade writes its own version and day here once its trial has passed; until then `test/trial.test.ts` is red.

Work in a second checkout, so that the trial's certificate is never committed. In it:

1. Start the server. It makes keys for the trial and keeps them in the folder, since the app is built with their root.

   ```sh
   node packages/signed-updates/test/trial.ts <folder>
   cp <folder>/ours/kuutti-updates-root.crt apps/mobile/updates-root.crt
   ```

2. Set the variables of the build and of the exports, the same for all: `UPDATES_URL=http://localhost:8099/manifest`, `EXPO_PUBLIC_API_URL` with an `https` address, `EXPO_NO_DOTENV=1`, `SENTRY_DISABLE_AUTO_UPLOAD=true`. For Android, `app.json` needs `usesCleartextTraffic` in `expo-build-properties`, for the trial alone.
3. Show on the first screen which bundle runs, `Updates.channel`, `Updates.updateId`, and what `Updates.checkForUpdateAsync()` and `fetchUpdateAsync()` say.
4. Export two updates that can be told apart: `apps/mobile/scripts/export-update.sh <export>`, change the text, once more. `runtime.json` has their runtime versions.
5. `npx expo prebuild`, then a release build for a simulator and for an emulator. Give Gradle the export's runtime version as `EXPO_UPDATES_FINGERPRINT_OVERRIDE`, as EAS does: a local build writes into the packages it hashes and gets another. Then `adb reverse tcp:8099 tcp:8099`.
6. Tell the server what to give, and open each app twice each time:

   ```sh
   curl 'localhost:8099/be?what=nothing&from=<export>'
   ```

   | `what` | the app |
   |---|---|
   | `nothing` (nothing is wrong), `new-signer` | fetches it, and runs it at the next start |
   | `unsigned`, `no-chain`, `other-key`, `expired-signer`, `changed-manifest`, `changed-file` | says why it refuses, and goes on with what it had |

**Read the server's lines too.** A refusal counts only where the server answered 200: with another runtime version the app is given a 403, and looks just as if it had refused.
