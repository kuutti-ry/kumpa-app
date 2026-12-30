# Context

<!-- draws
apps/api/src/lib/ssm.ts
apps/api/src/lib/s3.ts
apps/api/src/lib/mail.ts
apps/api/src/lib/mail-feedback.ts
apps/api/src/lib/push.ts
apps/api/src/lib/sentry.ts
apps/api/src/identity/oidc-broker.ts
apps/api/src/identity/legal-versions.ts
apps/api/src/media/wiring.ts
apps/mobile/app.json
apps/mobile/eas.json
apps/mobile/src/lib/api-url.ts
apps/mobile/src/lib/build.ts
apps/mobile/src/lib/sentry.ts
packages/i18n/src/legal.ts
infra/bootstrap/
infra/envs/prod/waitlist.tf
-->

Who uses Kuutti, and which outside services it depends on: the direction of every call and what travels on it. It is for a contributor or a reviewer who wants the whole picture before reading the code or `infra/`. Parts 1 and 2 show staging. Part 3 includes production deployments. Production uses Telia's production client and serves photos from its media cutover on ([Deployment](deployment.md), part 5). Outside AWS, Kuutti has six vendors: Expo, GitHub, Telia, Sentry and, for the app's store builds, Google Play and Apple's App Store Connect. This view draws ADR-001, ADR-004, ADR-005, ADR-006, ADR-014, ADR-016, ADR-017, ADR-018, ADR-025, ADR-031, ADR-032, ADR-041, ADR-043, ADR-052, ADR-055, ADR-056, ADR-057, ADR-062, ADR-063, ADR-072, ADR-079 and ADR-084.

## Part 1: the people and what their devices reach

```mermaid
flowchart TB
  accTitle: Context, part 1: the people and what their devices reach
  accDescr: A person uses the phone app and a moderator uses the admin panel in a browser. Both reach the API through CloudFront, and both log in at their bank through Telia Tunnistus, which sends the browser back to the API. The app takes its JavaScript from Expo's EAS Update, reports errors and the running JavaScript version and commit to Sentry and opens the legal texts through the API, which sends the browser on to the website; the API reads from the website which versions of them are in force. The API sends its pushes to Expo's push service, which delivers them to the app through Apple's or Google's push service; the app asks them for its push token once the phone lets it notify. An iPhone asks Apple to certify the app at sign-in, and Apple and Google read from the API which links are the app's.
  subgraph people["The people"]
    n1["A person, with the phone app"]
    n2["A moderator, with the admin panel in a browser"]
  end
  subgraph kuutti["Kuutti"]
    n3["The phone app: iOS and Android, built with Expo"]
    n4["The admin panel: static files in a browser"]
    n5["The API: one Node process on the staging box"]
  end
  subgraph outside["Outside services"]
    n6["CloudFront: two distributions, the API's and the panel's"]
    n7["Telia Tunnistus: the bank login"]
    n8["Expo EAS Update: the app's JavaScript"]
    n9["Sentry, EU region: error reports"]
    n10["The website kumpa.fi, also at kuutti.app, on Amplify Hosting, its own repository"]
    n11["Expo push, then Apple's APNs or Google's FCM: the pushes"]
    n12["Apple and Google, for the app itself: App Attest on an iPhone, the links that are the app's, Play's word on an install"]
  end
  n1 -->|"uses"| n3
  n2 -->|"uses"| n4
  n1 -->|"logs in at their bank"| n7
  n2 -->|"logs in at their bank"| n7
  n3 -->|"API calls and the chat socket over HTTPS, photos by signed URL"| n6
  n4 -->|"loads the panel's files, then calls the API"| n6
  n6 -->|"forwards everything but photos to the box"| n5
  n5 -->|"discovery, keys, and the code exchanged for an ID token"| n7
  n7 -->|"sends the browser back to the API with a code"| n5
  n3 -->|"checks for an update at each start"| n8
  n3 -->|"errors with the app version and commit, when a DSN is set"| n9
  n5 -->|"errors, when a DSN is set"| n9
  n5 -->|"sends the browser on to a legal text, from /legal/terms or /legal/privacy"| n10
  n5 -->|"reads which versions of the terms and the privacy notice are in force, every five minutes"| n10
  n5 -->|"a push: one line of the app's words and what it is about, never a text or a name"| n11
  n11 -->|"wakes the phone with it"| n3
  n3 -->|"asks for its push token, once the phone lets Kumpa notify"| n11
  n3 -->|"an iPhone's key for Apple to attest at sign-in, and on Android a question to Play about the install"| n12
  n12 -->|"read the two files that say which links are the app's"| n6
```

