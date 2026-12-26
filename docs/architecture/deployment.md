# Deployment

<!-- draws
docker-compose.yml
scripts/dev-env.ts
infra/envs/
infra/modules/
infra/bootstrap/
infra/scripts/dokploy-setup.sh
infra/scripts/db-app-role.sh
.github/workflows/demo-reset.yml
-->

This view shows where Kuutti runs on a developer's machine, on staging, in production and on the website. Part 5 shows production as applied on 2026-12-25 from a rehearsal tag (ADR-049). Contributors and reviewers can compare the deployed services with `infra/`, the workflows and the compose file on `main`. Dashed outlines mark planned changes and name their issues. Dokploy runs today. Part 7 shows automatic replacement after its staging trial. The view draws ADR-001, ADR-005, ADR-008, ADR-014, ADR-018, ADR-025, ADR-043, ADR-046, ADR-048, ADR-049, ADR-054, ADR-066, ADR-067, ADR-070, ADR-072, ADR-078, ADR-079 and ADR-084.

## Part 1: a developer's machine

```mermaid
flowchart TB
  accTitle: Deployment, part 1: a developer's machine
  accDescr: pnpm env:up starts Postgres, the S3 stand-in and the mock bank in docker compose, or Homebrew PostgreSQL alone when Docker is absent. It migrates and seeds, then starts the API, Metro and the admin panel. The dev client and a browser talk to the local API, which keeps its data in Postgres, its photos in the stand-in and signs people in at the mock bank.
  subgraph dev["A developer's machine"]
    n1["pnpm env:up: the database, migrate and seed, then the three apps"]
    subgraph compose["docker compose, every port on the loopback address"]
      n2["Postgres 17.11 on 5432: kuutti and kuutti_test"]
      n3["versitygw on 9000: the S3 stand-in"]
      n4["The mock bank on 8080: navikt mock-oauth2-server, the personas' page"]
    end
    n5["Homebrew PostgreSQL: the fallback without Docker"]
    n6["The API on 3000, in watch mode"]
    n7["Metro on 8081: the app's bundle and its web target"]
    n8["The admin panel on 5173, Vite"]
    n9["The dev client on a simulator or an emulator, never Expo Go"]
    n10["A browser: the web target and the panel"]
  end
  n1 -->|"docker compose up --wait"| n2
  n1 -->|"docker compose up --wait"| n3
  n1 -->|"docker compose up --wait"| n4
  n1 -->|"without Docker"| n5
  n1 -->|"starts"| n6
  n1 -->|"starts"| n7
  n1 -->|"starts"| n8
  n6 -->|"SQL"| n2
  n6 -->|"photo variants, presigned GETs"| n3
  n6 -->|"the bank login, plain OIDC"| n4
  n9 -->|"loads the bundle"| n7
  n9 -->|"API calls"| n6
  n10 -->|"the web target"| n7
  n10 -->|"the panel"| n8
  n10 -->|"API calls"| n6
```

### Steps

1. `pnpm env:up` starts the whole local environment. It brings up the database with `docker compose up -d --wait` when Docker is there, and Homebrew PostgreSQL otherwise. It frees a port held by a stale copy of one of our own processes and stops at anything else, migrates and seeds the database for development, then starts the API, Metro and the panel and waits until each answers. `pnpm env:down` stops the compose database; it leaves a shared Homebrew PostgreSQL running. A database already holding the compose port is named and left alone.
2. Postgres 17.11 in compose, published on port 5432 of the loopback address only, with the databases `kuutti` and `kuutti_test` (the second made once, when the volume is new).
3. versitygw, the S3 stand-in, on port 9000 of the loopback address, with the media bucket as a directory. Locally the API presigns its own GETs on it, where a deployed API signs CloudFront URLs.
4. The mock bank, `navikt/mock-oauth2-server`, on port 8080 of the loopback address, with the issuer `/ftn`. Its login page is ours: a button for each persona and a form for arbitrary claims shaped like Telia's (ADR-014).
5. Homebrew PostgreSQL: the fallback when docker compose is not available. The S3 stand-in and the mock bank stay down then.
6. The API on port 3000, run by Node in watch mode from source. In development it reads no parameter store, sends no mail (the message, code included, is written to its log) and no push (the kind of each is written to its log), and with no `MODERATION` set it never calls Rekognition.
7. Metro on port 8081: the app's bundle for the dev client and the web target of the same app.
8. The admin panel on port 5173, served by Vite. With no `VITE_API_URL` it talks to `http://localhost:3000`, and the API's development allowlist admits it and the web target.
9. The dev client: a development build of the app on an iOS simulator or an Android emulator, never Expo Go. The Maestro flows drive it against this same environment (ADR-020).
10. A browser: the app's web target, which runs against seed data and the mock bank and is not a product surface, and the admin panel.

## Part 2: staging, its network and its box

