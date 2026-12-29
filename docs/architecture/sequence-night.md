# The night's jobs, step by step

<!-- draws
apps/api/src/index.ts
apps/api/src/failover.ts
apps/api/src/jobs/nightly.ts
apps/api/src/boot.ts
apps/api/src/notifications/inactivity.ts
apps/api/src/identity/repo.ts
infra/modules/observability/
-->

What the API does at night, from the system's side: the timer that runs inside the API's own process at 04:00 in Helsinki, the eighteen jobs it runs one after another, what each reads and writes, and how a failed job reaches the maintainer's mailbox through the log and an alarm. It is written for a contributor who adds or changes a job, and for whoever answers the alarm. There is no cron and no second process: the jobs are listed in the API's boot and run by a timer in the same process as HTTP and the socket. This view draws ADR-006 §2 and §6, ADR-008 (the fetch log's year), ADR-013, ADR-015, ADR-024 §5, ADR-030 §8, ADR-031 §8, ADR-044 §7, ADR-062 §1 and §13, ADR-076, ADR-079, ADR-084 and ADR-086. Nothing of the queue is built at night: the first read of a Finnish day opens a person's log, and what the night does for queue days is delete those past their year.

Dashed arrows in part 1 show the proposed recovery changes (#741). Mermaid's sequence diagrams take a message's words as they are, so the labels are not in quotes, and they name an environment as `{env}`, staging or prod.

## The jobs, in order

"Everywhere" means the API on a developer's machine, in staging and in production. Only the process eligible to serve arms the timer under the proposed recovery plan (#741).

| # | Job, as the log names it | Where the work lives | Reads | Writes | Runs |
|---|---|---|---|---|---|
| 1 | `sweep-sessions` | identity | sessions, sign-in attempts, pending reminders | keeps the latest use for each pending reminder and deletes ended, expired and erased sessions and expired sign-in attempts | everywhere |
| 2 | `sweep-admin-sessions` | identity | staff sessions | deletes expired or revoked staff sessions, each member's newest kept | everywhere |
| 3 | `end-suspensions` | safety | sanctions | lifts each suspension past its day, settles the account | everywhere |
| 4 | `pond-counter` | jobs | accounts, profiles, photos, preferences | the day's figures, one row | everywhere |
| 5 | `invitation-count` | rewards | invitations, accounts, consents, profiles, photos, preferences | invitations counted, both people's reward units, the notices | everywhere |
| 6 | `prune-queue-days` | matching | queue days | deletes the queue days of days over 365 days back, their entries and relaxations with them | everywhere |
| 7 | `reject-unreviewed-photos` | media | profile photos in the human queue | rejects those waiting past `photo_queue_reject_days` as not reviewed | everywhere |
| 8 | `reject-unreviewed-voices` | media | voice answers in the human queue | rejects those waiting past `photo_queue_reject_days` as not reviewed | everywhere |
| 9 | `prune-photo-check-notes` | safety | the photo check's notes | deletes notes older than twelve calendar months | everywhere |
| 10 | `prune-photo-access` | media | the fetch log of signed photo URLs | deletes rows older than 365 days, every account's | everywhere |
| 11 | `prune-voice-access` | media | the log of links to voice answers | deletes rows older than 365 days, every account's | everywhere |
| 12 | `prune-reports` | safety | reports, their frozen copies, erased senders' sent photos | deletes reports older than 365 days, then the photos no copy holds, then their objects | everywhere; the objects where media is configured |
| 13 | `prune-audit-log` | safety | the staff-action log | deletes rows written more than five years ago, through the database's own `audit_log_prune()` | everywhere |
| 14 | `archive-silent-conversations` | chat | conversations | archives the silent ones | everywhere |
| 15 | `inactivity-mail` | notifications | opt-ins, accounts, sessions, suppression hashes, terms language | one attempt per account and an unsubscribe hash | with mail and an HTTPS unsubscribe address |
| 16 | `moderate-pending-photos` | media | photos pending with no recorded check, their stored card variant | the check's outcome | where media is configured |
| 17 | `check-pending-voices` | media | voice answers still waiting for their check, their stored recording | the check's outcome | where media is configured |
| 18 | `sweep-orphaned-objects` | media | every object under `media/`, the photo and the voice answer rows | deletes the objects a day old or more whose content key no row names | where media is configured |

## Part 1: the run, and a failure

```mermaid
sequenceDiagram
  accTitle: The night's jobs, part 1: the run, and a failure
  accDescr: The API runs one job at a time at 04:00 in Helsinki. Dashed arrows show the proposed recovery changes. Only the elected API arms its timer, whether it starts cold or waits as a warm spare. A separate PostgreSQL lock guards the batch. A job error lets the next job run, but a failed lock check stops the batch. CloudWatch counts failures and the alarm mails the subscribed address.
  autonumber
  participant api as The API
  participant db as PostgreSQL
  participant job as A nightly job
  participant logs as CloudWatch Logs, /kuutti/{env}/api
  participant alarm as The alarm kuutti-{env}-nightly-job-failed
  participant topic as The SNS topic kuutti-{env}-alerts
  participant mail as The subscribed mailbox
  opt Cold start or warm takeover
    api-->>db: Planned #35;741. Hold and verify the API lock before arming the timer
  end
  api->>api: Wait for the next 04:00 in Helsinki
  api-->>db: Planned #35;741. Try the nightly lock on a separate connection
  opt Unless another process owns the batch or the lock attempt fails
    loop Each job in order while the batch session is healthy
      api->>job: Run it, alone
      job->>api: Its counts, or an error
      api->>logs: nightly job done with counts, or nightly job failed with the error
      api-->>db: Planned #35;741. Check the same batch session after each job
    end
  end
  opt If opening or checking the batch session fails
    api-->>logs: Planned #35;741. Stop the batch and log nightly job failed for nightly-lock
  end
  api->>api: Arm again for the next 04:00
  logs->>alarm: The metric filter counts each nightly job failed
  alarm->>topic: ALARM on a day that counts one or more, OK again on a day that counts none
  topic->>mail: An e-mail, where ALERT_EMAIL is set and the subscription confirmed
```

### Steps

1. Under the proposed plan (#741), the replacement either boots after a failure or waits in the other zone as a warm spare. With `API_FAILOVER=on`, it must hold the API's PostgreSQL advisory lock for at least five seconds and confirm that session before arming the timer. A warm spare keeps competing in `on` mode with its timer off until elected. A process in preparation mode (`standby`) never competes or arms the timer. Loss of the active API's election session ends the process. [Components, part 2](components.md#part-2-inside-the-apis-one-process) describes the checks.
2. The current API arms a timer at startup for the next 04:00 in Helsinki (`NIGHTLY_HOUR`). The timer alone cannot keep the process alive. If a replacement starts serving after 04:00, it waits for the next 04:00.
3. The proposed batch guard (#741) applies even during a deploy with election off. Each timer that wakes tries `pg_try_advisory_lock` on a dedicated connection outside the job pool. If another process holds this lock, the runner logs `nightly jobs already running` and skips to step 9. A later timer can take a released lock, so the guard gives no once-per-day guarantee.
4. Each job waits for the previous one in the table to finish. A rejected operation is caught. An operation that never settles still holds the chain because its writes cannot be cancelled safely.
5. The job reports counts or an error. The log identifies the job and omits the people it processed.
6. Each job writes `nightly job done` with its counts or `nightly job failed` with its redacted error. A job error alone lets the next job run. Docker's `awslogs` driver sends each container's lines to a separate stream in `/kuutti/{env}/api`, kept 30 days. Local runs log to the terminal.
7. Under #741 the runner checks the same batch connection with `SELECT 1` after each job, even one that failed. If the connection drops during a job, that job can finish but the failed check prevents the next one from starting.
8. A failed connection, lock query or session check ends the batch. The timer logs `nightly job failed` with `job` set to `nightly-lock` so the existing alarm counts it.
9. Closing the batch connection releases its lock. The timer arms again for the next 04:00 after a completed, failed or skipped run.
10. A metric filter on the log group counts each `nightly job failed` line as `NightlyFailures`.
11. The alarm `kuutti-{env}-nightly-job-failed` sums a day. One or more failures trigger ALARM and a day with none returns it to OK. Both go to the environment's topic.
12. The topic mails the address in the repository variable `ALERT_EMAIL` once the mailbox confirms its subscription. Without the variable the topic has no subscriber. [Alerts](../runbooks/alerts.md) gives the first steps.

## Part 2: sessions

```mermaid
sequenceDiagram
  accTitle: The night's jobs, part 2: sessions
  accDescr: The first two jobs delete ended sessions and expired sign-in attempts, and staff sessions expired or revoked. The first keeps the latest use from deleted sessions for people waiting for a reminder.
  autonumber 13
  participant api as The API's nightly run
  participant db as PostgreSQL
  api->>db: sweep-sessions. Keep the latest use for pending reminders and delete old sessions and expired sign-in attempts
  api->>db: sweep-admin-sessions. Delete staff sessions expired or revoked, keeping each member's newest
```

### Steps

13. `sweep-sessions` (identity, #35): deletes the sessions revoked more than 30 days ago, those past their expiry, and those of erased accounts; and the sign-in attempts past their time. A deleted session also closes any socket it still had (see Chat, step 42). For enabled reminders still waiting, the deletion saves the latest use across removed sessions in `inactivity_mail.last_use_at` if it is newer than the choice and any use already kept.
14. `sweep-admin-sessions` (identity, #49): deletes staff sessions that expired or were revoked, keeping each member of staff's newest.

## Part 3: the pond, and the queue days past their year

```mermaid
sequenceDiagram
  accTitle: The night's jobs, part 3: the pond, and the queue days past their year
  accDescr: Suspensions past their day end first, so a person let back in is counted the same night. Then the counter's figures, the invitations whose redeemer is complete, and the queue days past the year they are kept, their entries and relaxations with them.
  autonumber 15
  participant api as The API's nightly run
  participant db as PostgreSQL
  api->>db: end-suspensions. Lift each suspension past its day and settle its account, one account per transaction
  api->>db: pond-counter. Under its lock, count everybody with a home, and move the figures when k people came or went
  api->>db: invitation-count. Count each invitation whose redeemer is complete now, give the inviter and the friend their units, write the notices
  api->>db: prune-queue-days. Delete the queue days of days over 365 days back, their entries and relaxations with them
```

### Steps

15. `end-suspensions` (safety, #307, ADR-024 §5): every suspension still open past its day is lifted by nobody, and its account's state settled from the sanctions still open, one account per transaction. A failure is collected while the remaining accounts are still attempted, then reported through the runner. It runs before the counts so that a person let back in is counted the same night. A login on the end day before 04:00 is still refused: a `shortcut:` in `safety/sanctions.ts`.
16. `pond-counter` (`jobs/`, #54, ADR-013): under its own advisory lock, counts the finished profiles: live, bank-verified accounts with a home that stand as active and have a complete profile, reading nobody's gender (#581). The number moves only when at least k people have come or gone since it was taken, and the bands of whom the finished profiles seek on their own (#507). One row holds what stands (#607). The counter's route serves the number all day, and to the session of somebody with a home the bands, as shares. A database with no figures gets its first ones at boot.
17. `invitation-count` (rewards, #107, ADR-044 §7, ADR-060 §7): in one transaction, each invitation not counted yet whose redeemer's profile and onboarding are complete now is counted once; its inviter and the friend who used it get the units `matching_config invitation_reward` says tonight, with both people locked first. The inviter gets one notice in the app even of nothing, and the friend one only of a fish (ADR-032). Its line says how many and of what, never who.
18. `prune-queue-days` (matching, #502, ADR-062 §13): the queue days of Finnish days more than 365 days back are deleted, and their entries and relaxations go with them by the cascade. The year covers the longest clock of the queue's ladder, a second pass. Nothing else is done for the queue at night: `GET /queue/today` opens a person's log at their first read of the day and adds the next people as they read (ADR-062 §1), and no push tells of it (ADR-062 §12).

## Part 4: photos, voice answers, reports, the audit log, silent conversations and reminders

```mermaid
sequenceDiagram
  accTitle: The night's jobs, part 4: photos, voice answers, reports, the audit log, silent conversations and reminders
  accDescr: Profile photos and voice answers nobody decided in time are rejected as not reviewed. Last, the sweep deletes the objects under media/ that are a day old or more and that no photo and no voice answer names. The photo check's notes, the rows of the two logs of links past a year and the reports past twelve months are deleted, and with the reports the sent photos of erased people that no copy holds any more, objects included. The staff-action log's rows past five years are deleted by the database's own function. Silent conversations are archived, and the chat tells the open sockets. With mail and an unsubscribe address, the API attempts a reminder once for each eligible account. Where media is configured, photos and voice answers the automatic checks missed get one more look.
  autonumber 19
  participant api as The API's nightly run
  participant db as PostgreSQL
  participant bucket as The media bucket
  participant check as The checks, Rekognition for photos and Transcribe for voices, or the human queue
  participant mail as The mailer
  api->>db: reject-unreviewed-photos. Reject as not reviewed each profile photo queued longer than photo_queue_reject_days
  api->>db: reject-unreviewed-voices. The same for each voice answer queued as long
  api->>db: prune-photo-check-notes. Delete the photo check's notes older than twelve calendar months
  api->>db: prune-photo-access. Delete the fetch log's rows older than 365 days
  api->>db: prune-voice-access. Delete the rows of the log of links to voice answers older than 365 days
  api->>db: prune-reports. Delete reports filed over 365 days ago with their frozen copies, then erased senders' sent photos no copy holds
  opt where media is configured
    api->>bucket: Delete those photos' objects after the commit, where no other row shares them
  end
  api->>db: prune-audit-log. Call audit_log_prune(), which deletes the staff-action log's rows written over five years ago
  api->>db: archive-silent-conversations. Archive each conversation silent for silent_match_archive_days
  db->>api: On commit, a notification for each conversation archived, which the chat sends to live sockets
  opt with mail and an HTTPS unsubscribe address
    api->>db: inactivity-mail. Find opted-in accounts past inactivity_mail_days
    loop each candidate
      api->>db: Recheck eligibility and record the one attempt and the unsubscribe hash
      opt this run recorded the attempt
        api->>mail: One reminder with the one-click unsubscribe headers
      end
    end
  end
  opt where media is configured
    api->>db: moderate-pending-photos. Every eligible pending photo with no recorded check, in pages of fifty
    api->>bucket: Each one's stored card variant
    api->>check: One more look at each
    api->>db: Each outcome, or the photo stays pending
    api->>db: check-pending-voices. Every voice answer still waiting for its check
    api->>bucket: Each one's stored recording
    api->>check: Turned into text once more, and read in memory
    api->>db: Approved, or a moderator's to hear
  end
  opt where media is configured
    api->>bucket: sweep-orphaned-objects. List every object under media/
    api->>db: Of those a day old or more, which content keys no photo and no voice answer names
    api->>bucket: Delete their objects, in batches of a thousand
  end
```

### Steps

19. `reject-unreviewed-photos` (media, #376, ADR-006 §2): a profile photo in the human queue that nobody decided within `matching_config photo_queue_reject_days` is rejected as `not_reviewed`, a reason no moderator chooses. Nothing expires into visibility: the photo stays in its owner's list with the reason. The value 0 turns the job off.
20. `reject-unreviewed-voices` (media, ADR-086 §4): a voice answer in the moderators' queue that nobody decided in as many days goes the same way, and its owner may record another.
21. `prune-photo-check-notes` (safety, #253): the photo check's notes, which kind of photo the check did not show and when, are kept twelve months.
22. `prune-photo-access` (media, #688, ADR-008 History 16/11/2026): the fetch log, one row per signed photo URL, is kept a year; rows older than 365 days go, every account's, found by their time alone through `photo_access_at_idx`. Today's rows, which the budget and the velocity rule count, are never near it.
23. `prune-voice-access` (media, ADR-086 §5): the log of links to voice answers, one row per link, is kept a year as the photos' is, and goes by time alone through `voice_access_at_idx`.
24. `prune-reports` (safety, #84, #351, ADR-030 §8 and §12): in one transaction, every report filed more than twelve months ago goes, open or decided, with its frozen copy of a conversation; its block stays. Then every photo an erased person sent in a conversation that no copy holds any more goes, through the media slice's own erasure.
25. After the commit, where media is configured, those photos' objects are deleted from the media bucket where nothing else shares them.
26. `prune-audit-log` (safety, #714, ADR-076, ADR-006 §6): the staff-action log is kept five years. The job calls the database's own `audit_log_prune()`, which runs as the table's owner, takes no argument and deletes the rows written more than five years ago by the database's clock; the table's trigger lets those deletes through and refuses every other change. Its line says how many went. The first rows are from October 2026, so it deletes nothing before October 2031.
27. `archive-silent-conversations` (chat, #348, TD-13, ADR-031 §8): in one transaction, the conversations with no message and no contact shared for `matching_config silent_match_archive_days` are locked, read afresh and archived, so one that a share brought back while the lock waited stays out. A closed conversation stays as it is, and a break stops no clock (ADR-022 §4).
28. On commit, the conversation trigger notifies `kuutti_chat`, and the chat tells each side's live sockets that the conversation is archived (see Chat, steps 40 and 41). The next message brings it back.
29. `inactivity-mail` (notifications, #196, ADR-084) runs where both mail and an HTTPS unsubscribe address are configured. It selects enabled, unattempted reminders for registered, active or shadow-banned accounts with a confirmed address outside the suppression list. The full `inactivity_mail_days` must have passed since opt-in, confirmation and the latest session use, including use kept at step 13.
30. After spacing out the sends, the job checks those conditions again in the update that records the attempt, stores only a hash of the unsubscribe secret and clears the saved session time. Only the run that updates the row gets the address and the latest terms language.
31. The job sends one reminder in that language, with a one-click unsubscribe for this choice alone. The attempt stands even if delivery fails or the process stops. The job returns counts sent and failed.
32. `moderate-pending-photos` (media, #49, ADR-006), where media is configured: every photo still pending with no check recorded, pending for more than ten minutes (a crash or a failed call), gets one more look, in pages of fifty ordered by creation time and id.
33. The job reads each one's stored card variant from the bucket; one with no card variant is logged and counted as failed.
34. The check is Rekognition through the instance role where `MODERATION=rekognition`, and otherwise the human queue for everything (ADR-006 §4).
35. Each outcome is written as the upload's would be. A photo the check cannot reach stays pending and does not keep later pages out: nothing expires into visibility.
36. `check-pending-voices` (media, ADR-086 §3), where media is configured: every voice answer pending for more than ten minutes, whose check a restart cut short.
37. The job reads each one's recording from the bucket.
38. The check is Amazon Transcribe's stream through the instance role, under the same `MODERATION=rekognition`, and otherwise the human queue for everything. The text is read in memory and goes nowhere.
39. The outcome is the upload's: approved where the check is sure, a moderator's to hear otherwise. A check that cannot run is one that is unsure, so nothing stays pending and nothing expires into being heard.
40. `sweep-orphaned-objects` (media, #636, ADR-007), where media is configured, last: lists every object under `media/` in the bucket, a thousand a page.
41. Of those written a day or more ago and of the variant shape, `media/<content key>/<variant>.webp`, with `variant` one of `thumb`, `card`, `full`, or of a voice answer's, `media/<content key>/voice.wav`, it asks the `photo` and `voice_answer` tables which content keys no row names. An object under `media/` of another shape is counted, left and said in a warning: not this job's to judge.
42. Their objects are deleted in batches of a thousand, as erasure's are. The answer is counts, never a key: the objects seen, the aged ones, the orphaned keys, the objects deleted, the unexpected. A day's grace keeps an upload's objects until its row is in; what a failed delete, a failed upload cleanup or a crash between the two left behind goes the first night it is a day old: the same night for an object that aged long before its delete failed, the next for a fresh one.

## Where it lives

- The timer and the list: `apps/api/src/jobs/nightly.ts` (`msUntilNightly` over `msUntilFinnishHour`, which a push's time to live uses too, `runNightly`, `runScheduledNightly`, `scheduleNightly`), `apps/api/src/boot.ts` (the jobs, in order), `apps/api/src/index.ts` (`scheduleNightly` on activation), `apps/api/src/failover.ts` (proposed election)
- The jobs: `apps/api/src/identity/sessions.ts` and `admin-session.ts`; `apps/api/src/safety/sanctions.ts` (`endSuspensions`), `photo-check.ts`, `reports.ts` (`pruneReports`), `audit.ts` (`pruneAuditLog`) with `audit_log_prune()` in `packages/db/drizzle/0014_audit_log_prune.sql`; `apps/api/src/jobs/pond-counter.ts`, `pool.ts`, `invitation-count.ts` with `apps/api/src/rewards/invitations.ts`; `apps/api/src/matching/queue.ts` (`pruneQueueDays`); `apps/api/src/media/moderation.ts` (`rejectUnreviewedPhotos`, `sweepPendingPhotos`), `repo.ts` (`prunePhotoAccess`), `voice-check.ts` (`rejectUnreviewedVoices`, `sweepPendingVoices`), `voice-repo.ts` (`pruneVoiceAccess`); `apps/api/src/chat/archive.ts`; `apps/api/src/media/erasure.ts` (`sweepOrphanedObjects`). The sweep also uses `apps/api/src/identity/repo.ts`. The reminder lives in `apps/api/src/notifications/inactivity.ts`.
- The alarm: `infra/modules/observability/main.tf` (the topic, the e-mail subscription, the metric filter `nightly-failures`, the alarm `nightly-job-failed`), `infra/modules/compute/main.tf` and `templates/user_data.sh.tpl` (the log group and the `awslogs` driver), `infra/envs/staging/main.tf` and `infra/envs/prod/main.tf` (each composes it), `docs/runbooks/alerts.md`
- Specs: `features/identity/erasure.feature` (the sweep), `features/safety/sanctions.feature` (the night lifts a suspension), `features/safety/audit.feature` (the night deletes the audit rows past five years), `features/pond/opening.feature`, `features/pond/counter.feature`, `features/matching/decisions.feature`, `features/media/moderation.feature`, `features/media/voice.feature`, `features/chat/conversations.feature`, `features/notifications/inactivity.feature`
- ADRs: [ADR-007](../adr/007-erasure-and-export.md) (the sweep), [ADR-008](../adr/008-exposure-budget-and-client-address.md) History 16/11/2026 (the fetch log's year), [ADR-006](../adr/006-photo-moderation.md) §2, §4 and §6, [ADR-013](../adr/013-waitlist-counter.md), [ADR-060](../adr/060-no-waiting-at-the-pond.md), [ADR-022](../adr/022-taking-a-break.md) §4, [ADR-024](../adr/024-sanctions.md) §5, [ADR-030](../adr/030-reports-and-blocks.md) §8 and §12, [ADR-031](../adr/031-chat.md) §8, [ADR-032](../adr/032-notification-choices-and-notices.md), [ADR-034](../adr/034-the-round-record.md) §7, [ADR-044](../adr/044-invitations.md) §7, [ADR-062](../adr/062-one-queue.md) §1 and §13, [ADR-076](../adr/076-the-audit-log-keeps-five-years.md), [ADR-079](../adr/079-the-box-replaces-itself.md) §6, [ADR-084](../adr/084-mail-suppression-and-inactivity.md) (mail suppression and the opt-in reminder), [ADR-086](../adr/086-the-voice-answer.md) §3 to §5 (voice answers)
- Issues: #35, #49, #54, #84, #107, #196, #253, #307, #348, #351, #376, #500, #502, #636, #688, #714, #741 and the alarm #11

## Open

- #741 awaits rollout. The election controls which process can arm the timer. The batch lock guards a run that is already in progress.

## History

- 2026-11-13 (#380): show all retry pages, failure isolation, calendar-month note retention and the next-run cutoff for the existing ninety-day research bound; clarify the awaited runner’s hang limitation.
- 2026-11-16 (#688): `prune-photo-access` joins the night as job 12, after the photo check's notes: the fetch log is kept a year. Part 4's steps from 25 on move up by one.
- 2026-11-16 (#208, ADR-071): the three research jobs leave the night, and the alarm's second line with them. Thirteen jobs; part 2 draws the sessions alone, and the steps from 11 on move up by eight.
- 2026-11-18 (#714, ADR-076): `prune-audit-log` joins the night as job 11, after the reports: the staff-action log is kept five years. Fourteen jobs; part 4's steps from 20 on move up by one.
- 2026-12-25 (#741, proposed ADR-079 §6) adds the two locks to part 1 as dashed arrows. Parts 2 to 4 now start at steps 13, 15 and 19.
- 2026-12-25 (#196) The sweep keeps the latest use for pending reminders. The one-time reminder joins the night as job 13.
- 2026-12-29 (ADR-086): `reject-unreviewed-voices`, `prune-voice-access` and `check-pending-voices` join the night beside the photos' own, and the last sweep knows a voice answer's file. Eighteen jobs; part 4's steps from 20 on move up.
