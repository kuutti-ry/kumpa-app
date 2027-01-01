# Data and trust boundaries

<!-- draws
apps/api/src/identity/login.ts
apps/api/src/identity/hetu.ts
apps/api/src/identity/oidc-broker.ts
apps/api/src/identity/sessions.ts
apps/api/src/lib/auth-middleware.ts
apps/api/src/lib/push.ts
apps/api/src/lib/mail.ts
apps/api/src/lib/mail-feedback.ts
apps/api/src/lib/mail-suppression.ts
apps/api/src/notifications/inactivity.ts
apps/api/src/notifications/unsubscribe.ts
infra/bootstrap/mail-feedback.tf
apps/api/src/notifications/push.ts
apps/api/src/notifications/tokens.ts
apps/api/src/pond/home.ts
packages/schema/src/places.ts
apps/api/src/lib/ssm.ts
apps/api/src/lib/cors.ts
apps/api/src/lib/sentry.ts
apps/mobile/src/lib/session.ts
apps/mobile/src/features/identity/browser.ts
scripts/check-schema-words.ts
infra/modules/network/
infra/modules/data/
infra/modules/media/
-->

Where a person's data lives, who can read it, and what crosses from one place to another: the phone, Telia, the box, the database and AWS's managed services. Part 1 follows the person's identity and the secrets that guard it; part 2 follows photos and what leaves the box for logs and error reports. Part 3 follows mail and delivery feedback. It is written for a reviewer of a change to identity, uploads, signed URLs or infrastructure, and for the `security-reviewer` agent, as the map behind `docs/security-checklist.md` and its four surfaces: the OIDC exchange with Telia, the hetu HMAC, session tokens, and signed URL issuance. It draws rules 1 to 6 and 8, TD-1, ADR-001 (secrets are never resources), ADR-005 (media delivery), ADR-006 (the check, staff, the audit), ADR-008 (the exposure budget), ADR-017 (the Telia kit), ADR-025 (the panel's host and CORS), ADR-027 (the bound code), ADR-056 (attestation later), ADR-061 (the home), ADR-062 (no ceiling on cards) and ADR-084 (mail). What is drawn is staging's. [Deployment](deployment.md), part 5 covers production, which uses its own Telia client.

## Part 1: the person's identity and the secrets

```mermaid
flowchart TB
  accTitle: Data and trust boundaries, part 1: the person's identity and the secrets
  accDescr: The hetu travels from the bank through Telia to the API's callback inside an ID token encrypted to Kuutti's key, server to server, and never through the phone. In the callback's memory it becomes an HMAC under a key read from SSM, a year and month of birth and an age, and is dropped. The database keeps the HMAC, the year and month and the last login's references, and only hashes of sign-in tokens and codes. It also keeps a person's one home, a place the API works out in memory from the postal code the app sends. The phone keeps its own session tokens and each sign-in's verifier in its secure store. The instance role reads its own SSM prefix and is denied every other.
  subgraph phone["The phone"]
    b1["The app: its session tokens and each sign-in's verifier, in the secure store, this device only"]
    b2["The browser, never the app's own: the bank login, with what is typed and its cookies kept out of the app"]
    b3["An iPhone proves it runs the app, ADR-069: in the build, required nowhere yet; no screenshot is ever noticed"]
  end
  subgraph telia["Telia"]
    b4["Telia's broker and the person's bank: the hetu, the names and the date of birth"]
  end
  subgraph box["The box: one EC2 instance, Dokploy (current; Kamal open)"]
    b5["The API scopes access to a member's own data by the session's account_id (rule 6)"]
    b6["The callback: the hetu in memory only, while it runs"]
    b7["The API's memory: the HMAC key, the two Telia keys, the CloudFront key and the database password, read at boot"]
  end
  subgraph aws["AWS's managed services"]
    b9["SSM Parameter Store: SecureStrings under /kuutti/staging/"]
    b10["The instance role: its own environment's prefix, and an explicit deny on every other"]
  end
  subgraph rds["The database: RDS PostgreSQL in private subnets"]
    b11["identity: hetu_hmac, the standing, and the last bank login's references"]
    b12["account: birth_year and birth_month, the gender the person declares, and the one place kept of their home"]
    b13["sessions and sign-in attempts: SHA-256 hashes of every token, code and verifier"]
  end
  subgraph offline["Offline"]
    b14["The association's encrypted medium: the HMAC key's one backup, and the two Telia keys"]
  end
  b2 -->|"the request object signed with our sig key, prompt=login"| b4
  b4 -->|"code and state only"| b2
  b2 -->|"code and state"| b6
  b6 -->|"token request with private_key_jwt"| b4
  b4 -->|"the ID token encrypted to our enc key, the hetu inside"| b6
  b14 -->|"each key put in once, by file reference"| b9
  b10 -->|"reads at boot"| b9
  b9 -->|"the secrets, decrypted"| b7
  b7 -->|"the HMAC key"| b6
  b6 -->|"hetu_hmac and the login's references"| b11
  b6 -->|"birth year and month"| b12
  b6 -->|"the one-time code's hash"| b13
  b6 -->|"the one-time code, by deep link"| b2
  b2 -->|"the deep link"| b1
  b1 -->|"the code and its verifier, then a bearer token on every request"| b5
  b5 -->|"token hashes, over TLS, from the API's security group only"| b13
  b5 -->|"the place kept of a postal code looked up in memory"| b12
  b3 --- b1
```

