# Components

<!-- draws
apps/api/src/index.ts
apps/api/src/failover.ts
apps/api/src/health/index.ts
apps/api/src/lib/mail-feedback.ts
apps/api/src/jobs/nightly.ts
apps/api/src/chat/ws.ts
apps/api/src/chat/listen.ts
apps/api/scripts/openapi.ts
apps/mobile/src/lib/api.ts
apps/admin/src/lib/api.ts
packages/db/src/migrate.ts
biome.json
docker-compose.yml
.claude/rules/layout.md
-->

What Kuutti is made of, as the repository holds it: the three apps, the four packages, the Telia kit from npm and the mock bank; what is inside the API's one process; the nine slices and which app holds which; and the import boundary between slices. It is written for a contributor or a reviewer who wants the whole before reading the code. Where each part runs is the deployment view, and the outside services are the context view. This view draws ADR-003 (the generated client), ADR-017 §6 (the kit in its own repository), ADR-031 §9 (the socket in the same process), ADR-079 (the proposed election), ADR-084 (mail feedback) and the layout rules of `.claude/rules/layout.md`.

## Part 1: the workspace

```mermaid
flowchart TB
  accTitle: Components, part 1: the workspace
  accDescr: The pnpm workspace holds three apps, four packages and the mock bank. The phone app, its web target and the admin panel talk to the API over HTTPS, typed by paths generated from the API's own route contracts, and the phone app also holds one WebSocket. The API uses the contracts, the texts, the database package and the Telia kit from npm, and keeps its data in PostgreSQL. The notices package serves build scripts only, and the mock bank runs on a developer's machine and on CI's runners only.
  subgraph apps["The apps, apps/"]
    c1["The phone app: Expo, iOS and Android, a dev client"]
    c2["The phone app's web target: local runs only"]
    c3["The admin panel: Vite, React and shadcn/ui, a static build"]
    c4["The API: Hono on Node, one process"]
    c5["The OpenAPI document, written from the API's route contracts"]
  end
  subgraph packages["The packages, packages/"]
    c6["Contracts: zod schemas, the socket's frames, the generated paths"]
    c7["Texts: messages.yaml and a typed t()"]
    c8["The database package: Drizzle schema, generated migrations, the migrate runner, the seed"]
    c9["Notices: the licence texts a bundle must carry"]
  end
  c10["The Telia kit, @kuutti-ry/tunnistus-oidc, from npm and its own repository"]
  subgraph services["Local and CI only, services/"]
    c11["The mock bank: navikt/mock-oauth2-server under docker compose"]
  end
  c12[("PostgreSQL: the one database")]
  c1 -->|"HTTPS with Accept-Language, and one WebSocket on GET /ws"| c4
  c1 -->|"served by Metro for the web"| c2
  c2 -->|"HTTPS and GET /ws, as the app"| c4
  c3 -->|"HTTPS on the /admin routes"| c4
  c4 -->|"pnpm openapi"| c5
  c5 -->|"openapi-typescript"| c6
  c1 & c3 & c4 --> c6
  c1 & c3 & c4 --> c7
  c4 --> c8
  c8 --> c6
  c4 --> c10
  c8 -->|"the seed's hetu helpers"| c10
  c1 & c4 -->|"build scripts only"| c9
  c4 -->|"a pool of connections"| c12
  c8 -->|"migrations, run by the API at boot under an advisory lock"| c12
  c10 -->|"the bank login, locally"| c11
```

### Steps