### Steps

1. A person: an adult whom the bank has verified. They use the phone app and nothing else; there is no web surface for the product (rule 8).
2. A moderator: a member of staff whose bank identity holds a role. They use the admin panel in a browser and sign in through the bank, as the app does; the panel's login starts at the API and returns to the panel.
3. The phone app: Expo SDK 57 for iOS and Android. A release build talks to the API over HTTPS only, at the address its EAS profile gives it. A build may name a second address, the test environment's, and the reviewers' password turns one phone to it (ADR-081): a store's production build so turned is one more phone app in front of this API, with production's JavaScript, and its error reports carry the tag `review`. No build names one yet.
4. The admin panel: a Vite and React build, served as static files from S3 behind CloudFront at `admin.staging.kumpa.fi`. It talks to the staging API and to nothing else: its content security policy names that one origin.
5. The API: Hono on Node, one process that serves HTTP, the WebSocket and the nightly jobs. It runs in a container on the staging box ([Deployment](deployment.md), part 2).
6. CloudFront: two distributions. The API's, on `api.staging.kumpa.fi`, sends every request to the box except `/media/*`, which it serves from the private media bucket only for a URL the API signed (fifteen minutes, or up to twenty for a photo sent in a conversation). The panel's, on `admin.staging.kumpa.fi`, serves the panel's files from its own bucket. Dokploy's control plane on `dokploy.staging.kumpa.fi` passes through the API's distribution too, which forwards its Host to the box (#198). In front of all of it a web ACL refuses an address past 2,000 requests in five minutes, signed photos and the two sign-in starts not counted, before the box sees them (#41, ADR-067). No host answers under `kuutti.app` any more (#703, ADR-072 §8).
7. Telia Tunnistus: the broker of Finnish bank IDs; staging uses Telia's pre-production bed and its test persons. The API reads Telia's discovery document and keys at boot. A sign-in sends the browser to Telia, the person logs in at their bank every time, and Telia sends the browser back to the API's callback with a code. The API exchanges the code with a signed client assertion and decrypts the ID token. A developer's machine uses the mock bank ([Deployment](deployment.md), part 1).
8. Expo EAS Update: the app's JavaScript bundle. The app checks for an update at each start, on the channel its build names: `staging` for the development and preview builds and for the staging build that Google Play's internal testing track carries, `production` for the production build. Updates are not code-signed (ADR-004). Production's own signed ones, from Kuutti's bucket, are built and wait for a store build that carries the root certificate (ADR-088, #906).
9. Sentry receives error reports in its EU data region. The API disables every category of data the SDK would collect by itself. Each reports errors only when its DSN is set (`sentry-dsn` for the API, `EXPO_PUBLIC_SENTRY_DSN` for the app). The app names the release with the counted version and git commit of the JavaScript running on the phone, including an EAS Update (#201).
10. The website `kumpa.fi`, also served at `kuutti.app`, on AWS Amplify Hosting, built from its own repository `kuutti-ry/kumpa-app-site`. The full legal texts are there. The app opens the API's `/legal/terms` or `/legal/privacy` in a browser inside the app, Safari's sheet on an iPhone and a tab of the phone's own browser on Android (ADR-080), and the API answers with a redirect to the site's page (#208, ADR-010 §21), so the site can move without a build of the app. The API also reads the site's public `/legal/versions.json`, at its start and every five minutes, with no credential and nothing about anybody in the request: the versions there are the ones a person agrees to (#911, ADR-010 §26). While the site cannot be read, the last ones stand and no request waits. The site never calls the API but for the status panel ([Deployment](deployment.md), step 69), and the API's browser allowlist on staging names the panel's two origins, `kuutti.app`'s and `kumpa.fi`'s, and nothing else.
11. Push through Expo (#102, ADR-055): the API sends each push to Expo's push service over HTTPS, at most a hundred a request, and Expo hands it to Apple's APNs or Google's FCM, which wake the phone. A push carries the device's token, one line of the app's own words in the device's language (a new message, a new match) and its kind, never a message's text, a name, an account or the conversation, whose id would pair the two phones for the vendors. Once the phone lets Kuutti notify, the app asks for its token, from Expo and, beneath it, from Apple or from Google's Firebase, whose project an Android build names (`google-services.json`, #184) and which registers a phone at that asking and never as the app starts, and registers it with the API (`PUT /push-token`); the API sends where the parameter `push` says `expo`, as on staging, and reads receipts back once, fifteen minutes later, to forget tokens Apple or Google no longer know. What Expo receives and keeps: `docs/vendors/expo.md`.
12. Apple and Google, for the app itself; three things, none of them a call the API makes. App Attest (ADR-069, #580): at sign-in an iPhone asks Apple to attest a key it made, over the one-time code, and the API verifies Apple's answer against Apple's root without calling Apple. A build holds the module and the entitlement since #184's native batch; no environment requires an attestation yet, and Android has nothing of the kind. The verified links (ADR-074): Apple's CDN and Google read the API's two well-known files, each served only where its parameter is set, which say that links to `/auth/return` and under `/i/` are the app's; a build claims them on the API's `kumpa.fi` hosts, so that a phone hands them to the app alone. Play's install referrer: on Android the app asks Play, once, what its install came with, which is an invitation's code when the install came from one's link. Screenshots are never noticed, so no service stands for them (ADR-056 §4).

## Part 2: the API and the AWS services it calls

```mermaid
flowchart TB
  accTitle: Context, part 2: the API and the AWS services it calls
  accDescr: The API reads its configuration and secrets from SSM Parameter Store, keeps its data in RDS PostgreSQL, writes photos and voice answers to the media bucket, asks Rekognition to check photos and Transcribe to turn a voice answer into words. CloudFront reads the media bucket and the panel's bucket. Every container's logs go to CloudWatch, whose alarms mail through SNS, and Route 53 probes the API from outside. SES sends codes, announcements, sanction statements, opt-in reminders and the mail to staff. EventBridge and SQS return permanent bounces and complaints to the API by address hash.
  subgraph kuutti2["Kuutti"]
    n13["The API, in a container on the EC2 box"]
  end
  subgraph aws["AWS, one account, eu-central-1"]
    n14["SSM Parameter Store: /kuutti/staging/"]
    n15["RDS PostgreSQL: the database"]
    n16["S3, the media bucket: media/"]
    n17["CloudFront, the API's distribution"]
    n18["S3, the panel's bucket"]
    n19["CloudFront, the panel's distribution"]
    n20["Rekognition and Transcribe: the checks of photos and of voice answers"]
    n21["SES for codes, announcements, sanctions, opt-in reminders and the mail to staff"]
    n22["CloudWatch: logs, metrics and alarms"]
    n23["SNS: alert mail"]
    n24["Route 53: DNS and the outside health probe"]
  end
  n13 -->|"reads every parameter under its prefix at boot"| n14
  n13 -->|"SQL over TLS"| n15
  n13 -->|"writes and removes photo variants"| n16
  n17 -->|"reads media/ for a validly signed URL"| n16
  n19 -->|"reads the panel's files"| n18
  n13 -->|"a photo's bytes, for labels and faces"| n20
  n13 -->|"one recipient, message and address hash from noreply@kumpa.fi"| n21
  n21 -->|"permanent bounces and complaints via EventBridge and SQS"| n13
  n13 -->|"every container's log lines"| n22
  n22 -->|"an alarm"| n23
  n24 -->|"asks /health every 30 seconds"| n13
  n24 -->|"the probe's status"| n22
  classDef notbuilt stroke-dasharray: 5 5
```

### Steps

13. The API, in a container on the staging box, an EC2 instance. Its credentials are the instance role's, through the instance metadata; no static AWS key exists anywhere.
14. SSM Parameter Store: at boot the API rejects credentials in the container environment, then loads and decrypts the parameters under `/kuutti/staging/` into memory (#809). The non-secret ones (the database's address, `moderation`, `mail`, `push`, the bank's issuer and client) are written by `infra/envs/staging`; the secrets (the hetu HMAC key, the two Telia keys, the CloudFront signing key, the origin secret of ADR-066, the database passwords, and Expo's access token, which Expo asks of every push since EAS's enhanced push security went on, 2026-12-24) are made by hand and never appear in code or state. The instance role reaches its own prefix and is explicitly denied every other. The bootstrap supplies the non-secret `mail-feedback-queue-url` after the feedback route is in place.
15. RDS PostgreSQL: the API connects over TLS with full verification, as its own role `kuutti_app`. Only the box's security group reaches port 5432.
16. S3, the private media bucket: the API writes each photo's variants under `media/` and removes them on erasure; versioning is off, so an erased photo is gone.
17. CloudFront, the API's distribution: it reads `media/` through origin access control, and only for a URL whose signature checks out against the key group. The API signs each URL itself with the private key from SSM; it never calls CloudFront.
18. S3, the panel's private bucket: `main`'s build at its root, written by CI ([Delivery](delivery.md)); Saiga's faces under `fonts/`, which the maintainer uploads by hand (38).
19. CloudFront, the panel's distribution: the only reader of the panel's bucket. It adds the panel's security headers to every answer and answers a page's path with `index.html`.
20. Rekognition and Transcribe. Rekognition: three detect calls (moderation labels, faces, labels), on when the parameter `moderation` says `rekognition`, as it does on staging. The photo's bytes travel in the request and the call keeps nothing to answer it; since 2026-11-27 the organisation's AI services opt-out holds, so AWS may not keep them to improve its services (ADR-006 §1). Transcribe, under the same parameter and the same opt-out: a voice answer's samples travel over a stream, at the pace they were spoken, and the words come back over it; no job is made and nothing is stored there (ADR-086 §3). Without the parameter every photo and every voice answer waits for a person on the panel.
21. SES delivers codes to confirm addresses. A confirmed address can receive announcements while enabled, account decisions and one reminder on request (ADR-068 §5, ADR-073 §4, ADR-084). A member of staff gets counts of what waits in the panel, at the address given with their role (ADR-089). The API checks the environment’s suppression list before every send. An announcement and a reminder each carry their own one-click unsubscribe in the headers (RFC 8058). The recipient’s mail service posts to the API through CloudFront to turn off that choice alone. SES reports bounces and complaints through EventBridge. For permanent bounces and all complaints, EventBridge forwards only the kind and address hash to that environment’s SQS queue (see [Trust](trust.md#part-3-mail-and-delivery-feedback)). The sender has been `noreply@kumpa.fi` since 2026-12-24 (ADR-072 §7). Its identity, DKIM and MAIL FROM subdomain are in `infra/bootstrap`, applied on 2026-11-17; the address is a Google Workspace alias, and the older identity, `kuutti.app`, has retired (ADR-072 §8). AWS granted the account production access on 2026-12-24. Staging’s role still restricts recipients through the repository variable `MAIL_TESTERS`, `*@kuutti.app` since 2026-10-25.
22. CloudWatch: Docker on the box sends every container's log lines to `/kuutti/staging/api`, Dokploy's own included. Metric filters count the API's 5xx answers, photo refusals, Rekognition calls, failed nightly jobs, bank identifications (#471) and the API's refusals for its limits (#41). Alarms watch each of those counts but the Rekognition one, the instance's status check, the instance's and the database's CPU credits, the database's free storage, and the box's free memory, which the box itself pushes every minute (#77).
23. SNS: the topic `kuutti-staging-alerts` mails the address of the repository variable `ALERT_EMAIL`. The probe's alarm and the edge's, on the web ACL's refusals, have a topic of their own in us-east-1 with the same address, and the bootstrap's billing alarm and budget a third.
24. Route 53: the zone `kuutti.app`, adopted from the domain's registration, holds the website's and the Workspace's records. The health check asks `https://api.staging.kumpa.fi/health` every 30 seconds from three regions and wants the body to say the API is up; it is the one alarm that sees a stopped container. The zone `kumpa.fi`, adopted the same way, holds Google Workspace's mail records, a DMARC like the other's, a CAA that also admits Let's Encrypt, the records Amplify wrote for the website and every host of the two environments, `api`, `origin.api`, `admin` and staging's `dokploy`, with their certificates' validation records (#703, ADR-072). The zone `kunpa.fi`, of the misspelling registered at Zoner, is the one the bootstrap creates and does not adopt: it holds the records Amplify wrote to redirect the name to `kumpa.fi`, and records that say it has no mail (#726).

## Part 3: how code reaches the services

```mermaid
flowchart TB
  accTitle: Context, part 3: how code reaches the services
  accDescr: A contributor pushes to the repository on GitHub, which starts GitHub Actions. The workflows push the API image to GHCR, deploy it through Dokploy on the staging box, which pulls it, and exchange their OIDC token for an AWS role to plan and apply the infrastructure. The production server reads the approved digest from Parameter Store and pulls the image from GHCR. The workflows start native builds on EAS Build, publish JavaScript to EAS Update and upload source maps to Sentry. EAS Build, and the website's Amplify, fetch the typeface from the association's private fonts repository with a token of their own, which no workflow holds; the maintainer uploads the panel's copy by hand. A staging store build goes from EAS to Google Play's internal testing track, with a service account key that EAS holds, and to TestFlight's internal testing in App Store Connect, with an API key that EAS holds. The website deploys from its own repository through Amplify.
  subgraph people3["The people"]
    n25["A contributor or the maintainer"]
  end
  subgraph github["GitHub"]
    n26["The repository kuutti-ry/kumpa-app"]
    n27["GitHub Actions: the workflows"]
    n28["GHCR: the API image, a public package"]
    n37["kuutti-ry/kumpa-app-fonts, private: Saiga"]
  end
  subgraph aws3["AWS"]
    n29["STS: the plan role and an apply role per environment, by OIDC"]
    n30["Staging API on Dokploy"]
    n42["SSM image approval for automatic replacement (#741)"]
    n43["Production API behind Caddy in either zone (#741)"]
    n38["S3, the panel's bucket: fonts/"]
  end
  subgraph expo["Expo"]
    n31["EAS Build: the native apps"]
    n32["EAS Update: the JavaScript"]
  end
  n34["Sentry: the update's source maps"]
  n39["Google Play: the internal testing track"]
  n40["App Store Connect: TestFlight's internal testing"]
  subgraph site["The website"]
    n35["kuutti-ry/kumpa-app-site, its own repository"]
    n36["Amplify Hosting: kuutti.app and kumpa.fi"]
    n41["Production launch notification signup in Frankfurt (#53)"]
  end
  n25 -->|"pushes a branch, opens a pull request"| n26
  n26 -->|"every push and pull request"| n27
  n27 -->|"pushes the image, GITHUB_TOKEN"| n28
  n27 -->|"deploys through Dokploy's API, DOKPLOY_TOKEN"| n30
  n30 -->|"pulls the image, no credential"| n28
  n29 -->|"scoped deployment session"| n42
  n43 -->|"reads the approved digest"| n42
  n43 -->|"pulls that image"| n28
  n27 -->|"exchanges its OIDC token for a role"| n29
  n27 -->|"starts native builds, EXPO_TOKEN"| n31
  n27 -->|"publishes updates, EXPO_TOKEN"| n32
  n27 -->|"uploads source maps, SENTRY_AUTH_TOKEN"| n34
  n35 -->|"a push to its main deploys"| n36
  n36 -.->|"visitors submit the form to waitlist.kumpa.fi"| n41
  n27 -->|"reads /legal/versions.json"| n36
  n31 -->|"fetches Saiga before the install, FONTS_TOKEN, an EAS secret"| n37
  n36 -->|"fetches Saiga at build, FONTS_TOKEN, the site's own"| n37
  n25 -->|"the maintainer uploads Saiga by hand, pnpm fonts"| n38
  n31 -->|"submits a staging store build, with the service account key EAS holds"| n39
  n31 -->|"submits a staging store build, with the API key EAS holds"| n40
```

### Steps

25. A contributor or the maintainer: anyone with write access to the repository. A branch they push runs CI and deploys nothing; staging gets what a reviewed merge puts on `main` (ADR-070).
26. The repository `kuutti-ry/kumpa-app` on GitHub: `main` changes only through a reviewed pull request, squash-merged.
27. GitHub Actions: the workflows of [Delivery](delivery.md). No AWS credential exists in any secret: AWS is reached by OIDC, the other vendors by tokens kept in GitHub environments.
28. GHCR: `ghcr.io/kuutti-ry/kuutti-api`, one image per commit, built for arm64. The package is public, so the box pulls it without a credential.
29. AWS STS: a job exchanges its GitHub OIDC token for `kuutti-ci-plan` (read-only, without data; trusts pull requests and `main`), `kuutti-ci-apply-staging` (writes on staging alone; trusts the GitHub environment `staging` on `main`) or `kuutti-ci-apply` (production's; trusts the environment `prod` only) (ADR-083). The roles are made by `infra/bootstrap`, which only the maintainer applies.
30. The staging box: Dokploy today deploys the image `deploy.yml` names, through its API on `dokploy.staging.kumpa.fi`.
31. EAS Build: the native apps, built on Expo's servers when the app's fingerprint has changed on `main`, when a release is tagged, or by hand, while the repository variable `EAS_ENABLED` is on. Before the install it fetches Saiga (37), which the build embeds; without it the app is in the system font.
32. EAS Update: the JavaScript, published after each staging deploy to the `staging` channel and after a production deploy to `production`, while `EAS_ENABLED` is on. Production's part ends when its signed updates are switched on (step 8).
34. Sentry: `deploy.yml` uploads the published update's source maps, so that Sentry can read the app's stack traces.
35. `kuutti-ry/kumpa-app-site`: the website's own repository, with its build spec and its headers.
36. Amplify Hosting: a push to the site's `main` deploys `kuutti.app`, and the same site at `kumpa.fi`. CI here reads the deployed site's `/legal/versions.json` to hold the sensitive-answers consent's version to the site's, and to see that the file names a version of the other two texts, which the API needs.
37. `kuutti-ry/kumpa-app-fonts`: the association's private repository of Saiga, Kuutti's typeface, which Spoke Type licensed to Kuutti ry for Kuutti only and which is never public as a file (ADR-052). EAS Build and the website's Amplify read it at a pinned commit, each with a read-only token of its own, and hold every file to its SHA-256. No GitHub workflow reads it or holds a token for it, and a member's laptop reads it with the member's own login (`pnpm fonts`).
38. The panel's bucket, `fonts/saiga-<version>/`: Saiga's faces, which the maintainer uploads from a laptop, since the panel is built on GitHub's runners, which never have them. The deploy leaves the folder alone, and the panel's CSP allows fonts from its own origin.
39. Google Play, the association's developer account: a build of the profile `staging`, started by hand, is submitted by EAS to the app's internal testing track once it is built, with the key of a Google service account that EAS holds and no workflow sees ([Delivery](delivery.md), part 4; ADR-057). The team installs the staging app from Play. Play accepted [production code 5 as a draft](https://github.com/kuutti-ry/kumpa-app/issues/193#issuecomment-8073463140) on the closed testing track (ADR-057 §7). What Google receives: `docs/vendors/google-play.md`.
40. App Store Connect, the association's Apple team (Kuutti ry): the same build's iOS side is submitted by EAS with an App Store Connect API key that EAS holds and no workflow sees, and reaches TestFlight's internal testing ([Delivery](delivery.md), part 4; ADR-063). The team installs it with TestFlight. The internal group received production build 10 the same way (ADR-063 §6, #193). What Apple receives: `docs/vendors/app-store.md`.

41. The launch notification form automatically solves a challenge from the association's production collector before submitting the address. API Gateway, Lambda and DynamoDB keep the contact list separate from app accounts. Its deployment and access are shown in [Deployment](deployment.md).

42. Production uses a scoped OIDC session to approve an image in Parameter Store and check its health and digest in CloudWatch (ADR-079).
43. The production server pulls that image directly from GHCR and takes the Elastic IP once ready. Caddy serves `api.kumpa.fi` and its origin's name. Only staging deploys through Dokploy. See [Deployment, part 7](deployment.md#part-7-automatic-production-api-recovery-741).

## Where it lives

- The API's outside calls: [lib/ssm.ts](../../apps/api/src/lib/ssm.ts), [lib/config.ts](../../apps/api/src/lib/config.ts) (`loadConfig`, `ssmPrefix`), [lib/s3.ts](../../apps/api/src/lib/s3.ts), [media/urls.ts](../../apps/api/src/media/urls.ts) (signed URLs), [media/wiring.ts](../../apps/api/src/media/wiring.ts) (Rekognition), [lib/mail.ts](../../apps/api/src/lib/mail.ts) (SES), [lib/mail-feedback.ts](../../apps/api/src/lib/mail-feedback.ts) (SQS), [lib/sentry.ts](../../apps/api/src/lib/sentry.ts), [identity/oidc-broker.ts](../../apps/api/src/identity/oidc-broker.ts) (Telia, through `@kuutti-ry/tunnistus-oidc`)
- The clients: [apps/mobile/app.json](../../apps/mobile/app.json) (`updates`, Sentry), [apps/mobile/eas.json](../../apps/mobile/eas.json) (channels), [apps/mobile/src/lib/api-url.ts](../../apps/mobile/src/lib/api-url.ts), [apps/mobile/src/lib/build.ts](../../apps/mobile/src/lib/build.ts) (release), [apps/mobile/src/lib/sentry.ts](../../apps/mobile/src/lib/sentry.ts), [apps/admin/src/lib/api.ts](../../apps/admin/src/lib/api.ts), [packages/i18n/src/legal.ts](../../packages/i18n/src/legal.ts) (the website's legal pages)
- AWS: [infra/modules](../../infra/modules) (`compute`, `media`, `admin`, `observability`), [infra/envs/staging](../../infra/envs/staging), [infra/bootstrap](../../infra/bootstrap) (OIDC roles, the zones, the SES identities, billing, the organisation and its AI services opt-out); [infra/README.md](../../infra/README.md), Media, Mail, Admin panel, Observability, The website
- Vendors: [docs/vendors/telia.md](../vendors/telia.md), [docs/vendors/expo.md](../vendors/expo.md), [docs/vendors/google-play.md](../vendors/google-play.md), [docs/vendors/app-store.md](../vendors/app-store.md)
- Workflows: [.github/workflows](../../.github/workflows), drawn in [Delivery](delivery.md)
- ADRs: [ADR-001](../adr/001-infrastructure-as-code.md) (one AWS account, OpenTofu), [ADR-004](../adr/004-eas-update-integrity.md) (updates not signed), [ADR-005](../adr/005-media-pipeline-and-delivery.md) (photos through CloudFront), [ADR-006](../adr/006-photo-moderation.md) (Rekognition), [ADR-086](../adr/086-the-voice-answer.md) (Transcribe), [ADR-014](../adr/014-demo-mode.md) §1 (the personas are the mock bank's alone), [ADR-016](../adr/016-fresh-bank-login.md) and [ADR-017](../adr/017-tunnistus-oidc-package.md) (the bank login and the Telia kit), [ADR-018](../adr/018-staging-is-the-demo.md) (staging holds test persons only), [ADR-025](../adr/025-admin-host.md) (the panel's host), [ADR-031](../adr/031-chat.md) and [ADR-032](../adr/032-notification-choices-and-notices.md) (no push yet), [ADR-041](../adr/041-velocity.md) (velocity), [ADR-056](../adr/056-attestation-later-no-screenshot-notice.md) (attestation later), [ADR-069](../adr/069-an-iphone-proves-it-runs-the-app.md) (App Attest), [ADR-074](../adr/074-the-links-the-app-takes.md) (the links that are the app's), [ADR-043](../adr/043-email-confirmation.md) (SES), [ADR-057](../adr/057-google-play-internal-testing.md) (the staging app on Google Play), [ADR-070](../adr/070-no-pull-request-previews.md) (no pull-request previews), [ADR-072](../adr/072-two-names-then-kumpa-alone.md) (two names, then `kumpa.fi` alone), [ADR-084](../adr/084-mail-suppression-and-inactivity.md) (mail suppression and the opt-in reminder)
- Issues: #102 (push), #86 (anti-scraping: attestation later), #580 (App Attest), #184 (the native batch: the verified links), #385 and #196 (mail), #25 (production), #193 (the stores), #703 (the second names)

## Open

- SES: out of its sandbox since 2026-12-24 (ADR-043 Open 5, #196). The SES feedback configuration, EventBridge targets and SQS queues require a bootstrap apply before the new sender can run. The identity is in `infra/bootstrap`, which CI never applies; it was applied on 2026-11-17 (ADR-072).
- Sentry: whether `/kuutti/staging/sentry-dsn` and `EXPO_PUBLIC_SENTRY_DSN` are set is not in the repository. The Sentry organisation's slug is `kuutti-ry` (`kuutti-fi` until October 2026), which `deploy.yml` and the plugin block of `apps/mobile/app.json` name; this view names neither.
- App attestation: built for iPhones on the maintainer's word of 2026-11-10 (ADR-069) and required nowhere; production's switch and Android's half are open there. Whether the App ID has the capability, and whether the verified links' parameters are set, is not in the repository (`docs/runbooks/devices.md`, Verified links).
- The planned direct startup path (#741) remains off until the staging trial.
