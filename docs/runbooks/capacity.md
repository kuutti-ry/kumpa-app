# Capacity: five thousand people on one box, measured

CLAUDE.md sizes everything at five thousand people on one box (TD-3, TD-19). That is a claim until it has been measured. Once per milestone, by hand, `pnpm load:smoke` drives staging the way five thousand people would in a bad hour, and the row it prints goes into the table at the end with what the server showed meanwhile (#200). The beta is the wrong moment to learn the ceiling.

**The first run, 10/11/2026**, on 0.118.3 with six accounts, in three passes: up to 8 visits a second and then up to 20 with `rate-limit-per-minute` at 3,000 for the hour, and up to 50, the script's cap since #652, at 6,500 (the maintainer's numbers). No pass had an error, a timeout or a 5xx, and 24 sockets stayed open to the end of each. The bad hour below peaks at 5.6 visits a second; at 6 the script's p95 was 108 ms and the server's 25 ms, so the claim is measured, with room. **The ceiling is about 50 visits a second, some 260 requests a second, nine times the bad hour.** At 50 the stage still held by the script's rules (p95 228 ms, 27 of 3,000 visits dropped), so the bend itself lies just past it. What gave first:

- **The API's one core.** Its container rose from about a fifth of a core at 8 visits a second to half at 25 and a full core at 50 (100, 102 and 109 %), and there the event loop is what bent (While it runs): the script's p95 tripled from 77 to 228 ms, the log's went from 25 to 109 and then 256 ms, and its p50 from 15 to 93 ms in the stage's last seconds.
- **Not the database.** Its pool sat at its 10 connections from 4 visits a second on, held by requests waiting on the loop, while its CPU rose only to 41 % at 50.

The costly routes were the queue's read (log p95 621 ms in the third pass, p50 69 ms) and the signed URL (167 ms). Everything in What the run leaves out applies: staging held 106 complete people, the reads decided nothing, and six accounts are not five thousand people. What a second process would change is Past the one core, below. The run's full record, with its sign-in helper, is a comment on #200.

## What a run is

A **visit** is a person opening the app, reading the queue and looking at their profile. Opening the app asks for the onboarding status, then the home's gate and the pond counter, the counter with the person's session, so it is answered for them and kept by nobody (ADR-013 §18). On every visit, or on one visit in Q, the person then reads the queue once, `GET /queue/today` (below). The profile view asks for the profile and the photo list. On one visit in N the person also opens the photos screen, which reads the list again and asks for one signed URL per thumbnail (ADR-008). The public part goes out at the visit's start: every fourth visit sends the sign-in's last step, `POST /auth/exchange`, with a code nobody holds: the exchange's shape without the bank (a hash and an indexed lookup, answered `auth_code_used`). In the app, the profile is a screen many openings never reach. The visit's make-up is an assumption, like the bad hour below. A run without sessions sends the public part alone.

**N is set by the exposure budget, not by the app.** Each account may use 60 thumbnail URLs in one run, a tenth of its day's 600, and the script spreads them over the run. In the app, every opening of the photos screen asks for a URL per photo. The URL route is the visit's costliest: a lookup, then a transaction with an advisory lock, a count over the day's rows and an insert, then an RSA signature on the event loop. With the recipe below (six accounts, six photos at most, five stages of a minute), N is 21, under a third of a URL per visit. The script prints N and the URLs per visit, and the row records both. If the URL route's ceiling matters, give it more of the run: more test persons, a shorter run, or a short stage of its own.

**Q is set by the queue's alarm, not by the app.** Thirty reads of the queue a minute shadow-ban an account (`auto_shadow_ban_queue_reads`, ADR-041), and a run must never ban its own test persons. So the plan takes at most 40 % of that, as of every other budget, and past it the queue is read on one visit in Q, spread as the photos screen is. With the recipe below Q is 7. The script prints it beside N; the row does not carry it.