```mermaid
flowchart TB
  accTitle: Deployment, part 2: staging, its network and its box
  accDescr: api.staging.kuutti.app, with a second name under kumpa.fi (ADR-072), and Dokploy's control plane at dokploy.staging.kumpa.fi are CloudFront, which serves photos from the private media bucket, sends Let's Encrypt's challenge to the box's port 80 over HTTP and everything else over HTTPS to the box. GitHub Actions can also send one Run Command document that returns the demo personas to where they begin inside the API's container. On the box, in a public subnet, Traefik terminates TLS and routes by host to Dokploy and the API. RDS PostgreSQL sits in two private subnets with no NAT. The box's 443 answers CloudFront alone (#198), and its port 80 stays open for Let's Encrypt's challenge and the redirect. A web ACL at the edge refuses an address past 2,000 requests in five minutes before what it sends through the distribution reaches the box, except an address in its allow list, which is written by hand. The box has 2 GB of swap and pushes its free memory to CloudWatch every minute.
  n11["Phones, browsers, the health probe and GitHub Actions"]
  n62["Let's Encrypt's HTTP-01 challenge"]
  subgraph dns["Route 53, zones kuutti.app and kumpa.fi"]
    n12["api.staging in each zone, dokploy.staging in kumpa.fi: aliases of the distribution"]
    n13["origin.api.staging, in each zone: the Elastic IP"]
  end
  subgraph cdn["CloudFront, the API's distribution"]
    n14["Default: to origin.api.staging over HTTPS, nothing cached; the origin-proof function adds x-kuutti-origin"]
    n15["/media/*: the media bucket, signed URLs only"]
    n61["/.well-known/acme-challenge/*: to origin.api.staging's port 80 over HTTP"]
  end
  n64["AWS WAF web ACL kuutti-staging-edge, us-east-1: 429 for an address past 2,000 requests in five minutes; signed photos and the two sign-in starts not counted, #41"]
  n65["IP set kuutti-staging-edge-unlimited: the load runner's address for its hour, written by hand"]
  n63["Key value store kuutti-staging-origin-proof: origin-secret, written by hand"]
  n16["S3 kuutti-media-staging: private"]
  subgraph vpcnet["VPC in eu-central-1"]
    n17["Internet gateway, and no NAT gateway"]
    subgraph pubnet["Public subnet, first zone; a second, empty, in the second zone, ADR-078"]
      subgraph ec2box["The staging box"]
        n18["EC2 t4g.small, arm64, Ubuntu 24.04, Elastic IP"]
        n19["Traefik: TLS by Let's Encrypt, a router per name"]
        n20["Dokploy (current; Kamal open)"]
        n21["The api application: the API's container"]
      end
    end
    subgraph privnet["Two private subnets, two zones"]
      n23["RDS PostgreSQL 17, single-AZ, db.t4g.micro"]
    end
  end
  n24["The box's security group: 443 from CloudFront alone, #198; 80 from anywhere"]
  n25["Swap, 2 GB, and the free memory to CloudWatch every minute, #77"]
  n60["Run Command document kuutti-staging-demo-reset: demo-assets, then demo-reset, in the api container"]
  n12 -->|"names"| n14
  n13 -->|"names"| n18
  n11 -->|"api.staging and dokploy.staging, HTTPS"| n14
  n11 -->|"a signed photo URL"| n15
  n15 -->|"origin access control, media/ only"| n16
  n63 -->|"read at the edge by the function"| n14
  n64 -->|"in front of every behaviour"| cdn
  n65 -->|"not counted"| n64
  n14 -->|"HTTPS to origin.api.staging"| n17
  n62 -->|"for api.staging and dokploy.staging"| n61
  n61 -->|"HTTP to origin.api.staging, port 80"| n17
  n62 -->|"for origin.api.staging, straight to port 80"| n17
  n17 -->|"ports 443 and 80"| n19
  n18 -->|"installs at first boot"| n20
  n19 -->|"api.staging, origin.api.staging"| n21
  n19 -->|"dokploy.staging, pinned"| n20
  n20 -->|"runs"| n21
  n21 -->|"5432, TLS, as kuutti_app"| n23
  n24 -->|"guards"| n18
  n25 -->|"on"| n18
  n11 -->|"demo-reset.yml sends, as kuutti-ci-plan"| n60
  n60 -->|"docker exec, as root on the box"| n21
  classDef notbuilt stroke-dasharray: 5 5
```

### Steps