### Steps

1. **The app.** It holds this device's access and refresh tokens and, while a sign-in is under way, the attempt's verifier, in `expo-secure-store`, readable while the phone is unlocked and on this device only. It never holds a client secret, an ID token or the hetu. What leaves it: the verifier's SHA-256 in the sign-in start's URL, the code and the verifier in the exchange's body, then the bearer token on every request (ADR-027). A build may name a test environment, and the reviewers' password turns one phone to it (ADR-081): the mark that phone keeps is no secret, the password is never kept, and that environment's tokens lie under a name of their own, so neither environment's tokens are read by code that talks to the other.
2. **The browser.** The bank login runs in a browser that is not the app's own: on an iPhone Safari's sheet inside the app, which runs in Safari's process and keeps a cookie jar of its own, apart from Safari's, and on Android a Custom Tab of the phone's own browser over the app, which runs in that browser's process with that browser's cookies, or the browser itself where none draws such a tab (ADR-080). Never in a WebView, so what is typed at the bank and the bank's cookies stay out of the app. What crosses it: the signed request object on its way to Telia, Telia's code and state on the way back, and the one-time code to the app by deep link: a verified https link at the API's own address where the phone has checked it, which the phone hands to Kumpa's app alone, and the app's own scheme otherwise, which another app can declare too (ADR-074 §2; ADR-027 binds the code to the phone either way). The hetu never passes through the phone: Telia hands it to the API server to server (4).
3. **An iPhone proves it runs the app** (ADR-069, #580). At the exchange the API verifies Apple's attestation of a key the phone made, asked for over the one-time code, and keeps the key's public half with the session; from then on that session is refreshed only with the key's assertion over the refresh token, so tokens read off the phone are worth the access token's fifteen minutes. The app's side reaches for Expo's native module by its name (`apps/mobile/src/lib/app-attest.ts`), and the module and the App Attest entitlement are in the build since #184's native batch (ADR-074 §7); a build from before it, and any build until the App ID has the capability, attests nothing, and its sessions are ones without a key. **Not yet:** anything for Android; and refusing an iPhone that sends none, which is each environment's switch and asked nowhere. It tells the app from a script, never a person from a machine driving the app. Screenshots are never noticed, on either platform (ADR-056 §4).
4. **Telia's broker and the bank** know the person: the hetu, the names, the date of birth. Telia keeps the log of each identification for five years in a sealed environment, opened on a police request only (`docs/vendors/telia.md`). From the API it receives the request object signed with our `sig` key and the token request's `private_key_jwt`; to the API it sends, server to server, the ID token encrypted to our `enc` key, with the hetu and the other claims inside. This is the first of the four surfaces.
5. **The API's routes.** Routes outside the public list require a session. The guard checks the bearer token by its hash and sets `no-store` (ADR-010 §16). A query for a member's data scopes access by the caller's `account_id`, directly or through a row they own (rule 6). Matching also reads the pond across accounts and takes card subjects from the caller's queue, their Later list or their own likes. Sign-in writes before a session exists, using the bank's answer and the attempt, then a one-time code and, for the app, its verifier. Refresh uses the token hash. The secret in a one-click unsubscribe link identifies both the account and the one setting it can turn off (part 3, ADR-068 §5 and ADR-084 §4). The reviewers' password check reads and writes no account (#560, ADR-081). Session tokens are the third surface. Browser origins are refused unless allowlisted (rule 8, part 2, step 23).
6. **The callback** is the only place the hetu exists: in memory, while one callback runs. What leaves it is `hetu_hmac`, the HMAC-SHA256 under the key of step 7, the year and month of birth, and whether the person is 18 (rules 1 to 3). Legal sex is never read: the kit derives none, and the callback keeps only the year and month of birth of what the parser returns, never the individual number. The names and the date of birth stay in the adapter's frame and go with it. No log line carries the hetu, and a test sends one through every route and fails on any line that does. This is the second surface, the hetu HMAC.
7. **The API's memory** holds what it read at boot from its own SSM prefix through the instance role: the HMAC key, the two Telia private keys, the CloudFront signing key and the database password. Dokploy's application environment carries only `NODE_ENV`, `APP_ENV` and `PORT`. Deployed startup refuses credentials in the container environment before reading SSM (#809).
9. **SSM Parameter Store** holds the secrets as SecureStrings under `/kuutti/staging/`: `hetu-hmac-key`, `telia-signing-key`, `telia-encryption-key`, `cloudfront-signing-key`, `origin-secret` (ADR-066) and `db-app-password`; `review-password` (ADR-081) is with them, in both environments. `/kuutti/prod/` holds the same, `cloudfront-signing-key` from its media cutover (#25). They are created by hand, never as OpenTofu resources, so no value is in state (ADR-001). The plan role can list them and is denied `kms:Decrypt`. The non-secret configuration sits beside them as plain Strings that the apply writes.
10. **The instance role** may read parameters under its own environment's prefix. An explicit deny on every other parameter wins over the wider allow that Session Manager's managed policy carries, so staging's box cannot read `/kuutti/prod/`. Decryption is allowed only through SSM and S3.
11. **identity**: `hetu_hmac` (unique), the standing, and the latest bank login's references, Telia's `sub`, the session index, the token id, `auth_time`, `acr` and `amr`, rewritten at each login and kept for a police request that names one. Never the claims themselves.
12. **account**: `birth_year` and `birth_month`, the gender the person declares (rule 3), and the home (#514, ADR-061). Suggestions run on the phone, so only a whole postal code leaves it, in the body of `PUT /account/home`; the API looks it up in memory and stores one place, `home_place`, with `home_shows_area`: the postal area if `home_min_inhabitants` people live there and as many are left behind its municipality's key, its key then being the postal code itself, otherwise a municipality's number. A change overwrites, and erasure clears both. `pnpm check:schema-words` refuses any column for the hetu, legal sex, a full date of birth, a name from the bank or a network address.
13. **sessions and sign-in attempts**: only SHA-256 hashes of the access and refresh tokens, of the refresh token's part that stays for the session's life (`family_hash`, ADR-059), of the one-time codes and of the app's verifier (the challenge), and the attempt's state and nonce. The database sits in private subnets and admits only the API's security group, over TLS that the API verifies against the RDS certificates in its image.
14. **The association's encrypted medium**: the HMAC key's one offline backup (the key is never rotated, rule 2) and the two Telia keys as generated. From it each key went into SSM once, by file reference, never on a command line (`infra/README.md`, Secrets).

## Part 2: photos, voice answers and what leaves the box

```mermaid
flowchart TB
  accTitle: Data and trust boundaries, part 2: photos, voice answers and what leaves the box
  accDescr: The app reaches the API through CloudFront, the only way in on the box's port 443. Photos go to the API, which keeps no original, asks Rekognition about the card variant, stores three variants in the private bucket and hands out URLs signed for fifteen minutes (a conversation's photo, 15 to 20) that CloudFront alone serves. A voice answer goes the same way: the API writes its samples to a file of its own, has Transcribe turn them into words over a stream, keeps none of the words, and signs its URL for fifteen minutes. Logs go to CloudWatch, and errors to Sentry with the request's data, the path it names the event after, local variables and extra data stripped; an error's own message goes as thrown. Pushes go to Expo, which hands them to Apple or Google, with one line of the app's words and what they are about, never a text, a name or an account. The admin panel, under its two names, is the one browser surface CORS answers.
  subgraph phone2["The phone"]
    b15["The app: uploads only to the API, and fetches photos and voice answers by signed URL"]
  end
  subgraph aws2["AWS's managed services"]
    b16["CloudFront on the API's and Dokploy's names: viewer TLS, and /media/* only with a valid signature"]
    b19["Rekognition: the card variant, or a conversation's photo at full size, as JPEG in, labels and faces out, nothing kept. Transcribe: a voice answer's samples in, words out, nothing kept"]
    b20["The media bucket, media/: three WebP variants per photo, no original, and one WAV per voice answer, written by the API"]
    b21["CloudWatch Logs: structured lines with account_id and request id, 30 days"]
  end
  subgraph box2["The box"]
    b17["The API: the photo pipeline in memory, URL signing, the night's jobs"]
    b18["CloudFront the only way in on 443, #198"]
  end
  subgraph rds2["The database"]
    b22["photo, photo_review, card_shown, voice_answer, and the fetch logs photo_access and voice_access: a person's rows by account_id, staff and the night by the photo's or the recording's id"]
  end
  subgraph others["Outside AWS"]
    b23["The admin panel at its own origin: the one browser origin CORS answers on staging"]
    b24["Sentry: unhandled errors, with request data and variables stripped"]
    b25["Expo's push service, then Apple's APNs or Google's FCM: a device's token, one line of the app's words and its kind"]
  end
  b15 -->|"requests, uploads and signed URLs, over TLS"| b16
  b16 -->|"HTTPS to the box, viewer headers forwarded"| b17
  b17 --- b18
  b17 -->|"the card variant, or a conversation's photo, as JPEG; a voice answer's samples"| b19
  b19 -->|"labels, confidences and faces"| b17
  b17 -->|"three variants, by the instance role"| b20
  b17 -->|"a URL signed for fifteen minutes, a conversation's photo 15 to 20"| b15
  b16 -->|"media/ only, by origin access control"| b20
  b17 -->|"rows by account_id, over TLS"| b22
  b17 -->|"log lines without hetu, message text, e-mail, seeks, a home or an address"| b21
  b17 -->|"error reports"| b24
  b17 -->|"a push, never a text, a name or an account"| b25
  b25 -->|"wakes the phone with it"| b15
  b23 -->|"a staff bearer token, eight hours, from its own origin"| b16
  classDef notbuilt stroke-dasharray: 5 5
```

### Steps

15. **The app** uploads only to the API (rule 4) and fetches a photo only by a URL the API signed for one object; it caches by photo id and variant, never by the URL. A voice answer's URL it asks for at the press on play, and caches nothing of it (ADR-086 §2).
16. **CloudFront** fronts `api.staging.kumpa.fi` and `dokploy.staging.kumpa.fi` (#198, #703, ADR-072). It ends the viewer's TLS, forwards every other request to the box over HTTPS with the viewer's headers and caches none of it, and serves `/media/*` from the bucket only with a signature from the key group's public key, before its expiry. On its default behaviour a CloudFront Function adds `x-kuutti-origin`, the proof of Kuutti's distribution, from a key value store written by hand (ADR-066). In front of every behaviour a web ACL counts each address CloudFront took a connection from for five minutes and refuses one past 2,000 requests, signed photos, signed voice answers and the two sign-in starts not counted; it keeps no log and no sampled request, and CI's plan role may not read the addresses it is refusing (#41, ADR-067). One path goes to the box over plain HTTP: `/.well-known/acme-challenge/*`, which reaches only Traefik's challenge router on port 80, so that the box's certificates for the names behind the distribution renew. It carries the path, the Host and the requester's address (CloudFront's `X-Forwarded-For`), and no cookie, other header or query string, so a signed-in browser sent there by a link puts no session on the wire. The hop to the box goes over the box's public address, not inside the VPC.
17. **The API on the box.** A photo's uploaded bytes exist only in its memory during the upload; only the variants are stored (rule 4). A voice answer's uploaded file too is only read there: its samples are copied under a header of the API's own, no decoder runs, and the words Transcribe hears in them are read in memory and reach no column, log line, error or answer (ADR-086 §2, §3). It signs each URL with the key from SSM and, for a person's fetch, writes a `photo_access` row (for a conversation's photo, one per viewer, photo and variant in each five-minute window), and for a voice answer a `voice_access` row, without which no URL leaves; a URL signed for staff is recorded by the audit row of step 23 instead. That is the fourth surface, which the upload's sequence draws step by step. The box admits 443 from CloudFront alone (step 18).
18. **CloudFront-only ingress** (#198): only CloudFront's servers reach the box's 443 (ADR-005 §7). They are every distribution's servers, not Kuutti's alone, and anybody's distribution may send the viewer-address header with a value of its own. So in `cloudfront` mode, staging's since 2026-11-06, the API takes the viewer address only from a request carrying the proof of step 16 (ADR-066); any other request has no address and shares the one bucket of no address. The proof's value is held by the maintainer, the store, the apply role and the API, and travels to every origin behind the default behaviour, Dokploy included.
19. **Rekognition** receives the card variant, or a photo sent in a conversation at its full size, as JPEG bytes in three detect calls through the instance role, which may make exactly those three, and answers labels and faces. Nothing of ours is stored there (ADR-006 §1). **Transcribe** receives a voice answer's samples over a stream (`transcribe:StartStreamTranscription`, the one action of it the role has) and answers the words it heard, with no job and no stored transcript (ADR-086 §3). A stream that was cut off counts as no hearing, and a person listens.
20. **The media bucket's `media/`** holds three WebP variants per photo under a content key, never an original, and one `voice.wav` per voice answer under a key of the same shape. The bucket is private, public access blocked; its policy admits only the distribution to `media/`, through origin access control, and the instance role may put, get and delete there.
21. **CloudWatch Logs** gets every container's lines from the box: structured, with `account_id` and the request id, never the hetu, message text, an e-mail, `seeks` or a client address: the logger redacts the first four by field name, no line is ever given the address, and a test fails on any of them in a line. A validation failure records only the code and path of each issue, excluding the list of unexpected key names (#809). A home and a postal code reach no line either: the route's line names the account alone, and the logger redacts their names as a net (ADR-061 §9). Kept 30 days.
22. **photo, photo_review, card_shown, voice_answer, photo_access and voice_access**: a statement run by a person's own request carries the caller's `account_id` (rule 6). Staff's queue, views and decisions, behind the admin guard with an audit row first (ADR-006 §6), and the night's limit on the queue act across accounts by the photo's or the recording's id. `voice_access` logs each link to a voice answer and is kept a year as well (ADR-086 §5). `photo_access` is the fetch log the exposure budget counts (ADR-008), kept a year: the night deletes older rows, every account's, by their time alone (#688), and `card_shown` and `photo_access` are what the velocity rules read: with no ceiling on cards or the card size (ADR-062 §9), those alarms and the request limit are what stand.
23. **The admin panel** runs in a browser at its own origin, `admin.staging.kumpa.fi`: the one origin staging's CORS allowlist names (rule 8, ADR-025 §10). It calls the API with an eight-hour staff token, and every view of a photo, every listen to a voice answer and every decision writes an audit row first (ADR-006 §6, ADR-086 §4).
24. **Sentry** receives unhandled errors only, with the request's body, headers, cookies and query, the event's name the SDK takes from the raw path (which can carry an id or a secret, #196), local variables and extra data stripped before sending, the route's pattern as a tag instead, and no tracing.
25. **Expo's push service** (#102, ADR-055) receives, per push, the device's Expo token, one line of the app's own words in the device's language and its kind, never a message's text, a name, an account, a profile's field, the words of an announcement to everybody (ADR-068 §4) or the conversation, whose id both phones would share, and hands it to Apple's APNs or Google's FCM, which wake the phone. The tokens are `push_token` rows, one per session, deleted the moment the session is revoked or deleted and at erasure; the export names which sessions have one, never the token. The API sends where the parameter `push` says `expo`, with the access token from SSM: EAS's enhanced push security is on since 2026-12-24, so Expo refuses a send without it, and a device's token alone lets nobody else send. What Expo receives and keeps: `docs/vendors/expo.md`.

## Part 3: mail and delivery feedback

```mermaid
flowchart TB
  accTitle: Mail, one-click unsubscribe and address suppression
  accDescr: The API checks the address hash before sending one message through SES. EventBridge forwards only permanent bounces and all complaints to SQS, with just the kind and hash. The API keeps the hash after erasure so it can still block mail. An unsubscribe link turns off only its own kind.
  subgraph box3["The box"]
    b26["API checks the address and the kind of mail"]
    b32["API polls the queue and saves the address hash"]
  end
  subgraph database3["PostgreSQL"]
    b27["Account, confirmation, choices and unsubscribe secrets"]
    b33["Suppression list with address hashes alone"]
  end
  subgraph aws3["AWS in eu-central-1"]
    b28["SES with the environment’s configuration set"]
    b30["EventBridge default bus"]
    b31["Encrypted SQS queue for this environment"]
  end
  subgraph recipient["Outside AWS"]
    b29["Recipient’s mail service"]
  end
  b26 <-->|"one account"| b27
  b26 -->|"check before sending"| b33
  b26 -->|"one address, message, headers and hash tag"| b28
  b28 -->|"message"| b29
  b29 -->|"unsubscribe by HTTPS POST"| b26
  b28 -->|"bounce or complaint with the original envelope"| b30
  b30 -->|"permanent bounces and complaints, kind and hash only"| b31
  b31 -->|"long poll"| b32
  b32 -->|"insert once"| b33
  b32 -->|"acknowledge after commit"| b31
```

### Steps

26. **Sending.** A code can go to an unconfirmed address. Account decisions require confirmation. Announcements also require their switch to be on. A reminder requires a separate opt-in. The API checks the suppression list for every kind, including the code.
27. **Account records.** The API stores the optional address privately and keeps only a hash of a waiting code. The announcement secret must work in future messages, so the database keeps it as issued. A reminder goes once and needs only a hash of its own secret. Erasure deletes both secrets and the reminder record and clears the address.
28. **SES.** For each recipient, the API sends one message from `noreply@kumpa.fi` through the instance role. It tags the message with the SHA-256 hash of the lowercased address. Staging’s role enforces `MAIL_TESTERS`. The mail to staff goes the same way and holds counts and the panel’s address, never a name, an account id or a word somebody wrote (ADR-089). SES’s account-level suppression list remains in force across both environments and can retain an address after account erasure.
29. **The recipient’s mail service** receives the message and its headers. The RFC 8058 headers on an announcement or reminder let it post to `/mail/unsubscribe/{token}` over HTTPS. A valid secret turns off that choice alone. Opening the link with GET changes nothing. API request logs and Sentry keep the route pattern without the secret.
30. **EventBridge** receives SES feedback on the shared regional bus. The envelope can include the address and headers, including unsubscribe links. The bootstrap controls the rules and targets. Each rule checks the source, account, region and configuration set. It accepts all complaints and only bounces with type `Permanent`. Transient and undetermined bounces stop here. The target extracts just the kind and suppression tag.
31. **SQS.** Each encrypted queue accepts writes only from its own rule. Only that environment’s instance role can receive and delete its messages. The queue contains no address, header or account ID.
32. **The feedback consumer** validates the kind and hash and acknowledges a message only after the database write succeeds. Duplicate deliveries are safe. It logs the kind on success and a generic message on failure. The [deployment view](deployment.md#part-3-staging-the-services-around-the-box) covers the failure and backlog alarms.
33. **The suppression list** retains just the address hash without an account link, even when the member deletes their account. It can still match a known address, including one another account later enters. Neither the hash nor the unsubscribe secrets appear in an export.

## Where it lives

- Identity: [login.ts](../../apps/api/src/identity/login.ts), [hetu.ts](../../apps/api/src/identity/hetu.ts), [oidc-broker.ts](../../apps/api/src/identity/oidc-broker.ts), [broker.ts](../../apps/api/src/identity/broker.ts), [sessions.ts](../../apps/api/src/identity/sessions.ts), [auth-middleware.ts](../../apps/api/src/lib/auth-middleware.ts); the app's store in [lib/session.ts](../../apps/mobile/src/lib/session.ts)
- Configuration and secrets: [lib/ssm.ts](../../apps/api/src/lib/ssm.ts), [lib/config.ts](../../apps/api/src/lib/config.ts) (the database's TLS, the CORS list), [lib/cors.ts](../../apps/api/src/lib/cors.ts); [infra/README.md](../../infra/README.md), Secrets; the instance role in [infra/modules/compute/main.tf](../../infra/modules/compute/main.tf); the parameters in [infra/envs/staging/main.tf](../../infra/envs/staging/main.tf)
- Network and database: [infra/modules/network/main.tf](../../infra/modules/network/main.tf) (443, the database's security group), [infra/modules/data/main.tf](../../infra/modules/data/main.tf) (private, TLS forced)
- Photos and voice answers: [apps/api/src/media](../../apps/api/src/media/README.md), [infra/modules/media/main.tf](../../infra/modules/media/main.tf)
- Logs and errors: [lib/logger.ts](../../apps/api/src/lib/logger.ts), [lib/sentry.ts](../../apps/api/src/lib/sentry.ts), [src/test/pii-in-logs.test.ts](../../apps/api/src/test/pii-in-logs.test.ts)
- The schema's words: [scripts/check-schema-words.ts](../../scripts/check-schema-words.ts); the tables in [packages/db/src/schema/identity.ts](../../packages/db/src/schema/identity.ts)
- The home: [apps/api/src/pond/home.ts](../../apps/api/src/pond/home.ts), [packages/schema/src/places.ts](../../packages/schema/src/places.ts)
- The checklist: [docs/security-checklist.md](../security-checklist.md); the Telia side: [docs/vendors/telia.md](../vendors/telia.md)
- ADRs: [ADR-001](../adr/001-infrastructure-as-code.md), [ADR-005](../adr/005-media-pipeline-and-delivery.md), [ADR-006](../adr/006-photo-moderation.md), [ADR-008](../adr/008-exposure-budget-and-client-address.md), [ADR-014](../adr/014-demo-mode.md) §1, [ADR-017](../adr/017-tunnistus-oidc-package.md), [ADR-025](../adr/025-admin-host.md), [ADR-027](../adr/027-sign-in-code-bound-to-the-device.md), [ADR-056](../adr/056-attestation-later-no-screenshot-notice.md), [ADR-059](../adr/059-refresh-token-carries-its-session.md), [ADR-061](../adr/061-one-home-no-ponds.md), [ADR-070](../adr/070-no-pull-request-previews.md) (no pull-request previews), [ADR-072](../adr/072-two-names-then-kumpa-alone.md) (two names, then `kumpa.fi` alone), [ADR-084](../adr/084-mail-suppression-and-inactivity.md) (mail suppression and the opt-in reminder), [ADR-086](../adr/086-the-voice-answer.md) (the voice answer)
- Mail in [lib/mail.ts](../../apps/api/src/lib/mail.ts), [notifications](../../apps/api/src/notifications/) and [lib/mail-feedback.ts](../../apps/api/src/lib/mail-feedback.ts), with [bootstrap routing](../../infra/bootstrap/mail-feedback.tf) and [feedback alarms](../../infra/modules/observability/mail.tf)
- Issues: #196 (mail), #32, #33 (the bank login), #35 (sessions), #490 (the refresh token's secret), #48, #49, #52 (photos), #86 (anti-scraping: attestation later, ADR-056), #198 (CloudFront-only ingress), #514 (the home), #703 (the second names)

## Open

- Check that Traefik’s access logs omit unsubscribe paths before sending announcements or reminders (step 29, [security checklist](../security-checklist.md)).
- **#198** is the issue #397 names for CloudFront-only ingress. The repository names the switch (`cloudfront_only_ingress`, ADR-005 §7) but no issue number.
- **Rule 6.** The checklist's line for rule 6 (every user-data query scoped by the session's `account_id`) is still unticked; steps 5 and 22 draw what the code does.
- **Session tokens.** The checklist's line for them is still unticked; steps 5 and 13 draw what the code does.
- **Rule 8's words** say no CORS. The code answers the panel's origins on staging, two while it has two names (ADR-072); the checklist also allows the public site, which staging's list does not name.
- **Rekognition, Transcribe and AWS's use of content.** AWS may use what its AI services are sent to improve them unless the organisation opts out. The opt-out for every service is declared at the root of the organisation this account manages (`infra/bootstrap/organization.tf`, #691), which only the maintainer applies. It holds since his apply of 2026-11-27, read back as `optOut` (ADR-006 §1).
- **Whose CloudFront.** The box's 443 admits CloudFront's servers, every distribution's, not Kuutti's alone (#198); the proof of ADR-066 tells Kuutti's apart, and staging's limiter has trusted the viewer address only with it since 2026-11-06 (step 18). Anybody holding the value could forge one through a distribution of their own until it is rotated. Production stays on `traefik` until its cutover.
- **The hop from CloudFront to the box** crosses the public internet over HTTPS, from CloudFront's addresses alone since #198 (the checklist's TLS line, unticked); the ACME challenge's path takes it over plain HTTP, with its path, its Host and the requester's address alone (step 16).
- **The previews' leftovers.** They went by 2026-11-18 (ADR-070, Open, 1 to 6). Dokploy on staging has one project, `staging`; who may sign in there is in [access.md](../runbooks/access.md). The member `ci-preview`, whose key was limited to the `previews` project, was removed with that project on 2026-11-18, and its key with it (Open, 4). The database role `kuutti_preview` and its password parameter `db-preview-password` went on 2026-11-18 (Open, 3). The environment `preview`, which admitted every branch and so let a workflow pushed on any branch read its `EXPO_TOKEN` and `DOKPLOY_TOKEN`, was deleted on 2026-11-16, before the merge, and `preview-cleanup`, which admitted only `main`, on 2026-11-18 with its copies of both tokens (ADR-070, Open, 1 and 5). Deleting an environment revoked nothing: the Dokploy key ended when the member went (Open, 4). The Expo robot had two tokens: the one made with `preview-cleanup` was revoked on 2026-11-18, and the other is the one `staging` and `prod` hold. What `preview` held can no longer be read; if it was that other token, a copy any branch could read until 2026-11-16 ends only with a rotation (`docs/runbooks/rotation.md`, section 10; ADR-070, Open, 5).
- **Production** has used its own bank identification parameters since 2026-12-24 (#25, ADR-072 §7). Only staging uses Telia's test identities.
- **Who may publish an app update** is a trust boundary of delivery and is drawn in that view, not here: EAS Update's publish authority (ADR-004), and the key that signs production's updates once they are switched on (ADR-088).