**A run that decides (`--decide`, #686)** follows each queue read with one decision per card, in order. It likes the first card if the account has likes left (`like_budget_balanced`, ten a day) and passes the rest. On staging it also passes the first card unless it can verify that the person belongs to this run’s temporary population. Once the page is finished the next read walks the pool again. With a page per visit the assumed peak of 5.6 visits/s means up to 5.6 walks/s. People who pause between cards would ask for fewer.

- **Q is then set by the other alarm.** Each read serves ten new people, and three hundred different people's cards in ten minutes shadow-ban an account (`auto_shadow_ban_cards_served`, ADR-041). At 40 % of that an account reads a page every fifty seconds, so **a walk a second takes fifty accounts**, and the bad hour with a page a visit about three hundred. With fewer accounts a local run reads on one visit in Q. The staging test requires Q = 1 and refuses too few drivers.
- **The decisions are real.** A like is a like: it spends the person's day, waits on the other person's queue, and makes a match when that person likes back, which a run's accounts do to each other, since a card that answers a like comes first on a page. So a deciding run is for synthetic people alone (Sessions, below), never a test person, whose day the demo shows. A like refused because conversations wait on the person's turn (`your_turn_limit`) is counted as not expected and passed instead, and that account passes from then on.
- **One page at a time an account.** A read that would overlap the account's last page is skipped and counted: two pages decided at once could both send the day's last like.
- **The visit is heavier than the other rows'.** With hundreds of accounts the photos screen comes on every visit (N is 1), and a full page costs 19 signed-in requests with two photos or 23 with six. Ten are decisions. Compare such a row with the others by its walk cell, not by its visits.

After each stage a deciding run prints the pages read, the pages a second, the read's own p95, the cards decided and the likes among them, the pages that had no card (the queue at its end, where every read walks and adds nobody) and the reads skipped. On staging it also reports first cards passed to avoid liking anyone outside this run or without a verified account ID.

**What a read of the queue costs** (ADR-062, Consequences). A read comes in two shapes.

- With cards left, it reads the day's undecided entries, asks both people's filters of those people alone (`fitsNow`), serves at most ten cards through the card builder, which writes the shown record, and reads the person's budgets and their turn.
- With none left, it **walks the pool** first: `subjectsOfPond` reads every live account of the one pond with what its filters and completeness ask, the person's history and the likes waiting on them are read, the people left are ordered in memory, on the event loop, the inbox stop is counted, and the next people are written to the day's log, all in the request. One read walks at most three times (`FILL_TRIES`). Somebody at their queue's end walks once on every read, adding nobody.

So the walk comes every ten cards: a person going through three hundred cards a day walks the pool thirty times. Before the queue it came at most once a person a day, and the night built everybody else's queue days. One figure stands so far, taken on the laptop on 01/11/2026 with 4,617 accounts of `pnpm demo:population`, 3,361 of them complete, and the machine busy: a walk took about 360 ms (p95 430 ms), of which `subjectsOfPond` about 330 ms, and asking a page of ten cards fresh (`fitsNow`) about 4 ms. So a few walks a second is what a core holds. The first staging run did not replace it (10/11/2026, 106 complete people on staging): the route's p95 in the log was 150 ms up to 8 visits a second, 205 ms up to 20 and 621 ms up to 50 (p50 23, 35 and 69 ms), but which shape each read took the run cannot say, and most of its reads were the cheap one (What the run leaves out). `GET /queue/today` has its own p95 in the script's stage lines and in `kuutti-staging/p95-duration-by-route`, and that is where the cost is read.

A second figure is of the walk under load, taken on the laptop on 24/12/2026 with `--decide` (#686, the code of c46c5785): 5,049 accounts of `pnpm demo:population -- --size 5000`, 4,071 of them complete, three hundred of them going through a page a visit, each account's limit at 3,000, the machine busy with other work. The pool's read alone took about 400 ms. In the API's log a read that walked took 470 to 520 ms (p50) and a decision 15 ms. The run held at 2 walks a second (38 requests a second; the read's p95 533 ms, every request's 439 ms; the API at 55 to 85 % of a core, the database's container at about 40 %) and bent at 3: the read's p50 4.2 s and p95 5.0 s, the API's one core full and every other route waiting behind it, the database's container at about 60 %. It is the event loop again, where the pool's rows are turned into people and ordered. No request was refused or rested, and nobody was banned. So a laptop's core holds between two and three walks a second at this size, against the 5.6 of the bad hour with a page a visit; staging's box will hold fewer, and its own number is the run that is left (What the run leaves out). Most of a walk is the pool's read, which is the part the shortcut in `apps/api/src/jobs/queue-builder.ts` names as shareable; the run had few likes behind each person, so it says nothing of the second shortcut there (a candidate's year of entries).

A **stage** offers visits at a fixed rate for `--stage` seconds. It is an open model: a visit that finds every request slot (`--concurrency`) busy is counted as dropped, never queued, so slow answers show up in the numbers instead of slowing the offer. After each stage the script prints the visits, the parts held back, the requests answered a second and how many were thumbnail URLs, p50, p95, p99 and the maximum, the timeouts, the p95 of each route, and every answer that was not the expected one by route, status and error code. A request unanswered after 10 s counts in the percentiles at 10 s, so a p95 with timeouts in it is a lower bound.

The run ends after the first stage that **bends**: its p95 over `--stop-p95` (1,000 ms unless given), more than 1 % of its answers errors, or more than 1 % of its visits dropped. It also ends after a stage that held back more than 1 % of its visits' parts for a resting budget (below). That stage sent less than its rate, so it is **not measured**, neither held nor bent. The last stage before the end **held**.

Stage 1 also pays for setting up the connections: the runner's TLS handshakes to CloudFront, up to `--concurrency` of them, and the API's database pool, which connects as it is needed. Its numbers are slightly worse than the box's, so start low, as the recipe does. A run that bends at its first stage has bent anyway.

**The bad hour, as this page counts it.** Assume 5,000 people each open the app twice in the hour and a third of those visits fall in the busiest ten minutes. That gives 10,000 visits and a peak of about 5.6 visits/s. The original read mix offered some 30 to 60 requests/s. At 6 visits/s with a full page of decisions and two thumbnails per visit, #686 offers about 116 requests/s. Check the achieved pages/s and the queue's own p95 before drawing conclusions. A held stage at the top rate only establishes a lower bound for this workload.

## Before a run

**Staging requires a separate go-ahead from the maintainer.** [ADR-085](../adr/085-staging-load-sessions.md) covers the staging job. Confirm the run window and limits before each test. Never target production. These steps are for the authorized operator. Start [cleanup](#after-the-run) on any abort, including a failed setup.

1. **Reserve a quiet window.** Confirm in App Store Connect and Google Play Console that no submission is awaiting or undergoing review, including beta review. A production build can send reviewers to staging ([store review](store-review.md)). If either status is unknown, defer. Agree a pause with the team on testing, demos, submissions, deploys, infra applies and manual resets through cleanup. Warn about temporary restarts and potential 5xx alerts.
2. **Check the reset.** `gh run list --workflow demo-reset.yml --limit 3` must show the latest nightly run completed successfully. Check Actions for queued or running work. Leave time to restore staging before the next reset (scheduled 02:17 Helsinki, often late), midnight in Helsinki or the API's 04:00 jobs. A manual load run shares no workflow lock with them.
3. **Verify the target.** Record the intended commit. Check `curl -fsS https://api.staging.kuutti.app/health` for that commit, healthy API and database, current migrations, `trustedProxy=cloudfront` and `originProof=valid`. Verify the staging API service has one running task and no rollout pending. For #686 check that its image contains `dist/demo-load.js` and use the same revision of the laptop script. Matching must already be open.
4. **Take a baseline.** With the maintainer’s [AWS profiles](../../infra/README.md#tools), verify the account and region. Record UTC time, version, current route latency, free memory, 5xx, API CPU, RDS connections and both CPU credit balances ([monitoring](#while-it-runs-what-to-watch)). Require `OK` for `kuutti-staging-memory-low` (#77, 200 MB), both staging CPU credit alarms and `kuutti-staging-api-5xx`. Stop on missing metrics, low credits or unhealthy services.
5. **Choose the run.** For [#686](#staging-queue-test) leave the existing demo population alone and use temporary drivers only. For a test without decisions see [Sessions](#sessions). Record the planned rates and get the maintainer’s limit under ADR-026 §5.
6. **Record the actual limit.** Read `aws ssm get-parameter --region eu-central-1 --name /kuutti/staging/rate-limit-per-minute --query 'Parameter.[Type,Value,Version]'` and `curl -fsS -D - -o /dev/null https://api.staging.kuutti.app/ponds/counter | grep -i '^ratelimit-limit:'`. Save the previous numeric String or confirmed `ParameterNotFound` (default 120) and the effective header. Resolve any error or discrepancy first.
7. **Apply only the agreed change, if needed.** The authorized maintainer uses `kuutti-admin` to set only that staging String, with `--overwrite` only if it existed. Record the new version and value. In a staging Session Manager shell identify the single `staging-api-…` service with `sudo docker service ls` and run `sudo docker service update --force <staging-api-service>`. Wait for convergence, repeat the health and limit checks and identify the replacement task. Do this before starting the fixture or monitoring its container.
8. **Record the edge rule and exempt only the runner.** The WAF rate rule applies at 2,000 requests per address in five minutes (ADR-067). In a dedicated Bash shell on the laptop, use the staging exception for the approved window. Record the original set and runner IPv4 privately outside Git. Keep the shell open through restoration. If another run owns the set or you cannot verify the address, defer. Do not copy addresses to the issue or repository.

   ```bash
   set -o pipefail
   umask 077
   tmp=$(mktemp -d) || exit 1
   printf 'Private directory %s\n' "$tmp"
   edge=kuutti-staging-edge-unlimited
   staging_waf() { aws --profile kuutti-operate --region us-east-1 wafv2 "$@" --scope CLOUDFRONT; }
   id=$(staging_waf list-ip-sets --query "IPSets[?Name=='$edge'].Id" --output text)
   staging_waf get-ip-set --name "$edge" --id "$id" --output json > "$tmp/before.json"
   jq '.IPSet.Addresses' "$tmp/before.json"
   curl -4fsS https://checkip.amazonaws.com > "$tmp/address" &&
     runner=$(cat "$tmp/address") && printf 'Runner %s\n' "$runner"
   ```

   Check each command succeeded and the baseline is empty. A nonempty set needs coordination first. Verify `runner` is the single expected IPv4 address without a suffix. Use the original lock token so any intervening edit stops the update.

   ```bash
   restore_staging_edge() {
     staging_waf get-ip-set --name "$edge" --id "$id" --output json > "$tmp/current.json" || return 1
     jq -e '.IPSet.Addresses == []' "$tmp/current.json" >/dev/null && return 0
     jq -e --arg own "$runner/32" '.IPSet.Addresses == [$own]' "$tmp/current.json" >/dev/null || return 1
     staging_waf update-ip-set --name "$edge" --id "$id" \
       --lock-token "$(jq -er .LockToken "$tmp/current.json")" --addresses '[]'
   }
   jq -e '.IPSet.Addresses == []' "$tmp/before.json" >/dev/null &&
     staging_waf update-ip-set --name "$edge" --id "$id" \
       --lock-token "$(jq -er .LockToken "$tmp/before.json")" \
       --addresses "${runner:?set the verified runner IPv4}/32" &&
     trap 'restore_staging_edge || echo "Check staging WAF immediately" >&2' EXIT
   staging_waf get-ip-set --name "$edge" --id "$id" --query 'IPSet.Addresses'
   export NODE_OPTIONS=--dns-result-order=ipv4first
   ```

   Require exactly the expected /32. Wait at least a minute for propagation. OpenTofu ignores changes to the set contents but an apply during this window could copy them into state. Restore and verify the baseline even on interruption.

## Staging queue test

**Procedure for #686.** Complete [Before a run](#before-a-run) first. Use an awake laptop on a stable connection. Start [monitoring](#while-it-runs-what-to-watch) first. Keep both terminals open. No sign-in, session file, demo reset, population replacement or photo upload is part of this test.

1. **Laptop, from the repository root in the shell above.** Run Node directly. Keep stdin attached. Only the ordered token digests go to stdout. Prompts and results go to stderr. Keep the private directory path for the second terminal.

   ```bash
   node scripts/load-smoke.ts --target https://api.staging.kuutti.app --confirm-staging \
     --decide --staging-drivers 300 --rates 0.25,0.5,1,1.5,2,3,4,6 --stage 60 > "$tmp/hashes"
   ```

2. **Second terminal on the laptop.** Wait for the first terminal's prompt. Set `tmp` here to the private directory printed in the first shell. Check the file has 300 distinct lines of 64 lowercase hex characters. Never paste an access or refresh token into Session Manager, which records input and output. From the repository root on macOS, validate and copy only the digests in order, then enter the verified staging server ([the staging demo](../../infra/README.md#the-demo-on-staging-141-adr-018)).

   ```bash
   awk 'length != 64 || /[^0-9a-f]/ || seen[$0]++ {bad=1} END {exit (bad || NR != 300)}' "$tmp/hashes" &&
     pbcopy < "$tmp/hashes" &&
     instance=$(tofu -chdir=infra/envs/staging output -raw instance_id) &&
     aws --profile kuutti-operate --region eu-central-1 ssm start-session --target "$instance"
   ```

   On staging identify the current API task again. Type these commands to preserve the clipboard. Replace `<staging-api-container>` with that one name.

   ```sh
   sudo docker ps --format '{{.Names}}' | grep '^staging-api'
   sudo docker exec -it <staging-api-container> node dist/demo-load.js --env staging run --drivers 300
   ```

3. **At the job's input prompt only**, paste the digest lines within five minutes, then enter `start` on a separate line. Leave the job running without any further input. Even an empty line after activation triggers cleanup. Verify its counts before starting traffic. It adds 5,000 generated accounts (seed 73) alongside the demo. Incomplete profiles and older consents mean roughly 4,000 new people should be eligible. Record `added`, `eligible` measured by `subjectsOfPond`, the pre-existing eligible count (`totalEligible - eligible`), the combined `totalEligible` and `expiresAt`. Check that 300 new, eligible accounts have sessions. Each driver has two approved placeholder photos. Signatures are exercised, with no objects to download. Other testers could see missing images during this window.
4. **Laptop, first terminal.** Only after activation and all checks, type `ready` and press Enter. Anything else cancels before requests. The script verifies the API, every driver's distinct account in this run and the two approved photos before the first stage. It never refreshes these sessions. After those checks, the 15-minute sessions must have more than the eight minutes of stages plus 30 seconds remaining. A late start is refused. Clean up before a fresh attempt. An expired session stops the test. Never resume with saved digests.
5. **Watch the run** using [the metrics below](#while-it-runs-what-to-watch). Stop on lost monitoring or connection, low memory, a health regression, an overlapping job, review or other use. On completion or interruption, [clean up immediately](#after-the-run). A terminal closing or the laptop stopping does not prove fixture removal.

**Interpreting the target.** At one page per visit, 50 drivers per visit/s cover the velocity budget, so 300 support the 6/s target. The cap of 400 permits at most 8/s. Under the same bad-hour assumption 10,000 people would generate about 11.1 visits/s at peak and need at least 556 drivers. This test cannot establish that capacity or the number of simultaneous users.

## Sessions

**Session files for reads.** Skip this section for the [staging queue test](#staging-queue-test). For the older staging recipe each session comes from a Telia test person (ADR-018) through the product's sign-in. Make them by hand with `curl`. Keep the refresh tokens outside every git work tree, one a line under a line naming the target. Give staging and local files separate paths.

```sh
api=https://api.staging.kuutti.app; file=~/.kuutti-load-sessions-staging
# a rehearsal here: api=http://localhost:3000; file=~/.kuutti-load-sessions-local (the bank is the mock)
[ -e "$file" ] || (umask 077; printf '# target %s\n' "$api" > "$file")
verifier=$(openssl rand -hex 32)
challenge=$(printf %s "$verifier" | shasum -a 256 | cut -d' ' -f1)
curl -sS -o /dev/null -w '%{redirect_url}\n' "$api/auth/start?platform=ios&locale=fi&code_challenge=$challenge"
```

1. Have the exchange below ready to paste. Open the printed address in a private browser window with the developer tools' network tab open, and sign in at the test bank as one of the test persons (`docs/vendors/telia.md` 1.4; locally, the mock bank's buttons are the personas).
2. The last request, `/auth/callback`, answers 302 to `fi.kumpa://auth?code=…`, which the browser cannot follow. Copy the code, 43 characters, from its `Location`.
3. Exchange the code **within sixty seconds of the callback**. After that, the exchange answers `auth_code_used`, and the sign-in starts again from the top:

```sh
read -r code                              # paste the code
curl -sS -A kuutti-load-smoke "$api/auth/exchange" -H 'content-type: application/json' \
  -d "{\"code\":\"$code\",\"verifier\":\"$verifier\"}" \
  | node -e 'const a = JSON.parse(require("fs").readFileSync(0, "utf8")); if (!a.refreshToken) { console.error(a.error?.code ?? "no session"); process.exit(1); } console.log(a.refreshToken)' >> "$file"
```

On staging eight of the test persons sign in (`docs/vendors/telia.md` 1.4): Sanna, Noa, Onni and Aino at Nordea's demo (`DEMOUSER4`, `DEMOUSER3`, `DEMOUSER1`, `DEMOUSER2`), Kerttu at Säästöpankki, Tapio at OP and Ilona at Aktia (their codes are in the same section), and Helmi at Telia's Mobiilivarmenne emulator (`0401234567`, prefilled), which sends itself on after ten seconds. After the bank, Telia's bed asks to pass the person's data on: VAHVISTA. Of the eight, six have complete profiles since #560, so theirs are the reads that walk the pool: Helmi has no photos, and Aino is the bed's newcomer since 20/12/2026, with no profile but what somebody who walked in as her that day left. While a store's review runs, Sanna and Onni are the reviewers' (`docs/runbooks/store-review.md`): leave them out of the file. The nightly demo reset erases the personas, and their sessions with them (ADR-018 §8), so a file made on staging lives until the next reset: sign the test persons in on the day of the run, after that day's reset has run. Its schedule says 02:17 Helsinki time, and GitHub has started it hours later.

Repeat this for each test person with a live account, and for most of them more than once. More sessions add no budget: a person's budget is the account's, and all of its sessions share it. But every signed-in request writes its own session's row (`last_used_at`), and five thousand people write five thousand rows. Seven sessions would put all of the run's writes on seven rows. The script goes round an account's sessions, so two to four each spread that write at no cost to the budget. Each sign-in spends one start of the doors' sixty a minute (ADR-026 §4) and adds a `kuutti-load-smoke` device to that person's sessions.

**How the script uses the file:**

- At its start it rotates every token and writes the new one back before it asks for the next, so the file serves the next milestone too: a session lasts while the smoke runs at least every ninety days, and a year after its sign-in at most (ADR-058). A session the API refuses is commented out with the day, not deleted, and the script says which line.
- Before it asks anybody anything, it refuses:
  - a file without its `# target` line, or one naming another API than `--target`. An API answers another's token the same as an ended one (`session_revoked`), so without the check, a file pointed at the wrong API would lose every session;
  - a file inside any git work tree, this checkout's or another's;
  - a file others can read, a line that is not a refresh token, and two tokens of one session, the same one twice among them (any earlier token of a session presented again ends it, ADR-059).
- It never prints a token, an account or a photo id.

A file written before #490's deploy holds refresh tokens of the old shape, 43 characters with no dot, and the script refuses its first one as not a refresh token before it asks anybody anything. Those sessions are gone anyway, since the deploy deleted every session (ADR-059): delete the file and sign the test persons in again as above.

Never put a phone's session in the file: rotating it would sign the phone out at its next refresh (reuse, #35). The file holds bearer tokens for test persons; delete it when a milestone's runs are done unless it is to be kept.

**Local files for `--decide`.** On a local database use only sessions of people generated by `demo:population`. Mark the file under its target line.

```
# target http://localhost:3000
# synthetic population
<one refresh token a line, at most 400>
```

The local marker is the operator's assertion. Never mark a file containing a test person's session. No bank login maps to these generated people (ADR-014). In a local database session rows can be written as in route tests. On staging a deciding run refuses files and requires the separate temporary job in [ADR-085](../adr/085-staging-load-sessions.md).

The local pool needs complete profiles. Without photos only the cast is complete. For the 24/12/2026 laptop measurement two placeholder photo rows (`PLACEHOLDER_PHOTO_PREFIX`) were added by hand to each profile in the local database. The staging job supplies its own placeholder rows.

## The limit

The script plans each stage against the budgets the API reports in `RateLimit-Limit`, taking at most 40 % of each window, and refuses a plan that would take more. The other 10 % up to half is for the sessions' opening requests and a persona's own phone, so a stage planned to the full ceiling does not trip the rest at half (below). The refusal names the most visits a second the sessions allow, and the `rate-limit-per-minute` a plan needs. With six accounts and the default 120 a minute, that is about 0.9 visits a second for the recipe below, and 0.37 for a short stage whose every visit has the photos screen and the queue. Each socket's upgrade counts on the address too, and is never given back (below): with the recipe's 24 sockets, the default allows about 0.53.

**For the #686 run**, 300 drivers with two photos, 16 concurrent requests, no opening refreshes, no sockets and a peak of 6 visits/s need at least **265/min** in `planOf`. The address sets the limit. Allow 90 exchanges a minute (one per four visits) and 16 requests in flight. Dividing 106 by 0.40 gives 265. A temporary **300/min** is an example for the maintainer to approve under ADR-026 §5. Verify the actual budget on the API. A change relaxes both the address and per-account limits for everyone on staging and needs a restart to apply and another to restore.

## The run

For #686 use [Staging queue test](#staging-queue-test). The separate example below exercises repeated reads with test persons and idle sockets.

```sh
pnpm load:smoke -- --target https://api.staging.kuutti.app --confirm-staging \
  --sessions ~/.kuutti-load-sessions-staging --rates 1,2,4,6,8 --stage 60 --sockets 24
```

The recipe's 24 sockets are four for each of the six accounts, the most the script opens.

| option | what it does | default | at most |
|---|---|---|---|
| `--target` | the API: `http://localhost:3000` (or `127.0.0.1`, `[::1]`), or `https://api.staging.kuutti.app` | required | |
| `--confirm-staging` | required for staging, refused anywhere else | | |
| `--sessions` | session file for reads or local decisions. With neither file nor drivers the run sends the public part alone | none | 50 sessions, 400 for synthetic people |
| `--staging-drivers` | temporary accounts for `--decide` on confirmed staging only. Incompatible with `--sessions` | none | 50–400, at least 50 per visit/s at peak |
| `--rates` | visits a second, one stage each | `0.5` | 8 stages, 50 a second each |
| `--stage` | seconds per stage | 60 | 300, and 600 for the whole run |
| `--sockets` | idle chat sockets (`GET /ws`, #349) distributed over sessions from either source. They open in batches of `--concurrency` before the first stage, sign in with their first frame, resume no conversation and answer pings | none | 200, and 4 per account |
| `--decide` | decide each card as above. Requires a marked synthetic file locally or `--staging-drivers` on staging | off | |
| `--concurrency` | requests in flight | 16 | 64 |
| `--stop-p95` | the p95 in ms past which a stage has bent | 1000 | 10,000 |
| `--self-test` | the command line, the refusals, the sums, and runs against a stand-in on this computer of every guard below (CI's lint job) | | |

What it refuses before any load:

- Production, by either of its names (`api.kumpa.fi`, `api.kuutti.app`), and any other host but these two.
- `APP_ENV=production` in its own environment, and an `APP_ENV` that disagrees with the target.
- A sessions file it must not take (above).
- `--decide` with the wrong source. Locally it requires `# synthetic population` in the file. On staging every driver must have a distinct account in this run and exactly two approved photos, checked via `/auth/session` and `/photos`.
- More file sessions than 40% of the address's window. Each opening refresh counts as a public request. The refusal names the `rate-limit-per-minute` needed.
- `--sockets` without sessions from either source, and more sockets than four for each account the sessions are of. The API holds five an account and closes the oldest for a sixth (`too_many_sockets`), which must never be a persona's own phone.
- An API that does not answer `/health` as ours and ready.
- An API that does not serve `/openapi.json`, which production alone withholds (`app.ts`).
- A plan over the budgets (above).

It exits 0 when it ran, 1 when it refused, and 2 when a guard stopped it. A run that ran prints its row whether a stage bent, was not measured, or neither. After an exit 2 the numbers are not a measurement, and there is no row.

A local run (`pnpm env:up`, `pnpm demo:reset`, sessions from the mock bank in their own file) is a rehearsal of the procedure. It measures a laptop, not the box.

## The budgets it keeps

The run's whole rate comes from one address. What it does to each budget:

| budget | on staging | what the run spends |
|---|---|---|
| the sign-in doors, `/auth/start` and `/admin/auth/start`, per address (ADR-026 §4) | 60 a minute | nothing. The run never starts a sign-in, so it cannot lock a persona out, and `auth_request`'s ceiling (§6) is untouched. File sessions use one earlier sign-in each. Temporary drivers use none |
| the address until a guard admits a request (§1, §2) | `rate-limit-per-minute` defaults to 120. With verified CloudFront proof the API uses the viewer's address (ADR-066) | public requests include the simulated exchange, the counter check and one refresh per file session. Signed-in requests count until admitted and charged to the person. Each socket upgrade counts once, since authentication happens in its first frame. The 40% plan reserves the full concurrency and socket counts |
| each person: every request a guard admits, per account across its sessions (§1, §3) | the same number | visits go round the accounts, planned to 40 % of each account's window, so a persona's own phone keeps more than half |
| the chat's sockets per account, `WS_SOCKETS_PER_ACCOUNT` (#349) | 5, the sixth closing the oldest | at most 4 per account, so a persona's own phone keeps its socket. While they are open the persona shows as online to its matches, as the app would |
| the exposure budget, per account per Finnish day (ADR-008 §1, `photo_fetches_per_day`) | thumb 600, card 0, full 60, and `exposure_cards_per_day` 0, where 0 is off (ADR-062 §9) | thumbnails only, at most 60 per account per run, spread over the run; card and full never. The queue's reads serve cards, which are recorded and meet no ceiling |
| the alarms that shadow-ban a reader (ADR-041, ADR-062 §9) | 30 reads of the queue a minute; 300 different people's cards in 10 minutes | the reads are planned to 40 % of the first, on one visit in Q. The second a run without `--decide` never nears: it decides nothing, so an account is served the same undecided cards all day, at most a page of people. With `--decide` every read serves ten new people, so the reads are planned to 40 % of the second as well, a page every fifty seconds an account. The third, 1,500 card photos in 60 minutes, it never touches |
| the day's likes and the person's turn (`like_budget_balanced`, `your_turn_limit`) | 10 likes a day and 8 conversations awaiting the person's turn | zero without `--decide`. With it, at most one like per page within the synthetic population while the account has likes left. A 429 stops the run. A turn refusal leads to a pass and the account passes from then on |
| the 5xx alarm, `kuutti-staging-api-5xx` | five in five minutes | the run stops sending at its third server error or unanswered request. The requests already in flight, up to `--concurrency`, still finish, and at the bend they tend to fail together (a full pool fails every waiting request). So the alarm may mail at the bend: that is expected, and announced |
| the edge's rate rule (#41, ADR-067) | 2,000 requests from one address in five minutes, a signed photo's path and the two sign-in starts not counted | nothing, once the runner's address is in the allow list (Before a run, step 8). Without it the edge answers 429 `rate_limited` with `"requestId":"edge"` within the run's first minutes, and the run stops there, as at any 429 |

The plan is backed by guards as the run goes:

- An answer with less than half its window left (`RateLimit-Remaining`) rests that budget for a window: the person's on a signed-in route, the address's on a public one. The stage counts what it held back, and a stage that held back more than 1 % of its parts is not measured.
- The first 429 of any kind stops the run with exit 2: `rate_limited`, or `photo_budget_exceeded`, whose alarm counts 100 a day.
- So does the first 401 of a session.
- So does a socket that does not open, or that the server closes during the run. The script names the socket by its number, with the close code and the error frame's code; a refused upgrade, a 429 from the address's limiter among them, shows only as a failed connection (Node's client sees no status). On 10/11/2026 one of the first run's 24 failed so before the API saw it: the log had the other 15 of its batch and no refusal, and the same run again opened all 24. When the log has nothing for the socket, run once more before reading it as the box's.

## While it runs: what to watch

The script prints each stage's start in UTC. Its p95 includes the network to CloudFront. Compare it with server metrics in CloudWatch for the same minutes. Use the maintainer's [AWS profiles](../../infra/README.md#tools), Read for metrics and Operate for Run Command. On the laptop set `instance=$(tofu -chdir=infra/envs/staging output -raw instance_id)` and verify the staging target.

- **The box's own p95 per route:** the Logs Insights saved query `kuutti-staging/p95-duration-by-route` over the run's window. Its `durationMs` starts when Hono takes the request, so it leaves out the time a request waited for the event loop.
- **The event loop.** One Node process runs the API. JSON, zod, logging and URL signatures use one JavaScript thread. A saturated thread can look like 50% EC2 CPU on two cores. Compare container CPU with route and client p95. Network, scheduling and queuing all affect the client measurement. Subtracting two percentiles cannot isolate event loop delay.
- **Postgres connections.** Compare RDS `DatabaseConnections` with the API's `DB_POOL_MAX` (10 unless set). Include the fixture job and other connections in the baseline. A flat count alone cannot establish pool saturation.
- **The database.** Record RDS `CPUUtilization` and `CPUCreditBalance`. Check the actual instance sizes and credit levels. Staging results do not establish production capacity.
- **The box:** EC2 `CPUUtilization` and `CPUCreditBalance` (a t4g.small, two cores; see the event loop above), and the free memory of #77's metric. EC2 sends staging's every five minutes (basic monitoring), one or two points for a whole run, so read the box from inside as well, every ten seconds through the run: the api container's CPU, where 100 % is one core flat out (the event loop), and each core's busy share. The command below prints both, through Run Command, the way the headroom document reaches the box (`infra/README.md`), with nothing to type on it. It follows the container it finds at its start, so start it after any restart of the API.
- **The sockets:** they open just before the first stage. Each holds some memory on the box, and the API checks its session at every ping, every 30 s, so 24 sockets add about one session read a second to every stage.
- **sharp:** not driven (below).

```sh
# Set from and to to the actual UTC start and end times, including the baseline.
aws --region eu-central-1 cloudwatch get-metric-statistics --namespace AWS/RDS --metric-name DatabaseConnections \
  --dimensions Name=DBInstanceIdentifier,Value=kuutti-staging --statistics Maximum \
  --period 60 --start-time "$from" --end-time "$to"
```

The same command with `--metric-name CPUUtilization` and `CPUCreditBalance` covers the database. With `--namespace AWS/EC2 --dimensions Name=InstanceId,Value="$instance"` it covers the box, five minutes a point.

Start sampling after any restart and before fixture setup. Use the private laptop directory from [Before a run](#before-a-run). Check the command status and capture live health and alarms separately. Allow 15 minutes for sampling and verify coverage before using the results.

```sh
cat > "$tmp/box.sh" <<'SH'
ctr=$(docker ps --format '{{.Names}}' | grep -E '^staging-api' | head -1)
cpu() { awk '/^cpu[0-9]/ { t = 0; for (i = 2; i <= 9; i++) t += $i; print $1, $5 + $6, t }' /proc/stat; }
prev=$(cpu); end=$(($(date +%s) + 900))
while [ "$(date +%s)" -lt "$end" ]; do
  sleep 8; api=$(docker stats --no-stream --format '{{.CPUPerc}} {{.MemUsage}}' "$ctr"); now=$(cpu)
  cores=$(paste -d' ' <(echo "$prev") <(echo "$now") | awk '{ printf "%s %d%% ", $1, 100 * (($6 - $3) - ($5 - $2)) / ($6 - $3) }')
  prev=$now; echo "$(date -u +%H:%M:%S) api $api | $cores"
done
SH
cid=$(aws --profile kuutti-operate --region eu-central-1 ssm send-command --instance-ids "$instance" --document-name AWS-RunShellScript \
  --parameters "{\"commands\":[\"echo $(base64 < "$tmp/box.sh" | tr -d '\n') | base64 -d | bash\"],\"executionTimeout\":[\"960\"]}" \
  --query Command.CommandId --output text)
# after the run:
aws --profile kuutti-operate --region eu-central-1 ssm get-command-invocation --command-id "$cid" --instance-id "$instance" --query '[Status,StandardOutputContent,StandardErrorContent]' --output text
```

## After the run

Do these steps even after a refusal, a failed setup or an interruption. If one fails, continue independent recovery steps and alert the maintainer. Keep staging reserved until verified.

1. **Stop the laptop runner.** If the staging job is active, type `cleanup` and verify `removed` is 5,000 after committed setup. EOF, Ctrl-C or 15 minutes on the job also trigger a cleanup attempt. Stopping only the laptop leaves the job running.
2. **Verify recovery.** After a disconnect, hard kill or uncertain fixture cleanup, reconnect to the current staging API task and run the idempotent command below. It refuses while a job holds the lock. Reconnect to the active job if possible or wait for its timeout. Verify a repeat reports zero. Cleanup checks the generated subject, identity hash and absence of bank authentication. Escalate partial counts or unidentified rows. Never clear by prefix or run a demo reset as cleanup.

   ```sh
   sudo docker exec -it <staging-api-container> node dist/demo-load.js --env staging cleanup
   ```

3. **Restore the edge.** If the exception was installed, run the following in the dedicated laptop shell. The function uses a fresh lock token and only removes a sole matching entry. Verify the original empty list before removing the exit trap. If the shell was lost, reconstruct the variables and function from step 8 using the saved original address. Coordinate any unexpected entries with the maintainer and preserve them.

   ```bash
   restore_staging_edge &&
     staging_waf get-ip-set --name "$edge" --id "$id" --output json |
       jq -e '.IPSet.Addresses == []' && trap - EXIT
   ```

4. **Restore the actual limit.** If changed, verify that the parameter still has this run's value and version. Resolve any intervening edits with the maintainer. With `kuutti-admin` in `eu-central-1`, restore the previous numeric String on `/kuutti/staging/rate-limit-per-minute` using `ssm put-parameter --overwrite`. Only if the parameter was absent before the run, use `ssm delete-parameter` for that exact name instead. Recheck the parameter, force the staging API service update again and verify the original `RateLimit-Limit` header.
5. **Verify the service.** Check the commit, health, task count, alarms, free memory and both credit balances against baseline. Inspect `kuutti-staging/errors-by-route` for any 5xx. Tell the team the outcome, any ongoing issues and when testing can resume. Clear the clipboard and remove the private files after rollback verification.
6. **Record the evidence.** For a measured run put the script's row in [the table](#the-table) with UTC window, milestone, commit, server metrics and the first bottleneck supported by evidence. Include eligible counts, Q, achieved pages/s, queue p95, decisions, prevented likes, empty or skipped pages, errors and drops alongside the row. Distinguish the last stage held, the first bend and any unmeasured stages. Record a refused or interrupted attempt separately, without a capacity claim. Leave out digests, tokens, addresses and account IDs.

## The table

One row per milestone run. "held" is the last stage that held, and "bent" the first that did not, or the stage that was not measured, with why. A stage's cell is its visits a second, the requests answered a second, and the p95 in ms, all the script's; any parts held back or timeouts follow in brackets. "grid" is the photos screen's share: one visit in N, and the signed URLs a visit. "walk" is a deciding run's (`--decide`): one visit in Q went through a page, then the pages read a second and the p95 in ms of the queue's read alone, both of the stage that held (of the one that ended the run where none did); `-` for a run that decided nothing. "sockets" is how many of the chat's sockets were open at the end of the run, of how many it held, or `-` for a run without `--sockets`; a socket lost stops the run without a row, so in a row the two agree. They are idle, at most four an account, so the count is a lower bound: the box held at least that many while it served the rate, where five thousand people with the app open would hold thousands. The limit is `rate-limit-per-minute` during the run.

| date | milestone | version | target | accounts · sessions · limit | grid: 1 in N · URLs a visit | walk: 1 in Q · pages/s · read p95 ms | sockets: open of held | held: visits/s · req/s · p95 ms | bent: visits/s · req/s · p95 ms (why) | log p95 ms at the bend | first to bend | DB connections, max | box CPU % · free MB | DB CPU % · credits |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-10 | R1 Tech hygiene | 0.118.3-11a0210 (11a0210) | staging | 6 · 7 · 3000 | 1 in 21 · 0.29 | - | 24 of 24 | 8 · 44.1 · 100 | - (did not bend up to 8) | - | nothing; the DB pool at its 10 from 4 | 10 | api 13–28 % of a core at 6–8 (EC2 17 %, five minutes) · 424 | 11.6 · 288 |
| 2026-11-10 | R1 Tech hygiene | 0.118.3-11a0210 (11a0210) | staging | 6 · 7 · 3000 | 1 in 48 · 0.13 | - | 24 of 24 | 20 · 107.4 · 69 | - (did not bend up to 20, the script's cap) | - | nothing; the api at 63 % of a core at 20 | 10 | api 38–63 % of a core at 20 (EC2 32 %, five minutes) · 432 | 18 · 288 |
| 2026-11-10 | R1 Tech hygiene | 0.118.3-11a0210 (11a0210) | staging | 6 · 7 · 6500 | not recorded | - | 24 of 24 | 50 · 261.4 · 228 (27 of 3,000 visits dropped) | - (held at 50, the cap of #652's script; the bend lies just past it) | 109, then 256, at 50 | the API's one core, full at 50 (the event loop) | 10 | api 86–109 % of a core at 50 (EC2 54–59 %, five minutes) · 412 | 41 · 285 |

## Past the one core

The first run found the API's one core the first to give, at nine times the bad hour. When that margin is spent, the obvious lift is a second API process, by Node's cluster or a second container. It is not free: the API keeps some of its guards in the memory of its one process, and a second process halves each of them, with nothing to say so.

- **The request limits.** The address's, each person's and the sign-in doors' budgets are fixed windows in the process (`apps/api/src/lib/rate-limit.ts`, TD-3, ADR-026 §1 and §4). Two processes give every address and every person twice the budget, and every address twice the doors' starts.
- **The velocity rule on the queue.** Its count of an account's reads lives in the process (`queue_reads` in `apps/api/src/safety/automatic.ts`, ADR-041 §3), so two processes split it, and a scraper takes twice the reads before the shadow ban. The photo rules count the fetch log in the database and are not split; neither is the exposure budget, nor anything else the database holds.
- **The chat's presence.** The open sockets are a map in the process (`apps/api/src/chat/presence.ts`, ADR-031 §9). Each process would know only its own: an account could hold five sockets on each, the online mark would show only for sockets on the same process, and a push would no longer be spared for somebody whose app is open on the other one (#102). The message push's spacing is in the process too (`message_push_min_interval_minutes`, `apps/api/src/notifications/push.ts`), so a conversation could push once from each. Delivery itself would work, since LISTEN/NOTIFY reaches every process that listens.
- **The night's jobs.** They run on one timer in the process (`apps/api/src/jobs/nightly.ts`), with no lock: only the migrations take an advisory lock (`boot.ts`). Two processes would run every job twice.

A restart or a deploy already empties the first three, so their loss is the same as on every deploy, only for good. Before a second process, then: the limits and the queue's count where both processes see them (a table in Postgres, not a new service, TD-3), presence the same way or the chat's sockets pinned to one process, and the night's jobs under an advisory lock. Nothing of that is needed while the ceiling stands at nine times the bad hour; it becomes needed when a run's held column comes within twice the bad hour's 5.6 visits a second, or the bad hour itself is raised (#689).

## What the run leaves out, and what would make it needed

- **The sign-in's start and the bank's callback.** A start writes an `auth_request` row and has a request object signed, and the doors let one address start sixty a minute. The callback is the bank's. This would be needed for a launch's sign-up wave: then a measure of the start alone, within the doors, apart from this run.
- **The refresh.** In the bad hour many app openings would also send `POST /auth/refresh`, a public request that rewrites two uniquely indexed hashes on the session. Temporary drivers never refresh. A file run refreshes each session once at the start. Losing a rotation response would leave a retired token in the file, and presenting it again ends the session (#35). Consider a separate refresh stage with disposable sessions if the database bends first.
- **Uploads, sharp's concurrency.** The pool re-encodes `IMAGE_CONCURRENCY` pictures at once (the core count, two on staging's box) and refuses the next with 503 `media_busy` rather than queue it. So its ceiling is known by construction, and the time a picture takes is `POST /photos`'s `durationMs` in the log. A driven upload would add photos to the test persons, cost three Rekognition calls each on staging (two when the scene call fails), and count its refusals toward the 5xx alarm. This would be needed before a launch, when people onboarding upload three to six pictures each: then an upload stage with the alarm in mind.
- **Writes** to the profile, the preferences or the consents. They would change the test persons' answers, which the demo shows. The queue's read does write: an account's first read of a Finnish day opens its log and adds the first people, and every card served goes on the shown record. An entry nobody displayed is deleted by that person's next day's first read; the shown record stays, as any card's does.
- **Repeated pool walks on staging.** The 24/12/2026 laptop measurement used 5,049 accounts. Repeated reads by the staging test persons leave their cards undecided and usually reuse a page. A full-size staging measurement remains open before launch (#686). The [procedure](#staging-queue-test) requires the deployed job and a clear review window.
- **The chat's traffic.** The chat's sockets are held idle, at most four an account, so their count is a lower bound of what the box holds (above). No message is sent, read or pushed through them: sending would write the test persons' conversations, which the demo shows. This would be needed once people use the chat more than the profile: then a stage that sends and reads messages between test persons made for it, and sockets for many more of them.
- **Many addresses.** The run comes from one, so the address limit it meets is the runner's, not five thousand people's.
- **Many people.** On 10/11/2026 staging held 106 complete people. The six driving accounts repeatedly updated the same session rows and contended on the same per-account locks. The #686 run spreads requests across 300 accounts and adds 5,000 accounts alongside the demo. This changes database caching and contention. A 10,000-account population or 10,000 active users would require another experiment.