1. **The phone app** (`apps/mobile`): Expo with a dev client, for iOS and Android. It calls the API over HTTPS through `openapi-fetch`, typed by the generated paths (6), and holds one WebSocket to `GET /ws` while it is signed in and in front (see Chat). The client sends the selected language as `Accept-Language`, including on retries (#55). The app imports the contracts (6) and the texts (7). Its build script for the licences screen uses the notices package (9). It is exported for the web as its web target (2).
2. **The web target** is the same code, served for the web by Metro on a developer's machine (`pnpm env:up`, or `expo start --web`). It exists for local runs only, never as a product web surface (rule 8), and nothing deploys it (ADR-070). It talks to the API as the phone app does; it cannot set a header on a WebSocket, which is why the socket takes its token in the first frame.
3. **The admin panel** (`apps/admin`): Vite and React, with shadcn/ui's components on Tailwind compiled into one stylesheet (ADR-050), built to static files. It calls the API's `/admin` routes over HTTPS through `openapi-fetch`, typed by the same generated paths, and imports the contracts (6) and the texts (7).
4. **The API** (`apps/api`): Hono on Node in one process, which serves HTTP, the chat's WebSocket and the nightly jobs (part 2). It imports the contracts (6), the texts (7), the database package (8) and the Telia kit (10), and keeps its data in PostgreSQL (12) through a pool. Its route contracts are written out as the OpenAPI document (5). Its build script for the image's third-party notices uses the notices package (9).
5. **The OpenAPI document** (`apps/api/openapi.json`) is written by `pnpm openapi` from the routes the API declares with `createRoute`, and the same command turns it into the generated paths in the contracts package with `openapi-typescript` (ADR-003). CI runs the command and fails on a difference. The running API serves the document at `/openapi.json` everywhere except production.
6. **Contracts** (`packages/schema`, `@kuutti/schema`): the Zod schemas for API inputs and responses, the socket's frames both ways, and the generated paths both clients are typed by. The route table test requires every declared body and lists the routes validated outside OpenAPI (#809). It is the only place a feature's code is shared between the apps (layout rules).
7. **Texts** (`packages/i18n`, `@kuutti/i18n`): `messages.yaml`, a typed `t()`, i18next and ICU, for the phone app, the API and the admin panel. The app and API use the same Finnish, English and Swedish catalogues on `main`. Every slice uses them.
8. **The database package** (`packages/db`, `@kuutti/db`): the Drizzle schema, the migrations drizzle-kit generated, the runner that applies them under an advisory lock (rule 10), and the seed. The API binds query values separately from SQL text. The migration runner discards the connection if releasing its advisory lock fails (#809). Its demo tools (`@kuutti/db/demo`) are for command lines and tests only; the linter keeps them out of the apps (part 4). It depends on the contracts (6), and its seed uses the kit's hetu helpers (10) to write the personas.
9. **Notices** (`packages/notices`, `@kuutti/notices`): reads the licence files and NOTICE files of what a bundle ships. Two build scripts use it: the phone app's licences screen and the API image's `THIRD_PARTY_NOTICES`. No app imports it at run time.
10. **The Telia kit** (`@kuutti-ry/tunnistus-oidc`): the OIDC client in Telia's dialect, discovery, key helpers, the hetu format and the broker's test double. It comes from npm and lives in its own repository, kuutti-ry/tunnistus-oidc, MIT (ADR-017 §6); it is not a workspace package. The API's identity slice holds the adapter that keeps Kuutti's part of a login. Deployed, the kit talks to Telia's broker (the context view); on a developer's machine, to the mock bank (11).
11. **The mock bank** (`services/mock-idp`): navikt/mock-oauth2-server with one issuer, `ftn`, started by `docker compose` beside PostgreSQL and the S3 stand-in. Its login page names the demo personas (ADR-014). It runs on a developer's machine and on CI's runners (`ci.yml`'s compose job and `e2e.yml`'s jobs) only; no mock bank is ever deployed.
12. **PostgreSQL**: the one database. The API uses a pool for its queries and calls the database package's migration runner before it listens. Part 2 shows the separate sessions proposed for recovery (#741).

## Part 2: inside the API's one process

```mermaid
flowchart TB
  accTitle: Components, part 2: inside the API's one process
  accDescr: One Node process serves HTTP and the chat's WebSocket on the same server. Only the serving process runs the nightly timer, looks every minute whether staff are due a mail, polls SQS for mail feedback and reads the versions of the legal texts from the website. Requests pass the app-wide middleware, then a guard, then a slice's route. The socket's upgrade passes the same middleware, then authenticates by its first frame and registers with the live hub. The slices, the hub and the jobs reach PostgreSQL through one pool. The chat's triggers notify on commit, and one pooled connection listens and hands each notification to the hub. Two dashed arrows show the proposed PostgreSQL locks for the right to serve and for the nightly batch.
  subgraph process["The API's one process"]
    c13["The server: serve() from @hono/node-server on PORT"]
    c14["Boot: error reporting, the bank's discovery, the pool, migrations, media, mail, push, the app and the jobs"]
    c15["App-wide middleware: request id, language, request log, secure headers, noindex, CORS allowlist, body cap, the address's limiter"]
    c16["The guards: the session guard and three staff guards, each with the person's limiter"]
    c17["The routes of the nine slices, and the health probe"]
    c18["The chat's socket, GET /ws: the Origin check, the upgrade over ws, the token in the first frame"]
    c19["The live hub: open sockets and presence in memory, the frames each person may see"]
    c20["The chat listener: LISTEN on kuutti_chat over one pooled connection"]
    c21["The timer: the next 04:00 in Helsinki"]
    c22["What the timer runs: the nightly jobs one after another (see The night's jobs)"]
    c23["lib/: configuration, logger, Sentry, S3, SSM, mail, SQS polling, push, limits, errors, the session check"]
    c24["The pool of database connections"]
    c35["The legal texts' watch: the website's versions of the terms and the privacy notice, every five minutes"]
    c36["The mail to staff: every minute, whether a morning's mail or word of a report is due"]
  end
  c25[("PostgreSQL: the tables, and the chat's triggers that notify on commit")]
  c13 -->|"loads configuration and starts mail feedback when serving"| c23
  c23 -->|"suppresses addresses by hash"| c24
  c13 -->|"starts"| c14
  c13 -->|"every request"| c15
  c15 --> c16
  c16 --> c17
  c15 -->|"an upgrade, which no guard admits"| c18
  c18 -->|"registers the socket"| c19
  c17 --> c24
  c19 --> c24
  c13 -.->|"planned #741, cold or warm, hold the API lock before serving"| c25
  c13 -->|"starts the listener"| c20
  c13 -->|"arms"| c21
  c13 -->|"starts when serving"| c35
  c35 -->|"writes a version not seen before"| c24
  c13 -->|"starts when serving, where mail is on"| c36
  c36 -->|"counts what waits, claims the mail, then sends it through lib/"| c24
  c21 -.->|"planned #741, try the nightly lock for this batch"| c25
  c21 -->|"runs"| c22
  c22 --> c24
  c24 --> c25
  c25 -->|"notifications, on commit"| c20
  c20 -->|"one at a time, in commit order"| c19
```

### Steps

13. **The server.** `index.ts` loads the configuration through `lib/` (23), boots (14) and serves the app on `PORT` with `serve()` from `@hono/node-server`, whose own WebSocket upgrade runs over `ws` on the same server (ADR-031 §9). Every request goes to the app-wide middleware (15). On SIGTERM it tells every socket `restarting`, drains the requests in flight within ten seconds, then stops the mail poller and chat listener before closing the pool. The legal texts' watch (35) stops with the signal, as the nightly timer does.

    Under the proposed recovery plan (#741), cold recovery keeps one host and waits for a replacement to boot in either zone. Warm recovery keeps one host in each zone. Both use the same election, with one API serving at a time. With `API_FAILOVER=on`, `failover.ts` tries a PostgreSQL advisory lock on a dedicated connection. The process starts the listener (20) and mail poller (23), arms the timer (21) and admits HTTP and WebSocket traffic only after holding the lock for at least five seconds and confirming the connection again. It checks every two seconds. Loss of that session or expiry of the five-second heartbeat deadline makes the active process close its sockets and exit.

    The warm spare keeps polling for the lock in `on` mode. During preparation (`standby`), a host checks the database without competing. Both return 503 even for public `GET /health` while inactive. Docker's loopback `HEAD /health` probe can report liveness and a recent database poll on either. Only a successful `GET /health` lets the host claim the Elastic IP. The existing Dokploy process (`off`) starts without an election. The environment's `api-mode` parameter blocks a legacy restart once set to `on` and blocks a replacement starting in serving mode after rollback to `standby`.

14. **Boot** (`boot.ts`) turns error reporting on where a DSN is configured, reads the bank's discovery document through the kit, opens the pool, runs the migrations under their advisory lock, builds media (S3, the photo check and the voice check), makes the live hub, builds mail and push, builds the app, and lists the nightly jobs. A deployed box with half a bank configuration fails here rather than serving a login that answers 503.
15. **The app-wide middleware**, in order: the request id, the request's language, the request log, secure headers, `X-Robots-Tag: noindex`, the CORS allowlist, the body cap (the two photo uploads have their own 10 MB cap on their routes), and the limiter keyed by the client address (ADR-026). A request goes on to a guard (16), or straight to its route when the route answers without a session (the health probe, the sign-in's own routes, the public counter); the socket's upgrade goes to the socket (18).
16. **The guards.** One session guard for every route that reads a person's data (rule 6), and three staff guards: any member of staff (moderator or admin), moderators and admins, and admins alone. Each hands the request it admits to one limiter keyed by the person, and the address gets its count back. The routes that answer without a session are listed in `PUBLIC_ROUTES`; a test checks that no other route lacks a guard. The counter is the one of them that takes a session when one is offered, through the same guard, for the bar of the caller's own pond (ADR-013 §18).
17. **The routes** of the nine slices (part 3) and the health probe. They reach PostgreSQL through the pool (24), and the outside services (S3, Rekognition, Transcribe, SES, Telia, Expo's push) through what boot handed them. Where two slices must not import each other, `app.ts` hands one slice's function to the other as a callback (part 4).
18. **The chat's socket**, `GET /ws`. The upgrade passes the app-wide middleware (15), so the address's limiter counts it, but no guard: the token comes in the first frame and is checked by the session guard's own code. A browser's Origin must be the API's own host or on the allowlist. A frame is at most 256 KiB, bounded before it is read. The socket only tells; writing stays on the HTTP routes. The socket registers with the hub (19). The Chat view has the steps.
19. **The live hub** (`chat/live.ts`, `chat/presence.ts`): which accounts have a socket open, in the process's memory and never in a table, and the frames each person may see, read through that person's own participant row. It reads PostgreSQL through the pool (24).
20. **The chat listener** (`chat/listen.ts`) holds one connection of the pool for `LISTEN kuutti_chat`. The triggers of `0001_baseline_sql.sql` notify on that channel when a transaction commits, with ids and numbers only (25). The listener hands each notification to the hub, one at a time, in the order Postgres delivers them (19).
21. **The timer** (`jobs/nightly.ts`) wakes at the next 04:00 in Helsinki and arms again after each run. Under #741 it tries a second advisory lock on a session of its own for the whole batch (22). If another process holds it, this timer skips the batch without waiting. The queue is read, never built, and no push waits for an hour (ADR-062 §1, §12).
22. **What the timer runs.** The jobs listed in `boot.ts` run one at a time through the pool (24). A job error is logged and the next job runs. Under #741 a failed check of the batch session after a job stops the remaining jobs and raises the same failure alarm. [The night's jobs](sequence-night.md) gives the order and the steps.
23. **`lib/`**: horizontal code every slice uses and none owns. The configuration is validated with zod at start; on AWS its values come from SSM through the instance role. Also the logger, Sentry, the S3 client, mail, push out to Expo (`lib/push.ts`), the rate limits, the error envelope and the session check the guard and the socket share. When configured, the serving API uses `startMailFeedback` to poll the environment’s SQS queue independently of the nightly timer, even when sending is off. It stores each suppressed address hash through the pool before removing the message from SQS (ADR-084).
24. **The pool**: `DB_POOL_MAX` connections, one of them held by the chat listener (20).
25. **PostgreSQL**: the tables, and the chat's triggers, which send a notification when their transaction commits and none when it rolls back. Its notifications go to the listener (20).

Two more, numbered after part 4's since they came later:

- 35. **The legal texts' watch** (`identity/legal-versions.ts`, #911, ADR-010 §26) reads `https://kumpa.fi/legal/versions.json` as the process starts to serve and every five minutes, and writes a version of the terms or the privacy notice it has not seen into `legal_text`, through the pool (24). The version written last is the one everybody is asked to agree to. When the website cannot be read it logs a warning, and the last versions stand. No request waits for it.
- 36. **The mail to staff** (`safety/staff-mail.ts`, #929, ADR-089) looks a minute after the last look ended whether anybody on staff is due the morning's mail or word of a report. It claims a mail in the database (24) before sending it through `lib/`'s mailer (23), so a second process sends none twice. On SIGTERM no look begins, and the pool closes once the one under way has ended. Where `MAIL` is off it is not started.

## Part 3: the slices, and which app holds which

Code inside each app is organised by slice, never by layer (`.claude/rules/layout.md`). A matrix reads better as a table than as a drawing. "Yes" means the app has the slice's directory with code in it, as on `main`; the last column is what the layout rules' matrix says (API, phone app, admin panel).

| Slice | API, `apps/api/src/` | Phone app, `apps/mobile/src/features/` | Admin panel, `apps/admin/src/features/` | Spec, `features/` | The layout rules' matrix |
|---|---|---|---|---|---|
| identity | yes | yes | yes: staff sign-in | yes | heavy, thin, auth only |
| profile | yes | yes | no directory | no | medium, heavy, none |
| media | yes | yes | yes: the photo and voice queues | yes | heavy, medium, queue |
| pond | yes | yes | yes: the switch that opens matching | yes | medium, thin, switch |
| matching | yes | yes | no directory | yes | heavy, heavy, none |
| chat | yes | yes | no directory | yes | heavy, heavy, none |
| safety | yes | yes | yes: the overview, reports, accounts, sanctions, automatic bans, feedback, staff, the audit log, matching_config | yes | medium, thin, heavy |
| rewards | yes | yes | no directory | no | light, light, none |
| notifications | yes | yes | yes: announcements to everybody | yes | light, light, announcements |

Besides the slices, the API has `health/`, `jobs/` (the nightly timer, and what reads across slices: the pond counter and the invitation count, which the night runs, and who of a pond is complete, the queue's builder, the Later list and a person's own likes, which the routes ask), `lib/` and `test/`; the phone app has `home/` and `settings/` among its features, and `src/lib/`; the admin panel has `src/lib/` and `src/components/ui/` (shadcn/ui's components, ADR-050).

1. **identity**: the bank login, accounts, sessions, re-registration, taking a break, staff sessions. In all three apps; specs in `features/identity`.
2. **profile**: onboarding, profile fields and prompts, completeness. API and phone app.
3. **media**: the photo pipeline, the voice answer, signed URLs, the automatic checks and the human queues. In all three apps (the admin panel's photo queue and its voice answers); specs in `features/media`.
4. **pond**: the one pond, a person's home (ADR-061), the pond counter, and the switch that opens matching. In all three apps (the admin panel's Matching screen); specs in `features/pond`.
5. **matching**: the queue and its day's log, deal-breakers, likes and the list of one's own, the fish, the Later list, the match. API and phone app; specs in `features/matching`.
6. **chat**: conversations, messages, the socket, contacts shared, the archive. API and phone app; specs in `features/chat`.
7. **safety**: reports, blocks, sanctions, the audit log, the automatic shadow bans, velocity. In all three apps; the admin panel's screens are in this slice, but for the staff sign-in, the photo queue, the voice answers, the Matching switch and the announcements. Specs in `features/safety`.
8. **rewards**: invitations and the reward ledger. API; the phone app has no part of it for now (ADR-044 §14).
9. **notifications**: the notification choices, the notices in the app and the push (#102, ADR-055): whom to tell of a message or a match, and the devices' tokens; and the announcements to everybody (#573, ADR-068), sanction e-mails and the optional reminder after inactivity (#196, ADR-084). In all three apps (the admin panel's Announcements screen); specs in `features/notifications`.

## Part 4: the import boundary

```mermaid
flowchart LR
  accTitle: Components, part 4: the import boundary
  accDescr: A file of one slice may import its own slice's files, a neighbour's index.ts, its app's lib and the shared packages. It may not import a neighbour's other files, nor the demo tools. Biome's noRestrictedImports, run by pnpm lint, refuses the two. Where two slices may not import each other, app.ts hands one's function to the other as a callback.
  c26["A file of one slice, for example the API's chat/messages.ts"]
  c27["A file of the same slice: ./repo.ts"]
  c28["A neighbour's index.ts, its public surface: ../media/index.ts"]
  c29["A neighbour's other files: ../media/photos.ts"]
  c30["The app's lib/: ../lib/errors.ts"]
  c31["The packages: @kuutti/schema, @kuutti/db"]
  c32["The demo tools: @kuutti/db/demo"]
  c33["Biome's noRestrictedImports in biome.json, run by pnpm lint and CI"]
  c34["app.ts: one slice's function handed to another as a callback"]
  c26 -->|"allowed"| c27
  c26 -->|"allowed"| c28
  c26 -->|"refused: a lint error"| c29
  c26 -->|"allowed"| c30
  c26 -->|"allowed"| c31
  c26 -->|"refused: a lint error"| c32
  c33 -->|"checks every import in apps/api/src, apps/mobile/src, apps/mobile/app and apps/admin/src"| c26
  c34 -->|"where an import would make a cycle"| c26
```

### Steps

26. **A file of one slice.** The example is the API's `chat/messages.ts`, which imports its own slice's `./repo.ts` and `./conversations.ts` (27), the media and profile slices through their `index.ts` (28), `../lib/errors.ts` (30), and `@kuutti/db` and `@kuutti/schema` (31).
27. **Its own slice's files**: allowed, by relative path inside the slice.
28. **A neighbour's `index.ts`**: allowed. It is the neighbour's public surface; anything another slice needs is exported there, or moves down into `lib/`.
29. **A neighbour's other files**: refused. `pnpm lint` fails with "Slices import from a neighbour only through its index.ts, never its internals".
30. **The app's `lib/`**: allowed.
31. **The packages** `@kuutti/schema` and `@kuutti/db`: allowed.
32. **The demo tools**, `@kuutti/db/demo`: refused in the apps' code, so the API's image and the clients' bundles carry nothing of the personas or the synthetic population (ADR-014). Command lines under `scripts/` and tests may import them.
33. **The check**: Biome's `noRestrictedImports`, in the overrides of `biome.json`, for `apps/api/src`, `apps/mobile/src`, `apps/mobile/app` and `apps/admin/src`, and again for `apps/api/scripts` without the demo rule. It is part of `pnpm lint`, which CI runs on every pull request (#2).
34. **The callbacks in `app.ts`.** Two slices that would import each other in a cycle meet in `app.ts` instead: the safety slice's check of a conversation's first message is handed to the chat's routes, so the chat never imports safety; the chat's opening of a conversation is handed to the queue's routes, since the chat imports the profile, which imports matching; and the queue's builder, which lives with the jobs, is handed to those routes too. The push (#102, ADR-055) is made once, in `boot.ts`, over the live hub whose presence it asks, and `app.ts` hands it to both: the chat's routes say when a message is new and the queue's when a match is made, and the notifications slice decides whom to tell, so neither imports it.

## Where it lives

- Apps: `apps/mobile` (`app.json`, `src/lib/api.ts`, `src/features/`), `apps/admin` (`src/lib/api.ts`, `src/features/`), `apps/api` (`src/index.ts`, `src/boot.ts`, `src/failover.ts`, `src/health/index.ts`, `src/app.ts`, `src/jobs/nightly.ts`, `src/chat/ws.ts`, `src/chat/live.ts`, `src/chat/listen.ts`, `src/lib/`)
- Packages: `packages/schema` (`src/index.ts`, `src/chat-frames.ts`, `src/api.generated.ts`), `packages/i18n`, `packages/db` (`src/migrate.ts`, `drizzle/`), `packages/notices`; the kit: `@kuutti-ry/tunnistus-oidc` in `apps/api/package.json` and `packages/db/package.json`
- Local services: `services/mock-idp`, `docker-compose.yml`
- The boundary: `biome.json` (overrides), `.claude/rules/layout.md`, `package.json` (`lint`)
- The generated client: `apps/api/scripts/openapi.ts`, `apps/api/openapi.json`, `.github/workflows/ci.yml` (the drift check)
- The web target: `scripts/dev-env.ts` (Metro on 8081 serves it), `apps/mobile/package.json` (`web`)
- Specs: `features/identity`, `features/media`, `features/pond`, `features/matching`, `features/chat`, `features/safety`, `features/notifications`
- ADRs: [ADR-003](../adr/003-types-across-the-client-server-boundary.md) (the generated client), [ADR-014](../adr/014-demo-mode.md) (the mock bank and the demo tools), [ADR-017](../adr/017-tunnistus-oidc-package.md) §6 (the kit's own repository), [ADR-021](../adr/021-tests-at-every-level.md) (the levels the packages carry), [ADR-026](../adr/026-limits-per-person-and-sign-in-doors.md) (the limiters), [ADR-031](../adr/031-chat.md) §9 (the socket in the process), [ADR-089](../adr/089-telling-the-moderators.md) (the mail to staff), [ADR-070](../adr/070-no-pull-request-previews.md) (the web target is local only), [ADR-079](../adr/079-the-box-replaces-itself.md) (proposed recovery and nightly locks), [ADR-084](../adr/084-mail-suppression-and-inactivity.md) (mail suppression and the opt-in reminder)
- Issues: #1 and #2 (the slices and their boundary), #44 (the kit to npm), #196 (mail feedback and the reminder), #349 (the socket), #416 (the notices package), #741 (automatic replacement)

## Open

- **Automatic replacement (#741)** awaits rollout. The dashed paths in part 2 show the proposed locks.
- **An eleventh name in the boundary.** `biome.json`'s patterns also guard a slice named `smoke`, and no directory of that name exists. Not drawn.