11. Who reaches staging from outside: phones and browsers, Route 53's health checkers, and GitHub Actions, which deploys through Dokploy's API and, by hand, sends the demo's reset (step 60).
12. Route 53: `api.staging` and `dokploy.staging` are aliases (A and AAAA) of the API's distribution, since staging's `media_enabled` is on. Dokploy's moved there from the Elastic IP with #198, the record changed in place. The API's has a second name under `kumpa.fi`, written in that domain's zone with the same target (#703, ADR-072): staging's `extra_domains` gives it, `domain` stays `kuutti.app`, and nothing calls the second name before the switch. Dokploy's is under `kumpa.fi` alone since 2026-12-25 (ADR-072 §8).
13. Route 53: `origin.api.staging` is an A record to the box's Elastic IP, with a TTL of five minutes, under both domains; the distribution connects by the `kuutti.app` one. With media off, `api.staging` under both and `dokploy.staging` under `kumpa.fi` would be such records instead, and `origin.api.staging` would not exist under either.
14. CloudFront's default behaviour: every method, nothing cached, every viewer header and cookie forwarded with the ones CloudFront adds (the viewer's address, the WebSocket's headers), sent over HTTPS (TLS 1.2) to `origin.api.staging`, where Traefik routes the request by its forwarded Host. TLS for viewers ends here, with an ACM certificate from us-east-1 that names the distribution's four aliases, `api.staging` and `dokploy.staging` under both domains, each validated by a record in its own zone; `dokploy.staging.kuutti.app` has no record of its own any more and leaves both with the API's old name (ADR-072 §8). A viewer-request CloudFront Function, `kuutti-staging-origin-proof`, removes any `x-kuutti-origin` the viewer sent and sets the store's value (step 63): the proof by which the API tells Kuutti's distribution from anybody's (ADR-066). Price class 100 (Europe and North America), HTTP/2 and HTTP/3, IPv6. Nothing may be cached on it: the API and Dokploy share it, and a cache key without the Host would hand one host's answer to another.
15. CloudFront's `/media/*` behaviour: GET and HEAD only, HTTPS only, and only with a URL signed by a key of the trusted key group. A variant is cached once however many URLs were signed for it: the query string is not part of the key.
16. The media bucket `kuutti-media-staging-<account>`: private, public access blocked, SSE-S3, versioning off so an erased photo is gone. Its policy admits only the distribution to `media/`; the instance role also writes, reads and removes variants there. Unfinished uploads go after a day.
17. The VPC: one /16 for the environment, an internet gateway for the public subnets' one route out, and no NAT gateway: the box is public and RDS makes no outbound connection, so the private subnets have only the local route. Its security group admits 443 from CloudFront's origin-facing prefix list alone (step 24), 80 from anywhere (for the ACME challenge and the redirect) and port 22 only from a list that is empty by default; Session Manager is the way in.
18. The box: EC2 `t4g.small`, arm64, Ubuntu 24.04 from Canonical's current image at the time it was built, an Elastic IP, IMDSv2 only with a hop limit of 2 so that containers reach the instance role, a 30 GB encrypted gp3 root volume, and standard CPU credits (it slows down rather than costs more). Its role is `kuutti-api-staging`, under the bootstrap's permissions boundary. A newer image or an edited first-boot script never replaces it; a rebuild is an explicit `-replace`.
19. Traefik, installed with Dokploy: it terminates TLS for the hosts the box serves, and routes by host. `dokploy.staging.kumpa.fi`, `api.staging` under both domains and `origin.api.staging.kuutti.app` each have a Let's Encrypt certificate of their own, by HTTP-01; for the names behind the distribution the challenge comes through it (step 61). `dokploy-setup.sh`, run once Dokploy has its owner and again after the second names (ADR-072 §3), gives the API's application both API hosts and writes a pair of routers with a high priority for Dokploy's name and for every name of `api.staging`, pinning each to Dokploy or to the API, so a token that may add domains cannot take any of them; a name of its own per pair, so that one name's failed renewal holds up no other. Before that, first boot leaves Traefik no route to Dokploy at all, since the first visitor of a Dokploy without an owner becomes it (ADR-048). `origin.api.staging` is a second domain of the API's application, given by hand at the media cutover, so that CloudFront can reach the box by that name.
20. Dokploy (current; Kamal open): version v0.30.6, from an installer vendored in `infra/modules/compute` and checked by its hash at first boot. It runs a one-node Docker Swarm with its own Postgres and Traefik. Port 3000 is never opened. Traefik serves Dokploy's UI and its API, which CI calls, at `dokploy.staging.kumpa.fi`, Dokploy's own domain, through the distribution (#198), reachable by anyone behind Dokploy's own login with two-factor authentication, and no longer on the box's own address (step 24); the Session Manager port forward is how the admin account was first made. Its own configuration is outside code, the one manual island of ADR-001, backed up every night (part 3). Docker logs every container to CloudWatch.
21. The `api` application: the API's image from GHCR, with the environment `NODE_ENV=production`, `APP_ENV=staging` and `PORT=3000`. It reads secrets from the parameter store through the instance role. Putting credentials in the environment stops startup and risks including them in the backup of step 27 (#809). Staging holds no real person: Telia's test persons and the synthetic population only (ADR-018).
23. RDS PostgreSQL 17 (the major pinned, minor versions applied automatically), single-AZ, `db.t4g.micro`: gp3 storage from 20 GB growing to 100, encrypted, 35 days of point-in-time recovery, TLS forced, Extended Support declined, not publicly reachable, no deletion protection on staging. Its subnet group spans the two private subnets in the region's first two zones, as RDS requires even for one instance. Its security group admits 5432 from the box's security group alone. The master password is held by AWS; the API connects as `kuutti_app`.
24. Ingress from CloudFront alone (#198): `cloudfront_only_ingress` replaces the open 443 rule with CloudFront's origin-facing prefix list, once Dokploy's control plane was behind the distribution too (ADR-005 §7). A connection to the box's 443 from anywhere but a CloudFront server gets no answer; port 80 stays open to anyone (step 62). The list is every CloudFront distribution's, though, not this one's alone, and anybody's distribution may send `CloudFront-Viewer-Address` with a value of its own. So the rate limiter's `trusted-proxy`, `cloudfront` since 2026-11-06, believes that address only from a request carrying the proof of Kuutti's distribution (step 63, ADR-066); any other request has no address and shares the one bucket of no address. A precondition in the composition refuses `cloudfront` without the switch, and the API refuses it without the secret. The Route 53 probe asks for `"originProof":"valid"`, so a store and a parameter that disagree page someone.
25. Swap and the free memory (#77, ADR-046): a 2 GB `/swapfile` with `vm.swappiness = 10`, and `MemAvailable` pushed every minute to `Kuutti/staging/box` by a cron line, which the alarm `kuutti-staging-memory-low` reads (part 3). First boot runs the script; the running box got it from the Run Command document `kuutti-staging-headroom` on 2026-10-24. Dokploy runs without a memory limit (ADR-046 §2).
60. The Run Command document `kuutti-staging-demo-reset` (#613, ADR-018 §8): `demo-reset.yml`, from `main` every night at 02:17 in Helsinki and by hand ([Delivery](delivery.md), part 5), sends it as `kuutti-ci-plan`, which the bootstrap lets send exactly this document to exactly this box. It takes no parameter. On the box, as root, it finds the task of the `api` application and runs `node dist/demo-assets.js` and then `node dist/demo-reset.js --env staging` in the container, both reading staging's parameters through the instance role as the API does; the reset's exit code is the command's, 2 naming the personas it spared (a staff role or a line in the audit log, ADR-014 §12), 3 meaning no `api` container runs. Declared by staging alone (`demo_reset = true` in `envs/staging`); production has no such document, and its container refuses the command anyway (ADR-018 §3). The headroom document of step 25 is the box's third, sent by the maintainer alone.
61. CloudFront's `/.well-known/acme-challenge/*` behaviour (#198): GET and HEAD, plain HTTP allowed, nothing cached, and of what the viewer sent only the Host forwarded (no cookie, other header or query string; CloudFront adds the requester's address), to `origin.api.staging` on port 80 over HTTP. Under the default behaviour the challenge for a name behind the distribution would be redirected to HTTPS and answered by the API with a 404, so Traefik's certificates for `api.staging`, under either domain, and `dokploy.staging.kumpa.fi` could not renew. On port 80 Traefik's challenge router outranks every other router and answers only a token it is waiting for. The renewals matter because CloudFront accepts the box's certificate when it names either the origin or the forwarded Host, and AWS does not say which of the two it asks the box for.
62. Let's Encrypt: its HTTP-01 challenge for `api.staging`, under either domain, and `dokploy.staging.kumpa.fi` comes through the distribution (step 61), the one for `origin.api.staging.kuutti.app` straight to the box's port 80, which stays open to anyone for it and for the redirect to HTTPS.
63. The key value store `kuutti-staging-origin-proof` (#198, ADR-066): its one key, `origin-secret`, is the value the function of step 14 sends as `x-kuutti-origin`, and the API compares it with its own copy, the SecureString `origin-secret` of step 29. Both are written by hand, never by OpenTofu, so the value is in no state; CI's plan role may not read the store (`ci_plan_deny_data`), the maintainer's bootstrap applies that. In `cloudfront` mode a request without the proof has no address; in `traefik` mode the proof changes nothing the limiter does. `/health` says what the box sees: `trustedProxy` and `originProof` (`valid`, `missing`, `wrong`, `unset`). The store is the environment's, outside `modules/media`, so production's exists before its cutover.
64. The web ACL `kuutti-staging-edge` (#41, ADR-067), in us-east-1 as CloudFront's are, on the distribution: one rate-based rule refuses an address past 2,000 requests in any five minutes with 429, `Retry-After: 300` and the API's own envelope, `rate_limited` with `"requestId":"edge"`, until its count is under the limit again. The address is the one CloudFront took the connection from. It counts every request the distribution sends to the box, whatever the host, but two kinds, named in `modules/media/edge.json`: a signed photo, which never reaches the box, by the exact shape the API signs, since CloudFront picks a behaviour on the normalised path and sends the raw one on; and the two sign-in starts, which the API refuses with its own redirect (ADR-026 §4). A request through somebody else's distribution never meets it (step 24). It keeps metrics only: no WAF log and no sampled request, since both keep addresses, and CI's plan role may not read the list of addresses it is refusing. Its alarm is part 3's. The API's own windows come after it (ADR-026).
65. The IP set `kuutti-staging-edge-unlimited`: addresses the rule does not count, empty but for the load smoke's runner during a run's hour, written and removed by hand with the CLI ([capacity.md](../runbooks/capacity.md), Before a run, step 8). OpenTofu declares it and ignores what is in it, so no address is in the repository. IPv4 only; a run goes over IPv4.

## Part 3: staging, the services around the box

```mermaid
flowchart TB
  accTitle: Deployment, part 3: staging, the services around the box
  accDescr: The API reads the parameter store at boot, logs through Docker to CloudWatch, and calls Rekognition. CloudWatch's alarms, the edge's among them, and the Route 53 health probe mail through SNS. The box backs Dokploy up to the state bucket every night, and Session Manager is the way in. The admin panel has its own bucket and distribution. SES sends the app’s e-mails. EventBridge routes permanent bounces and complaints to a separate encrypted SQS queue per environment.
  subgraph boxside["On the staging box"]
    n26["The API and every container on the box"]
    n27["The nightly Dokploy backup, 02:17 UTC"]
  end
  n28["Session Manager: shells and port forwards, no SSH key"]
  n29["SSM Parameter Store: /kuutti/staging/"]
  subgraph watch["CloudWatch, Route 53 and SNS"]
    n30["Log group /kuutti/staging/api, 30 days"]
    n31["Alarms: status, CPU credits, storage, 5xx, photo refusals, nightly job, bank identifications, the API's refusals and mail feedback"]
    n32["Route 53 health check of /health, its alarm in us-east-1"]
    n66["The edge's alarm in us-east-1, on the web ACL's refusals"]
    n33["SNS: kuutti-staging-alerts and its twin in us-east-1"]
  end
  subgraph panel["The admin panel's host"]
    n34["CloudFront on admin.staging.kuutti.app and admin.staging.kumpa.fi"]
    n35["S3 kuutti-admin-staging: main's build"]
  end
  n36["S3 kuutti-tfstate: state, and dokploy-backup/staging/"]
  n37["Rekognition: three detect calls"]
  n38["SES with a configuration set for each environment"]
  n39["EventBridge in eu-central-1, awaits bootstrap apply #196"]:::notbuilt
  n40["SQS kuutti-staging-mail, awaits bootstrap apply #196"]:::notbuilt
  n26 -->|"reads at boot"| n29
  n26 -->|"logs, Docker's awslogs driver"| n30
  n30 -->|"metric filters"| n31
  n31 -->|"notify"| n33
  n32 -->|"asks /health through the API's distribution"| n26
  n32 -->|"its alarm"| n33
  n66 -->|"notifies"| n33
  n27 -->|"one SSE-KMS object a night"| n36
  n28 -->|"a shell or a port forward"| n26
  n26 -->|"a photo's bytes"| n37
  n26 -->|"one message as noreply@kumpa.fi"| n38
  n38 -->|"bounce or complaint"| n39
  n39 -->|"permanent bounces and complaints only, kind and address hash"| n40
  n26 -->|"poll and acknowledge"| n40
  n39 -->|"failed deliveries"| n31
  n40 -->|"visible and in-flight message counts"| n31
  n34 -->|"reads through origin access control"| n35
  classDef notbuilt stroke-dasharray: 5 5
```

### Steps

26. The API and every other container on the box: Docker's default log driver is `awslogs`, set before Dokploy's installer starts a single container.
27. The nightly backup: a cron job at 02:17 UTC packs `/etc/dokploy` (Traefik's configuration and certificates, the applications) with a dump of Dokploy's database and puts it, encrypted with SSE-KMS, under `dokploy-backup/staging/` of the state bucket. The box may write its own prefix, never read, list or delete it, since every container on the box holds its role; a rebuild fetches the backup through a link the maintainer presigns (ADR-054). The plan role, denied `kms:Decrypt`, cannot read it.
28. Session Manager: the way onto the box, as `ssm-user`, and the port forward to Dokploy's UI. The bootstrap declares the account's session preferences (ADR-083): every session is streamed to the log group `/kuutti/ssm-sessions`, kept 90 days, so nothing secret is ever printed in one.
29. SSM Parameter Store, `/kuutti/staging/`: the non-secret parameters `infra/envs/staging` writes (`app-env`, `log-level`, the database's `db-*`, `moderation`, `mail`, `push`, `admin-app-url`, `cors-allowed-origins`, `trusted-proxy`, the media's three, and the bank's four: Telia's pre-production issuer, its client id, the callback and the level), and the secrets made by hand, never resources (the hetu HMAC key, the two Telia keys, the CloudFront signing key, the database password, the origin secret of ADR-066, and Expo's access token, which Expo asks of every push since EAS's enhanced push security went on, 2026-12-24, #102), with Sentry's public DSN, also put by hand. The box's role reads this prefix only and is denied every other, `/kuutti/prod/` included. The bootstrap writes `mail-feedback-queue-url` after the feedback route exists. Without it the deployed API keeps SES sending off.
30. CloudWatch Logs: `/kuutti/staging/api`, one stream per container name, kept 30 days, with five saved Logs Insights queries (errors by route, latency by route, boot, bank identifications by platform, refusals by route).
31. The alarms: `kuutti-staging-instance-status-check-failed`, `-instance-rebooted` (the instance check alone: it reboots a hung box once and mails, ADR-078 §5), `-instance-cpu-credits-low`, `-db-cpu-credits-low`, `-db-free-storage-low`, `-api-5xx`, `-photo-budget-refusals`, `-nightly-job-failed`, `-bank-identifications`, `-api-refusals` and `-memory-low`: five on metric filters over the API's log, the last on the box's own push to `Kuutti/staging/box`. `-api-refusals` counts the API's 429s and its `sign-in refused` lines (#41, ADR-026 §7). Two further alarms cover feedback. `-mail-feedback-failed` reports a failed delivery to SQS and `-mail-feedback-waiting` reports a queue with visible or in-flight messages for five consecutive minutes.
32. The outside probe: a Route 53 health check of `https://api.staging.kuutti.app/health` every 30 seconds from eu-west-1, us-east-1 and ap-southeast-1, wanting `"originProof":"valid"` in the body of a 2xx or 3xx answer, which `/health` gives only while its status is ok (ADR-066); three failures in a row fire `kuutti-staging-api-unreachable`, whose metric and alarm live in us-east-1.
33. SNS: `kuutti-staging-alerts` in eu-central-1 for the alarms, and a topic in us-east-1 for the probe's alarm and the edge's, both mailing the repository variable `ALERT_EMAIL` once its subscription is confirmed by hand.
34. The panel's distribution on `admin.staging.kuutti.app` and, as its second name, `admin.staging.kumpa.fi` (ADR-072): an ACM certificate from us-east-1 that names both, each validated in its own zone, the managed `CachingOptimized` policy, the panel's response headers on every answer (a CSP whose only connection is the staging API, by the `kuutti.app` name the build calls, under either of the panel's names, and whose one font is the panel's own, HSTS, `X-Frame-Options: DENY`, `X-Robots-Tag: noindex, nofollow` and the rest of ADR-025 §3), and 403 and 404 answered by `/index.html` so that a page's path loads the panel. It keeps no access log.
35. The panel's bucket `kuutti-admin-staging-<account>`: private, SSE-S3, no versioning, read by the distribution alone. CI writes `main`'s build at its root, and nothing else. `fonts/saiga-<version>/` holds Saiga's faces, which the maintainer uploads by hand from a laptop (`pnpm fonts -- --upload <bucket>`) and no deploy touches (ADR-052).
36. The state bucket `kuutti-tfstate-<account>`, made by the bootstrap: OpenTofu's state for the bootstrap, staging and production, the Dokploy backups and the weekly GitHub export. Versioned, encrypted, public access blocked.
37. Rekognition: `DetectModerationLabels`, `DetectFaces` and `DetectLabels`, on because staging's `moderation` parameter says `rekognition`.
38. Both environments use SES with `Kumpa <noreply@kumpa.fi>` as their default sender since the deploys on 2026-12-24 (ADR-072 §7). The role may still send as `noreply@kuutti.app` through the old identity (`mail_domains`). The maintainer applied each identity in `infra/bootstrap`, first `kuutti.app` on 2026-10-25 and then `kumpa.fi` on 2026-11-17. Both have DKIM and a MAIL FROM subdomain of their own (#385, ADR-043). AWS granted production access on 2026-12-24 (#196). Staging still restricts recipients through `MAIL_TESTERS` (`*@kuutti.app` since 2026-10-25). If unset, only the two `noreply@` addresses are allowed (ADR-043 §6). The bootstrap declares a configuration set per environment, named like the queue in step 40. SES keeps its shared suppression list.
39. The regional default EventBridge bus receives SES bounce and complaint events. Each rule matches the environment’s configuration set and selects only permanent bounces and all complaints. Its target forwards the kind and the address hash from the message tag. IAM limits each sending role to its own configuration set.
40. The encrypted queue `kuutti-staging-mail` accepts messages only from that rule. Only the active staging API polls it and acknowledges each message after saving the hash in staging’s database. Production uses `kuutti-prod-mail` and its own database. The queues retain unacknowledged messages for up to fourteen days. See [Trust](trust.md#part-3-mail-and-delivery-feedback).
66. The edge alarm `kuutti-staging-edge-rate-limited` counts the web ACL’s refusals (step 64) in us-east-1, where AWS WAF publishes a CloudFront web ACL’s metrics. Any refusal triggers an e-mail.

## Part 4: no previews

A pull request deploys nothing before it merges (ADR-070, #705): no copy of the API on the staging box, no database of its own, nothing on EAS Hosting or EAS Update and nothing in the panel's bucket. Until 2026-11-16 this part drew those previews (ADR-012, ADR-053, both superseded). The part keeps its number, so that references to parts 5 and 6 still hold.

## Part 5: production

```mermaid
flowchart TB
  accTitle: Deployment, part 5: production
  accDescr: Production uses api.kumpa.fi and dokploy.kumpa.fi. Both point to the instance running Traefik, Dokploy and the API. The old names still reach it. The API uses Telia's production client and returns staff to admin.kumpa.fi. CloudFront serves the panel under both domains. RDS has a primary in eu-central-1a and a standby in eu-central-1b. The API distribution and photo storage await the media cutover.
  subgraph prodenv["infra/envs/prod as applied on 2026-12-25 (ADR-049)"]
    n49["Route 53 points api and dokploy under both domains at the Elastic IP. The next apply removes dokploy.kuutti.app."]
    n50["VPC with two public and two private subnets, no NAT, ports 443 and 80 open to anyone"]
    n73["RDS standby in eu-central-1b (ADR-078, #741)"]
    n51["EC2 t4g.medium, arm64, unlimited CPU credits, no swap; Traefik, a certificate per name; Dokploy (current) running the API"]
    n52["RDS PostgreSQL 17, Multi-AZ, db.t4g.small, deletion protection"]
    n53["Parameters under /kuutti/prod/ include the api.kumpa.fi callback, Telia's keys, the HMAC key and Expo's access token"]
    n54["Alarms including automatic reboot, SNS topics and probe on api.kumpa.fi"]
    n56["The admin panel: S3 kuutti-admin-prod, CloudFront on admin.kumpa.fi and admin.kuutti.app"]
    n70["Key value store kuutti-prod-origin-proof populated on 2026-12-24"]
    n55["Media, the API's distribution and its web ACL, declared with media_enabled off: not built yet, #25"]:::notbuilt
  end
  n49 -->|"names"| n51
  n50 -->|"holds"| n51
  n51 -->|"5432, TLS"| n52
  n51 -->|"reads at boot"| n53
  n54 -->|"reboots on a failed instance check"| n51
  n56 -->|"the panel, in a browser, calls api.kumpa.fi"| n51
  n52 -->|"synchronous replication"| n73
  n70 -.->|"would be read at the edge"| n55
  n55 -.->|"would front"| n51
  classDef notbuilt stroke-dasharray: 5 5
```

### Steps

49. Route 53 points `api.kumpa.fi` and `dokploy.kumpa.fi` at the instance's Elastic IP with a five-minute TTL. Their `kuutti.app` names still resolve there. Production switched to `kumpa.fi` on 2026-12-24 (#703, ADR-072 §7). The next approved infrastructure apply removes `dokploy.kuutti.app` (#841). Both API names stay for installed builds. At the media cutover, both API names and `dokploy.kumpa.fi` become aliases of the API distribution. CloudFront then reaches the instance through `origin.api.kumpa.fi` (#198). The panel uses a separate distribution (step 56).
50. Production has its own /16 with two public and two private subnets and no NAT. The second public subnet has been available for a rebuild in another zone since 2026-12-24 (ADR-078). The instance accepts ports 443 and 80 from anywhere while `cloudfront_only_ingress` is off. Port 22 is closed. Administrators use Session Manager.
51. Production runs a `t4g.medium` with arm64 and unlimited CPU credits. It replaced a `t4g.small` on 2026-11-05 to give the API enough memory without paging a hetu or the HMAC key to disk. Swap stays off (rule 1, ADR-046). The `kuutti-api-prod` role reads only the `/kuutti/prod/` prefix and may send mail from either identity without a recipient restriction in IAM. The production apply and bootstrap add a separate SES configuration set, feedback queue and alarms (steps 31, 38–40). Traefik obtains one certificate per name through HTTP-01 on port 80. The owner set up Dokploy over a port forward before public access opened (ADR-048). The next run of `dokploy-setup.sh prod` keeps both API hosts pinned and drops the old Dokploy routers. The old certificate entry in `acme.json` still needs manual removal (ADR-072 §8). On 2026-12-25 the deploy button gave Dokploy the attested image of `0d6a5a9d` by digest. The API reported `0.147.0-0d6a5a9` at `/health` (ADR-049 §7, [#25](https://github.com/kuutti-ry/kumpa-app/issues/25#issuecomment-8059473544)).
52. RDS PostgreSQL 17, Multi-AZ with primary in `eu-central-1a` on 2026-12-25 (step 73), `db.t4g.small`, with deletion protection and a final snapshot, `kuutti-prod-final`. The rest is staging's data module: gp3 storage from 20 GB growing to 100, encrypted, 35 days of point-in-time recovery, TLS forced, not publicly reachable.
53. SSM holds `app-env` (`production`), `moderation` (`rekognition`), `mail` (`ses`) and `trusted-proxy` (`traefik`). The [2026-12-24 apply](https://github.com/kuutti-ry/kumpa-app/issues/25#issuecomment-8034727132) configured Telia's production issuer, client and assurance level. That day's [domain switch](https://github.com/kuutti-ry/kumpa-app/issues/703#issuecomment-8038776318) set `oidc-redirect-uri` to `https://api.kumpa.fi/auth/callback` and `admin-app-url` to `https://admin.kumpa.fi`. Both panel origins remain in `cors-allowed-origins`. The 2026-12-25 apply set `push` to `expo` (#102, ADR-055 §8). The API confirmed authenticated push and Sentry reporting at boot (#201). SSM holds the only copy of `expo-access-token` (`docs/vendors/expo.md`, step 4) and the API's `sentry-dsn`. The other secrets are `db-app-password` from `db-app-role.sh`, plus `telia-signing-key`, `telia-encryption-key` and `hetu-hmac-key` from the offline medium (`infra/README.md`, Secrets). The origin secret is in place (step 70). The CloudFront signing key is still pending (#25). The verified links use `ios-team-id` and `android-cert-fingerprints` (ADR-074).
54. The alarms in eu-central-1 include `kuutti-prod-memory-low`, `kuutti-prod-bank-identifications` and `kuutti-prod-api-refusals`. Since 2026-12-24, `kuutti-prod-instance-rebooted` reboots the instance if its own status check fails (ADR-078). The probe alarm `kuutti-prod-api-unreachable` lives in us-east-1. The topic `kuutti-prod-alerts` and its twin in us-east-1 mail the address in `ALERT_EMAIL`. The outside probe asks `https://api.kumpa.fi/health` for `"status":"ok"` until the API distribution can supply the origin proof (ADR-066).
55. The media module is declared, but `media_enabled` is off: no media bucket, no API distribution and no web ACL (ADR-067, 2,000 requests in five minutes as on staging), until production's own cutover, so the API boots with photos off. Its edge alarm comes with it.
56. CloudFront serves the panel from `kuutti-admin-prod-<account>` on `admin.kumpa.fi` and `admin.kuutti.app` (ADR-025). Both names have A and AAAA aliases and share an ACM certificate in us-east-1. Under either name the build calls `https://api.kumpa.fi`, the only origin its CSP allows for connections. The API answers preflight requests from both origins (step 53). The deploy button ran `admin-deploy.yml` after approval in `prod` on 2026-12-25 ([Delivery](delivery.md), part 6). Saiga's faces are in `fonts/`, uploaded by hand (ADR-052).
73. On 2026-12-25 AWS completed the conversion to Multi-AZ. It reported the secondary in `eu-central-1b` and no pending settings. [Time recovery](../runbooks/incident.md#recovery-trials-for-741) through the same endpoint during the approved failover trial.
70. The maintainer [set the origin proof](https://github.com/kuutti-ry/kumpa-app/issues/25#issuecomment-8039064076) in both `kuutti-prod-origin-proof` and the SSM parameter `origin-secret` on 2026-12-24 (ADR-066). The API reads it at boot. Until a distribution sends it, `/health` reports `originProof` as `missing` and `trustedProxy` as `traefik`.

The `infra-prod.yml` workflow applies production infrastructure from a `v*` tag after approval in `prod` ([Delivery](delivery.md), part 3). The first apply was `v0.64.8-rehearsal.1` on 2026-10-24 (ADR-049). This view shows [the apply of `v0.147.0-rehearsal.1`](https://github.com/kuutti-ry/kumpa-app/actions/runs/51642179162) on 2026-12-25. Later changes on `main` wait for the next approved tag (ADR-049 §5), except for the protected manual API steps and the two mail feedback alarms ([Delivery](delivery.md), step 34).

## Part 6: the website

```mermaid
flowchart TB
  accTitle: Deployment, part 6: the website
  accDescr: The website's own repository deploys to an Amplify Hosting app made in the console, which serves kuutti.app and kumpa.fi with certificates and records Amplify wrote into their zones, answers for the misspelling kunpa.fi, registered at Zoner, with a redirect to kumpa.fi, and answers the site's status panel with production's health, which it fetches from api.kumpa.fi.
  n57["kuutti-ry/kumpa-app-site: amplify.yml and customHttp.yml"]
  n58["Amplify Hosting app kumpa-app-site, eu-central-1, made in the console"]
  n59["kuutti.app and kumpa.fi: certificates and records written by Amplify"]
  n67["kunpa.fi and www.kunpa.fi, the misspelling: a 301 to the same path on kumpa.fi, #726"]
  n68["Zoner, the registrar of kunpa.fi: carries the name servers of its Route 53 zone, entered by hand"]
  n69["Production's API at api.kumpa.fi: its /health, Part 5"]
  n71["waitlist.kumpa.fi, regional API Gateway and Lambda (#53)"]
  n72["DynamoDB in Frankfurt, signups and challenges in separate tables"]
  n57 -->|"a push to main deploys"| n58
  n58 -->|"serves"| n59
  n58 -->|"redirects"| n67
  n68 -->|"delegates the name to its zone"| n67
  n58 -->|"fetches /health for /status/health.json"| n69
  n59 -.->|"the browser requests a challenge, solves it and submits the signup"| n71
  n71 -.->|"consume the one-time proof and record the signup"| n72
```

### Steps

57. The website's own repository, `kuutti-ry/kumpa-app-site`: its `amplify.yml` is the build spec and its `customHttp.yml` the headers.
58. The Amplify Hosting app `kumpa-app-site` in eu-central-1, connected to that repository through the Amplify GitHub App: the console-made exception of ADR-001, since the connection is a browser consent no provider performs. A push to the site's `main` deploys it.
59. `kuutti.app`, the home, and `kumpa.fi`, the same site since 2026-11-16: Amplify issued the certificates and wrote the validation and alias records into each zone itself, outside OpenTofu. The redirects from `www`, the status rewrite (step 69) and the cost tag are commands in `infra/README.md`, run after the console.
67. `kunpa.fi`, the misspelling of `kumpa.fi` with an n, and `www.kunpa.fi` (#726): a third custom domain of the same app, which serves no page. Amplify holds a certificate for both names and answers a request over https with a 301 to the same path and query on `https://kumpa.fi`, by two rules beside the ones for `www`; a request over http is first sent to https under the same name. Its zone is the one the bootstrap creates and does not adopt (`infra/bootstrap/dns.tf`): it holds the alias, `www` and validation records Amplify wrote, and a null MX, an SPF that admits nobody, a reject DMARC and a CAA for Amazon's issuers, since the name has no mail.
68. Zoner, a Finnish registrar, where `kunpa.fi` is registered since 2026-11-17, the one registration outside Route 53. Its Nameserver page carries the four name servers of the zone (the bootstrap's output `kunpa_name_servers`), entered by hand. Zoner's own forwarding is not used: it answers on http alone, with a certificate for its own name over https.
69. Production's API at `api.kumpa.fi`, the box of Part 5. The site's status panel reads `/status/health.json` on the site's own origin, the only one its content security policy lets it reach. The app's fifth rule, a 200 rewrite set on 2026-11-20, answers that path on `kuutti.app` and `kumpa.fi` with what Amplify fetches from `https://api.kumpa.fi/health`, with no credential. It stays one exact path: the site's origin on the API's CORS allowlist would be answered on every route, and a wildcard would make the site a browser client of the product (rule 8). At production's cutover (#25), `api.kumpa.fi` becomes an alias of the API's distribution, whose edge rule counts `/health` by the address CloudFront took the connection from (ADR-067), here Amplify's. A flood of the site's path could then earn that address five minutes of 429s, which the panel shows as unknown, so the cutover checks the path again.

71. The website's script automatically requests a challenge at `POST /challenge`, computes its SHA-256 proof and submits it to `POST /join` with the email and language. The two POST routes on the default stage invoke the collector Lambda. Production provisions the certificate, DNS, regional API and Lambda independently of the product API.
72. The Lambda can write a signup, and create and consume challenge rows. The separate production tables expire signups after 365 days and challenges after ten minutes. The operator handles withdrawals and the launch-related updates as described in [Website launch notifications](../../infra/README.md#website-launch-notifications).

## Part 7. Automatic production API recovery (#741)

```mermaid
flowchart TB
  accTitle: Replacement of the production API server
  accDescr: The group launches one host in either zone. Docker starts the approved image. The process holding the database lock takes the Elastic IP and serves through Caddy. A second contender is optional.
  n74["Auto Scaling across both public subnets (#741)"]
  n75["One API host with Docker and systemd"]
  n76["Parameter Store approvals and GHCR digest"]
  n77["RDS advisory lock and nightly batch lock"]
  n78["Existing Elastic IP and Caddy on 443"]
  n79["CloudWatch and outside probe"]
  n80["Optional warm peer in the other zone (#741)"]
  n74 -->|"replaces a failed instance"| n75
  n75 -->|"reads and pulls"| n76
  n75 -->|"contends"| n77
  n75 -->|"only after readiness"| n78
  n75 -->|"reports"| n79
  n80 -.->|"contends only in warm mode"| n77
  n80 -.->|"only after promotion"| n78
  classDef planned stroke-dasharray: 5 5
  class n80 planned
```

### Steps

74. The [failover module](../../infra/modules/failover/main.tf) targets `live` in production and stays `off` in staging. Read the applied `api_recovery` output to check progress through the protected rollout. In the chosen single-server mode EC2 health triggers replacement in either subnet. The reboot action retires with the standalone server. A protected manual [production infrastructure run](delivery.md) checks the selected phase and the actions in its saved plan before changing the service.
75. One arm64 instance, with an encrypted disk, IMDSv2 and no swap, starts a loopback-only container. Its private HEAD probe works during a database outage. The host timer retries setup and restarts unhealthy containers.
76. The timer checks the versioned approval against the running digest. The API reads secrets through its existing role. The [deployment workflow](delivery.md) waits for fresh metrics and public health before publishing the phone update.
77. One PostgreSQL session grants permission to serve. Only the serving host polls its mail feedback queue. On detected loss the server exits, dropping its sockets. A separate lock serialises the nightly batch.
78. The ready owner attaches the existing allocation to its tagged interface, then Caddy obtains HTTP-01 certificates and proxies HTTPS and WebSockets. The API names and CloudFront challenge path stay in place. The former Dokploy names cease serving a control plane.
79. Status and credits follow the group, the host reports liveness, active status, memory and digest, and the public probe watches the whole path. An unreachable registry or database never triggers EC2 replacement on its own.
80. The optional warm configuration puts one contender in each zone with separate image approvals. The passive process serves no public requests. The production selection is a single instance.

## Where it lives

- Local: [docker-compose.yml](../../docker-compose.yml), [scripts/dev-env.ts](../../scripts/dev-env.ts), [services/mock-idp](../../services/mock-idp), [apps/admin/src/lib/api.ts](../../apps/admin/src/lib/api.ts)
- Staging and production: [infra/envs/staging](../../infra/envs/staging) and [infra/envs/prod](../../infra/envs/prod) (`main.tf`, `dns.tf`, `variables.tf`); the modules [network](../../infra/modules/network), [compute](../../infra/modules/compute) (with its first-boot script and the vendored Dokploy installer), [data](../../infra/modules/data), [media](../../infra/modules/media), [admin](../../infra/modules/admin), [observability](../../infra/modules/observability); [infra/bootstrap](../../infra/bootstrap) (the state bucket, the zones, the SES identities, the CI roles); [infra/scripts/dokploy-setup.sh](../../infra/scripts/dokploy-setup.sh), [db-app-role.sh](../../infra/scripts/db-app-role.sh)
- The demo's reset: [.github/workflows/demo-reset.yml](../../.github/workflows/demo-reset.yml), the document in [compute](../../infra/modules/compute) and its right in [bootstrap](../../infra/bootstrap) (ADR-018 §8)
- The manual: [infra/README.md](../../infra/README.md) (Environments, Media, Mail, Admin panel, Observability, Backups and rebuilding the box, Secrets, The website), [docs/runbooks/incident.md](../runbooks/incident.md)
- ADRs: [ADR-001](../adr/001-infrastructure-as-code.md) (OpenTofu; Dokploy's configuration as the manual island), [ADR-005](../adr/005-media-pipeline-and-delivery.md) (the distribution, §7 the ingress switch), [ADR-008](../adr/008-exposure-budget-and-client-address.md) §5 (the trusted proxy), [ADR-014](../adr/014-demo-mode.md) (the mock bank), [ADR-018](../adr/018-staging-is-the-demo.md) (staging holds no real person; §8 the reset from a workflow), [ADR-020](../adr/020-end-to-end-flows-with-maestro.md) (the flows on the local environment), [ADR-025](../adr/025-admin-host.md) (the panel's host), [ADR-043](../adr/043-email-confirmation.md) §5 and §6 (SES and staging's testers), [ADR-046](../adr/046-box-headroom.md) (swap and the memory alarm), [ADR-048](../adr/048-dokploy-owner-first.md) (nothing public before Dokploy's owner), [ADR-049](../adr/049-production-before-the-first-release.md) (production before the first release), [ADR-054](../adr/054-backup-write-only.md) (the box writes its backup and never reads it), [ADR-066](../adr/066-the-box-knows-kuuttis-distribution.md) (the proof of Kuutti's distribution), [ADR-067](../adr/067-the-edge-refuses-an-address-that-floods.md) (the edge's rate rule), [ADR-070](../adr/070-no-pull-request-previews.md) (no pull-request previews), [ADR-072](../adr/072-two-names-then-kumpa-alone.md) (two names, then `kumpa.fi` alone), [ADR-084](../adr/084-mail-suppression-and-inactivity.md) (mail suppression and the opt-in reminder)
- Issues: #198 (ingress from CloudFront alone), #77 (swap and the memory alarm, ADR-046), #25 (production), #385 and #196 (SES), #703 (the second names)

## Open

- Production's ingress (#25, #198): its box admits 443 from anywhere until its cutover, which sets `media_enabled`, `cloudfront_only_ingress` and `trusted_proxy` together and so waits for the viewer address's proof below, unless the maintainer accepts the shared edge bucket in production too (`infra/README.md`, Media).
- Production's viewer address (#25, ADR-066 §6) still comes from Traefik. At the media cutover verify `originProof` is `valid` between the infrastructure apply and the API deploy, then check it again with `trustedProxy` set to `cloudfront` (step 70).
- Production has bank identification configured. A completed bank sign-in through the new callback and a staff return to `admin.kumpa.fi` still need verification (#25, #703).
- Before deploying the new sender, apply [the feedback resources](../../infra/bootstrap/mail-feedback.tf) in the bootstrap and grant each box access through its environment’s apply. Verify feedback on staging as described in [Mail](../../infra/README.md#mail) (#196).
- Staging's API, panel and bank callback still use `kuutti.app` pending Telia's registration of the new callback and the name Kumpa (#703, ADR-072 §6–§8). Both environments use Dokploy under `kumpa.fi`. Staging's old Dokploy record is gone. Its distribution and certificate retain that name until the old API name retires. The old API and panel names stay until no installed build calls them.
- Direct startup replaces Dokploy for the API only after the staging trial. The trial also checks certificate renewal and delivery through CloudFront.
