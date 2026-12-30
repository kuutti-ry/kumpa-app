# ADR-089: Telling the moderators what waits

- Status: proposed 2026-12-30 (#929; built as written here; when a mail goes, how often, that nobody can switch it off, that the address is given with the role, and that an open panel tells of every queue and looks every two minutes are the maintainer's answers of that day; the ten seconds of §4 and §8, the three days of §3 and accepting the record are his to confirm)
- Date: 2026-12-30
- Follows: TD-18 (no mail without a reason), TD-7 (erasure), TD-17 (the panel is English), ADR-006 §5 (staff are identities with a role, granted by a command), ADR-023 (feedback mailed nobody, amended here), ADR-030 §6 (a party to a report learns nothing of it), ADR-043 (how mail leaves), ADR-084 (addresses mail may not go to), CLAUDE.md (every tunable in `matching_config`); issues #929, #299 and #376

## Context

The association promises an answer within a day (#299), and the night rejects a photo or a recording nobody has looked at for fourteen days (#376). Until now nothing told the moderators that something waited: they found out by opening the panel. ADR-023 mailed nobody "until a reason exists". A promise kept only when somebody happens to look is the reason.

A member of staff is an identity with a role. The panel knows no address of theirs, and the e-mail a person may keep in the app is their own, given for other things.

## Decision

1. **The address is given with the role.** The command that grants a role takes `--mail <address>`; the same grant again, with the flag, gives or changes the address alone. It is kept in `staff_mail` on the role, so it goes when the role is taken away. No screen shows it, no output of the command repeats it, and `list` says who has none. No code confirms it, the one exception to ADR-043's rule that an unconfirmed address is sent nothing: the maintainer types what the colleague told them, and asks whether the first mail came. Mistyped, a stranger would read counts and the panel's address. A new address starts anew, so its first morning is tomorrow. A member of staff without one gets no mail. There is no switch: who should not be mailed has no address.

2. **A mail in the morning.** From eight in Finland (`staff_mail_hour`), every day of the week, each member of staff with an address gets one mail of what waits: a line for each queue that holds something, with how many wait, how many of those came in the last twenty-four hours, "(+2)", and, past the promised time, how many are late and how long the oldest has waited. When nothing waits, no mail goes. The day is spent either way, so what comes in at nine waits for the next morning. An address given today has its first morning tomorrow.

3. **A warning before the night rejects.** The lines of the photos and the recordings say how many the night rejects as not reviewed within three days (`staff_reject_warning_days`; 0 leaves the warning out, and so does `photo_queue_reject_days` at 0).

4. **A mail when a report comes in,** at any hour, and at most one an hour (`staff_report_mail_minutes`). What comes in meanwhile is told of in one mail once the hour is over. Only reports are told of at once: they are what the promise is about, and another person may be at risk. A report counts ten seconds after it was filed, so that one whose transaction commits late is not passed over.

5. **Counts and ages, nothing else.** A mail names no person, no account id and nothing anybody wrote, and ends with the panel's address, the other exception to ADR-043, whose messages carry no link: the reader is staff, the link opens a sign-in at the bank, and reading there leaves its audit row. Each mail is counted for its reader, by the same queries as their front page: a report they are a party to and an automatic ban of their own are in no number of theirs (ADR-030 §6, ADR-033). It is in English, as the panel is.

6. **Sent by a look every minute** in the process that serves, not by the report's request: a reporter's answer and the time it takes stay as they were. A mail is claimed in the database before it leaves, so that neither a second copy of the API nor a restart sends it twice, and the send has one try of five seconds, since the SDK's second could be a second copy; one that fails is logged by its reason and not tried again, since the next morning says the same. A summary missed at eight during a deploy goes a minute after the start. Whoever is suspended or banned gets none, and neither does an address ADR-084 suppresses. A log line is written only of a mail that did not go, with the staff identity and the kind, never the address or a count: a line for each mail that left would tell a member of staff who reads the log, by the absence of their own, that a report names them.

7. **The person's own data.** Erasing the member of staff's own account deletes the row, though the role stays (ADR-006 §5), and their export has it: the address, since when, the day of the last summary, and up to when they have been told of reports.

8. **An open panel tells too.** While somebody is signed in and the panel is open in a tab, on whatever screen, it asks for the front page's counts every two minutes. The front page follows the answers without a press. Where the browser may show notifications, one says what joined each queue since the last look, of every queue: "1 new report", "2 new photos to review". Pressing it brings the panel to the front at that queue, or at the front page when there are several.
   - The browser is asked only when somebody presses "Notify me in this browser" on the front page. Once it says no it asks no more, and the front page says that notifications are blocked in its settings.
   - The panel sends back the API's own clock from the answer before, and the API counts what joined between the two, each up to ten seconds before, as §4 does. So one item handled and another arrived is one new, and nothing is told of twice. A photo and a recording join when the automatic check hands them to a person, which can be minutes or a night after they were sent.
   - Counts alone, the reader's own, as in §5: a notification is read over a shoulder.
   - Tabs of one browser tell one another what they have told of, so two show one notification. Nothing is kept in the browser's lasting storage (ADR-025).
   - No service worker, which the panel's policy refuses (ADR-025 §3). So nothing comes once the tab is closed, a browser may slow a tab nobody looks at, and phones show none, where the button is not drawn. The looks end with the session's eight hours and do not lengthen it. The promise rests on the mails, which go out either way: the API does not know whether a notification was seen.

## Consequences

- Migrations 0029 (the table) and 0030 (the three values). Spec: `features/safety/staff-mail.feature`.
- The front page says "(+2)" too, by the same count.
- Staging's role may mail only the addresses of `MAIL_TESTERS` (ADR-043 §6), so a member of staff there whose address is not among them gets nothing, and the log says so.
- Everybody who has a role today has no address: each is given one by the command, once.
- Kumpa's own mail limits do not matter at this size: a few people, one mail a day and at most twenty-four more on the worst day.

## Open, the maintainer's

1. Whether three days is the right warning, and whether it belongs in the mail alone or on the panel's queue too.

## Alternatives considered

- **The e-mail the person keeps in the app.** Theirs, for other purposes, often none, and changed without the panel knowing.
- **A shared mailbox.** Nobody could be left out of a report they are a party to.
- **A mail for each report.** Ten reports in ten minutes are ten mails, and the second says nothing new.
- **A mail when nothing waits.** It would show that the mail works, at the price of a mail nobody reads.
- **A push through a service worker,** which would reach a closed tab. It could hold the panel's whole origin past the next deploy (ADR-025 §3), and the mail already reaches somebody who is away.
- **A socket for the panel.** Two minutes are quick enough for a promise of a day.
- **Sending from the report's own request.** The answer would take longer when a mail goes, or the send would need a queue of its own.

## History

- 2026-12-30 (#929): written and built.
- 2026-12-30 (#929): §8, the notifications of an open panel.
