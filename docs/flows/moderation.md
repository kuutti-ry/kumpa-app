# Moderation in the admin panel

<!-- draws
apps/admin/src/app.tsx
apps/admin/src/features/identity/
apps/admin/src/features/safety/
apps/api/src/identity/admin-session.ts
apps/api/src/safety/report-admin-routes.ts
apps/api/src/safety/report-queue.ts
apps/api/src/safety/sanction-routes.ts
apps/api/src/safety/sanctions.ts
apps/api/src/safety/automatic.ts
apps/api/src/safety/overview-routes.ts
apps/api/src/safety/accounts.ts
apps/api/src/safety/feedback.ts
apps/api/src/safety/config.ts
apps/api/src/safety/audit-routes.ts
apps/api/src/safety/staff-routes.ts
apps/api/src/safety/staff.ts
apps/api/src/safety/staff-mail.ts
apps/api/src/safety/queues.ts
apps/api/src/identity/standing.ts
apps/api/src/safety/reports.ts
apps/api/src/chat/first-messages.ts
-->

The moderators' side of Kuutti: how a member of staff signs in to the admin panel, works a report to a decision, warns, shadow-bans, suspends or bans a person, reviews the shadow bans the automatic rules applied, and uses the panel's other screens. It is written for moderators, admins and anyone who wants to see what happens to a person after somebody reports them. How a person makes a report is in [Report and block](report-and-block.md#part-1-blocking-and-reporting); the photo queue and taking down one photo are drawn in [Photos](photos.md#part-6-the-photo-queue), the queue of voice answers in [The voice answer](voice.md#part-2-somebody-listens-first), the Matching switch in [People on Kumpa](people-on-kuutti.md#part-2-an-admin-opens-or-closes-matching), and an announcement to everybody in [Announcements](announcements.md).

A confirmation can be left with Cancel or Escape before submission, or after a refusal. While its request or follow-up is pending, the step stays open with Cancel unavailable; closing it could not undo the request. A completed action is not offered again while its page catches up.

## Part 1: signing in to the panel

```mermaid
flowchart TB
  accTitle: Moderation, part 1: signing in to the panel
  accDescr: A member of staff signs in with their bank through the same login as everyone. The API lets in only a known identity in good standing with a role, records the bank login of any known identity in good standing, and opens a staff session of fixed hours with no refresh. The panel shows the screens the role opens, and sends the moderator back to Sign in when the session ends.
  subgraph api["The API"]
    s4{"Too many sign-ins started from this address just now?"}
    s7{"Cancelled at the bank, or an attempt the API no longer takes?"}
    s9{"A known identity in good standing?"}
    s10["Records this bank login on the identity, role or not"]
    s11{"Does the identity have a role?"}
    s13["Sends the browser back to the panel with a one-time code"]
    s15["Reads the role again and opens a staff session of fixed hours with it, no refresh"]
    s17{"At each request: the session's hours over, or the role or good standing gone?"}
  end
  subgraph bank["The bank, through Telia"]
    s6["The person logs in at their bank, or cancels"]
  end
  subgraph moderator["A moderator"]
    s1(["Opens the panel"])
    s3["Chooses Sign in with your bank"]
    s19(["Works the screens: parts 2 to 5"])
  end
  subgraph admin["The admin panel"]
    s2["Shows Sign in and remembers the page asked for"]
    s5(["Says too many sign-ins were started: wait a minute"])
    s8(["Says the sign-in did not complete"])
    s12(["Says that bank login has no moderator role, and nothing is created"])
    s14["Puts back the page the sign-in started from and exchanges the code once"]
    s16["Shows the front page and the menu the role opens"]
    s18(["Says the session has ended: Sign in again"])
  end
  s1 --> s2
  s2 --> s3
  s3 --> s4
  s4 -->|"yes"| s5
  s4 -->|"no"| s6
  s6 --> s7
  s7 -->|"yes"| s8
  s7 -->|"no"| s9
  s9 -->|"yes"| s10
  s9 -->|"no"| s12
  s10 --> s11
  s11 -->|"no"| s12
  s11 -->|"yes"| s13
  s13 --> s14
  s14 -->|"exchange answered"| s15
  s14 -->|"network failure"| s8
  s15 --> s16
  s16 --> s17
  s17 -->|"yes"| s18
  s17 -->|"no"| s19
```

### Steps

1. A member of staff opens the panel in a browser: on staging and in production at their own addresses, locally on a developer's machine. Signed out, the panel shows only the sign-in, whatever page was asked for.
2. "Sign in", with one button. The panel remembers the page the moderator asked for.
3. The moderator chooses "Sign in with your bank". The browser goes to the API, marked as a staff attempt.
4. The API counts the sign-ins started from this address just now, the app's and the panel's together. Too many: 5. Otherwise: 6.
5. Nothing is written and the bank is asked nothing. The browser goes back to the panel, which says "Too many sign-ins were started just now. Wait a minute and sign in again." The end.
6. The person logs in at their bank, afresh every time, as in [Signing in](sign-in.md#part-1-signing-in), or cancels there.
7. The API answers each attempt once. Cancelled at the bank, an attempt already completed, refused or expired before the bank answered, a bank answer it cannot use, or a person under 18: 8. Otherwise: 9.
8. The browser goes back to the panel, never to the app, and the panel says "Sign-in did not complete. Try again." The end.
9. The API turns the personal identity code into its keyed code, as at every bank login, and asks whether it belongs to an identity it knows, in good standing: neither banned nor suspended. Yes: 10. No: 12.
10. The API records this bank login on the identity, whether or not it has a role, as the app's login does. So the maintainer, about to grant somebody a role with their own tool, finds the person who just tried first.
11. Does the identity have a role: moderator or admin? Roles are granted and taken away only by the maintainer's tool, never in the panel. Yes: 13. No: 12.
12. Nothing is created: no identity, account or session. The browser goes back to the panel, which says "That bank login has no moderator role. Ask the maintainer to add it." The end.
13. The API sends the browser back to the panel with a one-time code in the part of the address that no server sees.
14. The panel puts back the page the sign-in started from and exchanges the code, once, within its short life. A code already used or out of time, or one whose role was taken away or whose standing changed meanwhile, is refused, and the panel says why as in 8 or 12. A network failure also returns to 8, so another bank sign-in can be started.
15. The API reads the role again and opens a staff session of the fixed hours the code sets: one token, no refresh. This session is the "Last sign-in" the staff list shows (step 92). The header says "Signed in as" and the role, with "Sign out"; it does not say when the session ends. The panel keeps the session in its browser tab, so a closed tab signs out of the panel. On reopening the page in that tab, it checks the session before showing any staff screen; a check or exchange that cannot finish returns to Sign in.
16. The panel shows the front page and the menu. A moderator's menu: "Overview"; under "Moderation", "Reports", "Photos", "Voice answers", "Automatic shadow bans" and "Feedback"; then "Search"; and under "Administration", "Staff". An admin's "Administration" has "Matching", "Announcements", "Tunables", "Audit log" and "Staff". Both groups are open at first and close by their heading, and moving to a screen opens its group; on a narrow window the menu is one row of every screen, without headings. A screen the role does not open answers at its address with its heading and "Your role does not allow this.", asking the API for nothing, and the API refuses it anyway, whatever the panel shows.
17. At every request the API reads the session, the role and the identity's standing again. The session's hours over, the role taken away, or the identity banned or suspended: 18. Otherwise: 19.
18. The panel goes back to Sign in from whatever screen was open and says "Your session has ended. Sign in again." There is no renewal and no warning before: a new bank login is the way back, and a note being typed at that moment is lost. "Sign out" ends the session too, and the panel shows Sign in without the message. The end.
19. The moderator works the reports (part 2), the sanctions (part 3), the automatic shadow bans (part 4) and the other screens (part 5).

## Part 2: working a report

```mermaid
flowchart TB
  accTitle: Moderation, part 2: working a report
  accDescr: A moderator reads the reports waiting, opens one with the reporter's words, the photo it points at and the conversation as it was when reported, sees a photo on request, may take down a card's pointed photo, and dismisses the report or closes it as acted on with a sanction. Every look and the decision are written to the audit log first, a report the moderator is a party to is never shown to them, and nobody is told of the decision.
  subgraph api["The API"]
    s21["Answers the reports waiting, leaving out any the moderator is a party to"]
    s24["Writes the look to the audit log, then reads the report"]
    s27["Writes the look at the photo to the audit log, then signs it"]
    s35{"Still waiting, and the sanction named answers this report?"}
    s36(["Closes it once, with who and when, and tells nobody"])
  end
  subgraph moderator["A moderator"]
    s20(["Opens Reports"])
    s23["Opens one report"]
    s26{"Wants to see a photo?"}
    s29["May take down a card's pointed photo while it is approved: see Photos, part 7"]
    s30{"Decides"}
    s32["Applies a sanction from the report: part 3"]
  end
  subgraph admin["The admin panel"]
    s22["Lists them oldest first, those about one person together, with both people's histories"]
    s25["Shows the report, both people, the reporter's words, the photo it points at and the conversation as it was"]
    s28["Shows the photo"]
    s31["Confirm step: Dismiss report"]
    s33["Closes the report as acted on, naming the sanction just applied"]
    s34["Confirm step: Close report, with a sanction applied since the filing"]
    s37(["Says why in words: decided by somebody else meanwhile, or a sanction that does not answer it"])
  end
  s20 --> s21
  s21 --> s22
  s22 --> s23
  s23 --> s24
  s24 --> s25
  s25 --> s26
  s26 -->|"yes"| s27
  s26 -->|"no"| s30
  s27 --> s28
  s28 --> s29
  s28 --> s30
  s29 --> s30
  s30 -->|"dismiss"| s31
  s30 -->|"act on the person"| s32
  s30 -->|"close with a sanction since"| s34
  s32 --> s33
  s31 --> s35
  s33 --> s35
  s34 --> s35
  s35 -->|"yes"| s36
  s35 -->|"no"| s37
```

### Steps

20. The moderator opens "Reports" from the menu, or from the "Reports" card of the front page. How a person makes a report, from a card, from a conversation or from a photo sent in one, is in [Report and block](report-and-block.md#part-1-blocking-and-reporting).
21. The API answers the reports waiting for a decision, with its own clock and `moderation_response_hours`. A report the moderator is a party to, as the reporter or the reported person through any account of theirs, is left out of the list and out of every count, so a moderator never learns who reported them.
22. The panel lists them oldest first, those about one person together under "About account" and the account's id, linked to the person's page, with the reports they received and their sanctions. Each report is one link to its page, named by its reason, where it was made ("from a card" or "from a conversation") and "Filed" with its time; under it how long it has waited, "Waited:", with "Late" and the response time in hours once past `moderation_response_hours`, and "Reported by account" with the reporter's id, linked to their page, the reports they filed and how many were upheld. Neither the reporter's words nor anything of a conversation is in the list. Above it, how many wait, or "Nothing waiting", and "Refresh". The other choice, "Decided", lists the decided reports instead, with their outcome, "Dismissed" or "Acted on", and when.
23. The moderator opens one report, "Report" and its id. A report they are a party to answers "No such report.", as one that does not exist.
24. The API writes the look to the audit log, about the report and never about a person, before anything of the report is read. A look whose row cannot be written shows nothing.
25. The panel shows "The report": its "Reason", where it was "Made", when it was "Filed" and its "State", "Waiting for a decision" or the outcome with when and who; "The two people", each linked to their page, with their histories; "The reporter's words", or "No note."; for a card's report that points at one of the card's photos, "The photo the reporter pointed at", with its state, shown only on request, or "Photo removed" once its owner deleted it, and the same for the card's voice answer, heard only on "Listen"; and for a report from a conversation, "The conversation as it was when reported", every line marked "Reporter" or "Reported person", with its time, the line of a photo the reporter pointed at listed first and marked "The reporter pointed at this photo". The copy keeps every line, those a shadow ban withheld too, also after both people deleted their accounts. No photo is loaded. "Back to the reports" leads back.
26. Does the moderator want to see a photo? Yes: 27. No: 30.
27. On "Show photo" the API writes that look to the audit log, about the report, then signs the photo for a short while: a photo of the conversation in its full size, a card's pointed photo in the card size. Every look is its own row.
28. The panel shows the photo, one of the conversation described as sent by the reporter or by the reported person, with its time.
29. Beside a card's pointed photo or voice answer, while it is approved, stands "Take down…": the moderator may take it down with a reason the owner is told, which is no sanction and decides nothing of the report ([Photos](photos.md#part-7-taking-down-an-approved-photo)); the page takes the photo's new state from the answer and is not read again. A photo sent in a conversation is never taken down. Then 30.
30. The moderator decides, under "Decision", with the report's reason at the top of the page and nothing preset. Act on the person: 32. Close with a sanction applied since the report was filed: 34. Dismiss: 31.
31. "Dismiss" opens "Dismiss the report": "The report closes with no action on the reported person. The block between the two stays." The moderator chooses "Dismiss report": 35.
32. Under "Act on the reported person" the moderator applies "Warn", "Shadow ban", "Suspend" or, as an admin, "Ban", through the sanction's own confirm step (part 3, from step 39), which adds "Applying one also closes this report as acted on."
33. Once the sanction stands, the panel says "Applied:" and the sanction, "Closing the report…", and closes the report as acted on, naming it: 35. Whatever happens to this second step, the sanction stays.
34. Under "Applied since the report", the sanctions that may close it, each applied at or after the filing, each with "Close with this": any a person gave the reported account, a ban of the reported person's identity through any account of theirs, or an automatic shadow ban a moderator confirmed (part 4), lifted since or not. One sanction may close several reports. "Close the report as acted on" names the sanction and when it was applied, and says "Nothing more happens to the reported person."; "Close report": 35.
35. The API asks whether the report is still waiting and whether the sanction named, if any, answers this report, and writes the decision to the audit log before it changes anything. Yes: 36. No: 37.
36. The report is closed, dismissed or acted on, by whom and when, once: of two moderators deciding at the same moment, one decision is written. The panel says "Report dismissed." or "Report closed as acted on.", or after a sanction applied from the report, "Applied:", the sanction and "The report is closed as acted on." Nobody is told; the reporter's copy of their data says dismissed or acted on, never which action ([Report and block](report-and-block.md#part-2-the-wait-and-the-outcome)). The end.
37. The panel says "Another member of staff decided this report meanwhile." or "That sanction does not answer this report.", and the report still waits for the latter. After a sanction applied from the report, it says the sanction "stands", and either that the report is not closed, to be closed "with that sanction in the list above" (step 34), or that another member of staff decided it meanwhile, with "The reported person's page", where the sanction can be lifted. The end.

## Part 3: the sanctions and what each does

```mermaid
flowchart TB
  accTitle: Moderation, part 3: the sanctions and what each does
  accDescr: From a person's page or a report, a moderator warns, shadow-bans, suspends or, as an admin, bans a person with a reason and a note. The API writes the audit row and the sanction and settles the person's state. The person is told what it does, why and how to contest it, a warning or a shadow ban among the notices on home, a suspension or a ban at the bank login, each once by e-mail to a confirmed address outside the suppression list, and the night lifts a suspension at its day. Somebody other than who applied a sanction may look at it again, and any sanction can be lifted.
  subgraph person["The person"]
    s45["Sees A warning from a moderator among the notices on home, with why and how to contest it"]
    s46["Is told so among the notices on home, while everyone else stops seeing them"]
    s48["Is signed out, and the bank login says why and from which day they can sign in again"]
    s50["Is signed out, and the bank login says why this person may not use Kumpa"]
  end
  subgraph api["The API"]
    s41{"Allowed for this person and this role?"}
    s43["Writes the audit row and the sanction, settles the person's state and e-mails an eligible address"]
    s44{"Which sanction?"}
    s47["Ends every session"]
    s49["Ends every session and closes their conversations for good"]
    s54["Lifts it and settles the state again, and no session comes back"]
    s55{"Applied by somebody else, and not looked at again yet?"}
    s56["Writes the second look's note, and keeps the sanction or lifts it"]
  end
  subgraph moderator["A moderator"]
    s38(["Opens a person's page, or acts from a report"])
    s40["Chooses a reason, writes a note, and for a suspension its day, then Apply"]
    s53{"Lift it, or look at it again?"}
  end
  subgraph admin["The admin panel"]
    s39["Offers Warn, Shadow ban, Suspend, and Ban to an admin, each through a step that says what it does"]
    s42(["Says why in words, and nothing is written"])
    s52["Lists it on the person's page, who did what, with Lift and Look at it again"]
    s57(["Says what was done and reads the page again"])
  end
  subgraph night["The night's jobs"]
    s51{{"Lifts the suspension when its day comes, and the person can sign in again"}}
  end
  s38 --> s39
  s39 --> s40
  s40 --> s41
  s41 -->|"no"| s42
  s41 -->|"yes"| s43
  s43 --> s44
  s44 -->|"warn"| s45
  s44 -->|"shadow ban"| s46
  s44 -->|"suspend"| s47
  s44 -->|"ban"| s49
  s47 --> s48
  s48 --> s51
  s49 --> s50
  s45 --> s52
  s46 --> s52
  s50 --> s52
  s51 --> s52
  s52 --> s53
  s53 -->|"lift"| s54
  s53 -->|"look again"| s55
  s55 -->|"no"| s42
  s55 -->|"yes"| s56
  s54 --> s57
  s56 --> s57
```

### Steps

38. A moderator opens a person's page (part 5) or works a report (part 2). The page of a deleted account shows its deletion date and nothing else, and offers no action; a ban that keeps a deleted person's identity out is offered to an admin from a report about them.
39. Under "Sanctions" on the person's page, or under "Act on the reported person" on a report's, the panel offers, the gentlest first: "Warn", "Shadow ban", "Suspend", and, to an admin only and set apart, "Ban". Each opens its step, "Warn this person", "Hide this person from others", "Suspend this person" or "Ban this person", which says what it does and what the person is told: "Writes a warning on the person's file and tells them its reason and how to contest it, in the app and by email if they confirmed an address; never the note. Nothing else changes for them.", "Hides the person from everyone else at once and tells them its reason and how to contest it, in the app and by email if they confirmed an address; never the note.", "Ends every session now and refuses the bank login until the start of the chosen day in Finland, when the night lifts it. The bank login, and an email if they confirmed an address, tell them its reason and how to contest it; never the note." or "Ends every session now and refuses the next bank login and any new account, until an admin lifts it. The bank login, and an email if they confirmed an address, tell them its reason and how to contest it; never the note."
40. The moderator chooses a "Reason" (Harassment, Misrepresentation, Under 18, Commercial use, Scraping, Other; none preset, "Choose a reason"), writes a "Note" of what happened, and for a suspension the day it ends, "Suspended until", then "Apply"; "Cancel" leaves it.
41. The API asks whether it is allowed. A ban, its lift and its second look are an admin's; a member of staff is never sanctioned in the panel, since the maintainer takes the role away first; a deleted account takes only a ban; a suspension ends after today and within the most days ahead the code allows. Allowed: 43. Not: 42.
42. The panel says why: "This person is staff: the role is taken away first.", "The account is erased: only a ban binds it.", that the end day must be after today and within the code's limit, or "It could not be done. Try again."; for a second look, "You applied this one: somebody else looks at it again.", "Somebody looked at it again already." or "This is about your own account: somebody else decides." A role refused says "Your role does not allow this." once, at the top of the screen. Nothing is written. The end.
43. The API writes the audit row about the account, then the sanction with its reason and the note, and settles every account of the person from what is still open: a ban first, then a suspension, then a shadow ban. A break is kept: a shadow-banned person on a break stays on it, and a suspended or banned one is on it again once the sanction is lifted. The note is staff's words and reaches no log line, nothing the person is told and not their copy of their data. After the answer the API e-mails a confirmed address of the person once if it is outside the [suppression list](email.md#part-3-changing-removing-and-what-the-address-is-for), whatever their notification switches say, in the language they read the terms in: what the sanction does and the same lines the app says (45, 46, 48, 50).
44. Which sanction? Warn: 45. Shadow ban: 46. Suspend: 47. Ban: 49.
45. A warning: the person sees "A warning from a moderator", "A warning by itself changes nothing in how you use the app." and why, in the reason's words, the section of the terms it rests on, "A moderator decided this." and how to contest it, "If you think we got this wrong, write to hello@kumpa.fi and give your case number. Someone other than the person who decided will look at it again.", and "Case number:" with the number, such as K-7F3A-91C2; never the note, among the notices on home, until they press "Got it" or the warning is lifted ([Notifications and notices](notifications.md#part-4-the-notices-on-home)). Nothing else changes for them.
46. A shadow ban: the person is told at once among the notices on home, "Others don't see your profile for now", "For now your profile is not shown to other people, and your likes and messages do not reach them." and why, in the reason's words, the section of the terms it rests on, "A moderator decided this." and how to contest it, "If you think we got this wrong, write to hello@kumpa.fi and give your case number. Someone other than the person who decided will look at it again.", and "Case number:" with the number, such as K-7F3A-91C2; never the note, until they press "Got it" or it is lifted, and their copy of their data lists it among their sanctions. Everyone else stops seeing them at once: their card leaves others' People and Your choices, their photos are given to nobody, even from a card shown before, the lines and contacts they send from now on are withheld from the people they write to, they never show as Online, and their read mark goes no further for the other side than where it stood when the ban began. Their own People holds back the people who liked them or sent them a fish until the lift, since a like back would make no match. Their conversations stay open.
47. A suspension: the API ends every session of the person's accounts at once.
48. The person is signed out at their next request, and their bank login is refused with "This account is suspended. You can sign in again from:" and the day, in Finland's time, then why, in the reason's words, the section of the terms it rests on, "A moderator decided this." and how to contest it, "If you think we got this wrong, write to hello@kumpa.fi and give your case number. Someone other than the person who decided will look at it again.", and "Case number:" with the number, such as K-7F3A-91C2; never the note ([Signing in](sign-in.md#part-1-signing-in)): 51.
49. A ban, an admin's: the API ends every session and closes the person's conversations for good, which the people in them read as ended conversations ([Chat](chat.md#part-4-ending-a-conversation)). It binds the person's identity, so it keeps them out with any account, and no new account is possible.
50. The person is signed out at their next request, and their bank login is refused with "This person may not use Kumpa.", then why, in the reason's words, the section of the terms it rests on, "A moderator decided this." and how to contest it, "If you think we got this wrong, write to hello@kumpa.fi and give your case number. Someone other than the person who decided will look at it again.", and "Case number:" with the number, such as K-7F3A-91C2; never the note: 52.
51. The night's jobs lift a suspension once its day has come, by nobody, and settle the account; the next bank login resumes it. A bank login on the end day before the night's run is still refused.
52. The panel says "Applied:" and the sanction, and the person's page lists every sanction, newest first: its kind ("Warning", "Shadow ban", "Suspension", "Ban"), its reason, when and until when, its case number, the note, "Applied by:" who, and when it was "Lifted:" or "Looked at again:" and by whom, each by identity id with their role now, "no role now", or "Kumpa itself" for what no person did. "Lift" and "Look at it again" are offered where the role allows and while each is still open; a ban's only to an admin.
53. Lift: 54. Look at it again: 55.
54. "Lift" opens "Lift:" and the sanction, a step that says what lifting does: "The warning is marked lifted. Nothing else changes for the person.", "Others see the person again, unless something else still open hides them." or, for a suspension or a ban, "The person may sign in again, unless something else still open stops them." The API writes the audit row, lifts the sanction and settles the person from what is still open. No session comes back: a suspended or banned person signs in anew. A lift sends nothing, and a lifted warning's or shadow ban's notice leaves the person's home. Nobody lifts a sanction on their own identity, and one already lifted answers "It is lifted already.": 57.
55. "Look at it again" is a second member of staff's look: "Your note", and under "Decision", "Keep it" or "Lift it" with the lift's sentence beside it, only "Keep it" for one already lifted; then "Apply". Applied by somebody else, and not looked at again yet: 56. Otherwise: 42.
56. The API writes the audit row and the note, and keeps the sanction or lifts it in the same step.
57. The panel says "Lifted:" or "Looked at again:" and the sanction, and reads the person's page again, which is another look in the audit log. The end.

## Part 4: automatic shadow bans

```mermaid
flowchart TB
  accTitle: Moderation, part 4: automatic shadow bans
  accDescr: Six rules count reports about a person, the first messages they send, the links to other people's photos they are handed, and the cards and reads of the queue served to them. When a count reaches its threshold within its window, the API hides the person at once with a shadow ban by nobody, and the person is never told, whether a moderator keeps it or reverses it. The ban waits on the moderators' list until a moderator confirms or reverses it, and a confirmed one may close the reports filed before it.
  subgraph person["The person"]
    s58(["Is reported, opens a conversation, is handed another person's photo, or reads their queue"])
    s67["Sees no change and is never told, while everyone else stops seeing them and their new lines"]
  end
  subgraph api["The API"]
    s59{"Which request, once it has been written?"}
    s60["Counts reports about them by different people"]
    s61["Counts the conversations they opened, and the same first message to several people"]
    s62["Counts the links to other people's photos in the card size handed to them"]
    s63["Counts the people whose cards they were served, and their reads of the queue"]
    s64{"A count at its threshold within its window, and the person in sight and not staff?"}
    s65(["Writes nothing, and the answer is as always"])
    s66["Hides them: a shadow ban by nobody with its rule, count and first time, and an audit row with no actor"]
    s70["Keeps the ban, a second look by this moderator naming the rule"]
    s73(["Lifts it: the person is seen again, what they sent arrives where the conversation is open, and only what follows counts"])
  end
  subgraph moderator["A moderator"]
    s69{"Confirm or Reverse, with a note?"}
    s72(["Closes each report filed before it, one by one: part 2"])
  end
  subgraph admin["The admin panel"]
    s68{{"Waits under Automatic shadow bans and on the front page, Late past the review hours"}}
    s71["Says it stays, with Open the reports"]
  end
  s58 --> s59
  s59 -->|"a report about them"| s60
  s59 -->|"their first message"| s61
  s59 -->|"a photo of somebody else"| s62
  s59 -->|"a read of the queue"| s63
  s60 --> s64
  s61 --> s64
  s62 --> s64
  s63 --> s64
  s64 -->|"no"| s65
  s64 -->|"yes"| s66
  s66 --> s67
  s67 --> s68
  s68 --> s69
  s69 -->|"confirm"| s70
  s69 -->|"reverse"| s73
  s70 --> s71
  s71 --> s72
```

### Steps

58. Something a rule watches happens: other people report the person; the person sends the first message of a conversation; the API hands them the link to another person's photo in the card size (another person's full size is never handed out, [Photos](photos.md#part-4-what-an-approved-photo-opens)); or they read their queue in People, or open a card from Your choices, of somebody left for later or somebody liked ([the queue](queue.md#part-4-the-later-list)). Being blocked never counts.
59. Once the request has been written, and before it answers, the API checks the rules that request can trigger. Whatever the check finds, the answer is the one the person would have had anyway. A report about them: 60. Their first message: 61. Another person's photo: 62. A read of the queue: 63.
60. Reports: different people's reports about the person within `auto_shadow_ban_reports_days`, each person counted once through any account of theirs, a report a moderator dismissed not at all; the threshold is `auto_shadow_ban_reports`.
61. First messages: the conversations the person opened within `auto_shadow_ban_first_messages_minutes`, threshold `auto_shadow_ban_first_messages`; and the same first message, the same letters and digits whatever the case, spacing, punctuation or emoji, to different people within `auto_shadow_ban_same_first_message_hours`, threshold `auto_shadow_ban_same_first_message`. A reply is not a first message, and a photo with no caption never counts. When both are met, the same first message is what is recorded. The words are compared in memory and nothing of them is kept.
62. Photos (velocity): the links to other people's profile photos in the card size handed to the person within `auto_shadow_ban_photo_fetches_minutes`, threshold `auto_shadow_ban_photo_fetches`. A thumb, the person's own photos and photos sent in a conversation never count.
63. The queue (velocity): the different people whose cards the person was served within `auto_shadow_ban_cards_served_minutes`, threshold `auto_shadow_ban_cards_served`; then their reads of the queue within `auto_shadow_ban_queue_reads_minutes`, threshold `auto_shadow_ban_queue_reads`, counted in memory only. A read the API refused hands over nothing and is not counted. With no ceiling on the cards a person may read in a day, the rules on cards served and on photos are the alarms that stand, beside the request limit ([the register](../decisions.md#safety)). When both are met, the cards served are what is recorded.
64. Does a count reach its threshold within its window? A threshold of zero switches its rule off, and every window starts after the last lift of a shadow ban on the account, so a reversal ends the evidence it judged. A rule writes nothing on a deleted account, on a person already out of sight (an open shadow ban, suspension or ban), or on a member of staff. Reached: 66. Otherwise: 65.
65. Nothing is written. The end.
66. The API hides the person: a shadow ban by nobody, for the reason Other (the reports and first-message rules) or Scraping (the velocity rules), carrying the rule, its count and the time of the first event counted, and an audit row with no actor, naming the rule. Counts and times only: no message, no reporter, no owner of a photo. Two requests reaching a threshold at the same moment apply one ban.
67. The person sees no change from any route and is never told, by notice or e-mail, whether a moderator later keeps the ban or reverses it: a rule only puts them before a moderator, and the terms of use say an automatic rule limits what others see of an account without notice until a moderator has reviewed it. A moderator who finds more than the rule saw applies a sanction of their own (part 3), which is told. Their copy of their data lists a rule's ban only once it is lifted, and the reports rule's never: its moment is the last report's, which ends the reporter's conversation in the same moment and so would say who reported. What they sent before the ban, the first message that met a rule included, stays delivered. From now on everyone else stops seeing them, and their new lines and their read mark are held back, as any shadow ban does (step 46).
68. The ban waits under "Automatic shadow bans", oldest first, under a line that asks to "Confirm or reverse each within" the hours of `auto_shadow_ban_review_hours`, and is counted on the front page. Each says "Account" and its id, linked to the person's page; the rule in counts and times, between the first event counted and the last; "Hidden:" and for how long; and "Late" past `auto_shadow_ban_review_hours`. Nobody sees a ban on their own identity. Past the review hours nothing happens by itself: the ban stays until a moderator decides. A moderator may also lift it, or suspend or ban the person, from the person's page (part 3).
69. The moderator chooses "Confirm" or "Reverse". Its step, on the account by its id, says what the rule counted and what follows: to confirm, "The person stays hidden from everyone else, and what they send stays withheld, until somebody lifts it. They are not told. The reports filed before it can then be closed with it, one by one."; to reverse, "The person is seen again at once, unless something else still open hides them, and what they sent while hidden reaches the people they wrote to. They are not told." It asks for "Your note". Confirm: 70. Reverse: 73.
70. The API records a second look by this moderator that keeps the ban, naming the rule. Nothing is sent, and the person is still not told.
71. The panel says "Confirmed:", that the shadow ban on the account "stays.", beside "Open the reports".
72. The moderator closes each report filed before the ban as acted on with it, each its own decision (part 2, step 34). A ban nobody confirmed, or one reversed, closes no report. The end.
73. The API lifts the ban as a second look that lifts it. The person is seen again at once, unless something else still open hides them; what they sent while hidden reaches the people they wrote to, under its old times, in a conversation still open, while nothing of it appears in one that ended before the lift; their read mark moves on as it is. Only what follows the reversal counts toward a rule again. Nothing is sent, and the person is never told. The panel says "Reversed:", that the automatic shadow ban on the account "is lifted." The end.

## Part 5: the other screens

```mermaid
flowchart TB
  accTitle: Moderation, part 5: the other screens
  accDescr: The front page says what waits in each queue, and a mail each morning and one when a report comes in say it to whoever has an address. A panel left open looks again every two minutes, and the browser says what is new. An admin's front page also says how many people there are and whom they seek. Feedback from the app is read and marked handled. A person's page is opened by an account id or by a sanction's case number, and by nothing else. An admin opens or closes matching, writes or approves an announcement, changes a tunable with a reason, and reads the audit log. The staff list is everybody's, and a nickname in it is set by its owner or by somebody at that level or above. The photo queue, the voice answers' queue, the Matching switch and the announcements are their own flows.
  subgraph api["The API"]
    s80(["Marks it handled, by whom and when, with an audit row, once"])
    s82["Writes the look to the audit log, then answers the page"]
    s88{"Same type and keys as now, within the kept year for a clock of the queue, and nobody changed it meanwhile?"}
    s90(["Writes a new version with its reason and an audit row, used from the next request"])
    s94{"On staff, with an account, at the reader's level or below?"}
    s95(["Keeps or clears the nickname, with an audit row that leaves out the words"])
    s97["Mails staff each morning what waits, and at most once an hour that a report came in"]
  end
  subgraph moderator["A moderator"]
    s74(["Chooses a screen from the menu"])
    s79["Chooses Mark as handled"]
    s81["Pastes an account id or a case number at Search, or follows a link to a person's page"]
    s86["An admin writes a new value and why the change, then Review the change"]
    s93["Chooses Edit beside a nickname, writes it or empties the field, then Save"]
  end
  subgraph admin["The admin panel"]
    s75{"Which screen?"}
    s76(["Overview: what waits in each queue, what is new, and how long the oldest has"])
    s77(["Photos and Voice answers: queues of their own, see Photos and The voice answer"])
    s78["Feedback: what people sent, a bug first and praise last"]
    s83(["Shows the person's page: state, card, photos on request, sanctions, feedback, what staff did and saw"])
    s84(["Matching, an admin's: the one switch, see People on Kumpa"])
    s85(["Announcements, an admin's: see Announcements"])
    s87["Shows the change, now and new, to confirm with Change it"]
    s89(["Says why in words, and nothing is written"])
    s91(["Audit log: who did or saw what, newest first, a page at a time"])
    s92["Staff: who holds a role, by nickname, role and account id; for an admin also since when, and their last sign-in"]
    s96(["Says why in words, and nothing is written"])
    s98["Left open, looks at every queue every two minutes; where the browser may, a notification says what is new"]
  end
  s98 -->|"pressed"| s75
  s97 -->|"the panel's address"| s74
  s74 --> s75
  s75 -->|"Overview"| s76
  s75 -->|"Photos, Voice answers"| s77
  s75 -->|"Feedback"| s78
  s78 --> s79
  s79 --> s80
  s75 -->|"Search"| s81
  s81 --> s82
  s82 --> s83
  s75 -->|"Matching, admins only"| s84
  s75 -->|"Announcements, admins only"| s85
  s75 -->|"Tunables, admins only"| s86
  s86 --> s87
  s87 --> s88
  s88 -->|"no"| s89
  s88 -->|"yes"| s90
  s75 -->|"Audit log, admins only"| s91
  s75 -->|"Staff"| s92
  s92 --> s93
  s93 --> s94
  s94 -->|"no"| s96
  s94 -->|"yes"| s95
```

### Steps

74. The moderator chooses a screen from the menu.
75. Which screen? Overview: 76. Photos: 77. Feedback: 78. Search: 81. Staff: 92. For an admin: Matching: 84, Announcements: 85, Tunables: 86, Audit log: 91. Reports and Automatic shadow bans are parts 2 and 4.
76. "Overview", the front page: a card for each of "Reports", "Automatic shadow bans", "Photos", "Voice answers" and "Feedback", each linked to its screen, saying how many wait, in brackets how many of those came in the last 24 hours, and how long the oldest has waited ("Oldest:"), or "nothing waits.", by the API's clock, with "Late" and the response time in hours past `moderation_response_hours` (the automatic bans past `auto_shadow_ban_review_hours`); reports the reader is a party to and automatic bans on their own identity are not counted. Below, "Told Kumpa they found someone": how many, by reason ("On Kumpa", "Elsewhere", "Another reason"), over the last days the code counts and "In all", naming nobody ([Found them](found-them.md)). An admin also reads "People on Kumpa": how many accounts and finished profiles there are now, and how many of the finished profiles seek women, men and everyone, by the night's count and its day, or "Too few to show yet" while one of the three is under `pond_counter_k` ([People on Kumpa](people-on-kuutti.md), part 3). "Refresh" reads it all again. The end.
77. "Photos", the photo queue, is [Photos](photos.md#part-6-the-photo-queue)'s, and "Voice answers" [the voice answer](voice.md#part-2-somebody-listens-first)'s. The end.
78. "Feedback": what people sent from the app and nobody has handled, how many wait, a bug first and praise last, oldest first within a kind ("Bug", "Idea", "Complaint", "Praise"), each with its text, the app's version, the platform, the language and the time, and "Account" with the sender's id, which links to the person's page ([Settings, consents and feedback](settings-and-feedback.md)).
79. The moderator chooses "Mark as handled" on a row.
80. The API records it handled, by whom and when, with an audit row; marking it a second time is refused. The row says "Handled.", and the focus moves there, including when another moderator handled it first; an unrecognized refusal says "Marking did not work." The end.
81. "Search": the "Account id or case number", then "Open the page". An account id is pasted from a report, a photo, an automatic ban or a feedback row. A case number is the one a person quotes from their sanction's statement (steps 45 to 50); it opens the person's page at that sanction, framed, says "No case has this number." for one nobody has, and lists each sanction should two share it. There is no search by name or anything else: any other text is "This is not an account id or a case number." Reports, automatic bans, photos in review and feedback rows link to the page as well, by their "Account" and its id.
82. The API writes the look to the audit log first, then answers. An id of no account: "No account has this id."
83. The page, "Account" and its id, shows under "State" the account's state and since when, its "Standing", until when, and when it "Registered"; "As the card shows them": the name, the age, the gender, the bio and the answers as others see them; "Photos", each with its state, whether the person hides it and when it was uploaded, shown only on "Show photo", each look an audit row, and beside an approved one "Take down…" ([Photos](photos.md#part-7-taking-down-an-approved-photo)); "Voice answer", where there is one, heard only on "Listen" and taken down the same way; "Sanctions", with the actions and the list (part 3); "Feedback sent"; and "What staff did and saw" about them, the newest first, up to a limit. Never the keyed code, the bank's references or the e-mail. The account appears while its separate sanctions history loads. A deleted account shows its deletion date and nothing else. A response for a page left behind cannot replace the account or report now open. The end.
84. "Matching", an admin's: the one switch that opens or closes matching for everybody, in [People on Kumpa](people-on-kuutti.md#part-2-an-admin-opens-or-closes-matching). The end.
85. "Announcements", an admin's: one admin writes an announcement to everybody and another approves it, in [Announcements](announcements.md#part-1-one-admin-writes-it). The end.
86. "Tunables", an admin's: every tunable by its key, with its value; opened, its versions, newest first, with the value, "From" when, "By" whom and "Why". The admin writes the "New value" and "Why the change", and chooses "Review the change". A value not of the key's type is caught in the form: "This is not a value of the key's type."
87. The panel asks to "Change" the key, with "Now:" and "New:", and offers "Change it" and "Cancel".
88. The API asks whether the value keeps the type its key declared, an object its keys; for the two pass clocks, the liked clock, the like's expiry and the fish's window, which are counted back over the queue's log, whether it is at most the year the log is kept; and whether nobody changed the key meanwhile. Yes: 90. No: 89.
89. The panel says "This is not a value of the key's type.", "The queue keeps its records a year, so this key holds at most 365 days." or "Another admin changed this key meanwhile. Refresh and look again."; anything else, "The change was not saved." Nothing is written. The end.
90. The API writes a new version with the admin and the reason, keeps the earlier ones, and writes the change to the audit log. Every reader uses it from the next request, with no deploy: the automatic rules' thresholds of part 4 too. The panel says "Saved." with the key and its value. The end.
91. "Audit log", an admin's: who did or saw what, newest first, a page at a time with "Newer" and "Older", never all at once, narrowed under "Filters" by who, what, the subject and the days, then "Show". What the automatic rules did shows as "The automatic rules". A staff role given, changed or taken away with the maintainer's own tool is there too, about the identity whose role it is, in words: "Given the role moderator." Its actor is the identity whoever ran the tool gave as their own; every other actor is one a session proved. A read narrowed to one subject is itself an audit row about that subject. No row can be changed or deleted. The end.
92. "Staff": every member of staff by nickname, role and account id, which leads to their page (step 81); "You" marks the reader's own row, and somebody with no account now has a dash. An admin also reads the "Last sign-in" to the panel, or "Never", when and by whom the role was granted, and the identity. A role is granted and taken away with the maintainer's own tool, which writes the change to the audit log (step 91) and which the screen does not mention.
93. "Edit" stands beside the reader's own nickname and those of everybody at their level or below: a moderator has it for moderators, an admin for everybody. Nobody without an account has it. Its step has one field, which an empty value clears, "Save" and "Cancel".
94. The API reads the role again and looks for the person: on staff, with an account, at the reader's level or below? No: 96. Yes: 95.
95. The API keeps the nickname or clears it, with an audit row that says who did it, to whom and which of the two, never the words; saving what stands already writes nothing. The list shows it where it stands. The end.
96. The step says "This person is no longer on staff, or has no account.", or, for a level above the reader's, closes under "Your role does not allow this.". Nothing is written. The end.
97. Nobody has to open the panel to learn that something waits. From eight in the morning in Finland (`staff_mail_hour`), every day, each member of staff whose address was given with the role gets one mail: a line for each queue that holds something, with how many wait, what is new since the day before ("(+2)"), what is late, and what the night rejects as not reviewed within `staff_reject_warning_days`. Nothing goes when nothing waits. When a report comes in, one more goes within a minute, at most one in `staff_report_mail_minutes`. A mail has counts and ages alone, counted for its reader, so a report they are a party to is in none of theirs, and ends with the panel's address. Then: 74.
98. A panel left open, on whatever screen, asks again every two minutes while the session lasts, and the front page (step 76) follows. "Notify me in this browser", on the front page, has the browser ask whether the panel may show notifications; allowed, one says what joined each queue since the last look, in counts alone ("1 new report"), once for all the panel's tabs, and pressing it opens that queue, or the front page for several. Blocked, the front page says "Notifications are blocked in this browser's settings." and asks no more. None come once the tab is closed, nor on a phone. Then: 75.

## Open

- What the panel says lifting a warning does. Its step says "The warning is marked lifted. Nothing else changes for the person." (`admin.sanction.liftEffect.warn` in [messages.yaml](../../packages/i18n/messages.yaml)), and the second look shows it too. Yet the lift takes the warning's notice away from the person's home (step 54), as [ADR-024](../adr/024-sanctions.md) §7 and its History of 2026-10-18 and the API's [sanctions.ts](../../apps/api/src/safety/sanctions.ts) have it, and since #715 a shadow ban's lift does the same to its notice, which its line "Others see the person again…" does not say. ADR-024's History of 2026-11-04 records the lines as findings of #581's table, left as they are for the maintainer. The step's own line, which said "Nothing else changes for them." of a notice, now says what the person is told (#715, ADR-073 §5). Drawn as the API does it, with the panel's words quoted as they stand.

## Where it lives

- Panel: the menu by role in [app.tsx](../../apps/admin/src/app.tsx); the sign-in in [SignIn.tsx](../../apps/admin/src/features/identity/SignIn.tsx), [session.tsx](../../apps/admin/src/features/identity/session.tsx) and [return-path.ts](../../apps/admin/src/features/identity/return-path.ts); the screens in the safety feature: [Overview.tsx](../../apps/admin/src/features/safety/Overview.tsx) with [Headcount.tsx](../../apps/admin/src/features/safety/Headcount.tsx) (an admin's card), [queue-watch.tsx](../../apps/admin/src/features/safety/queue-watch.tsx) (the look every two minutes and its notification) and [NotifyMe.tsx](../../apps/admin/src/features/safety/NotifyMe.tsx), [ReportQueue.tsx](../../apps/admin/src/features/safety/ReportQueue.tsx), [ReportPage.tsx](../../apps/admin/src/features/safety/ReportPage.tsx), [Sanctions.tsx](../../apps/admin/src/features/safety/Sanctions.tsx), [AutomaticBans.tsx](../../apps/admin/src/features/safety/AutomaticBans.tsx), [AccountPage.tsx](../../apps/admin/src/features/safety/AccountPage.tsx), [TakeDown.tsx](../../apps/admin/src/features/safety/TakeDown.tsx), [FeedbackList.tsx](../../apps/admin/src/features/safety/FeedbackList.tsx), [ConfigList.tsx](../../apps/admin/src/features/safety/ConfigList.tsx), [AuditLog.tsx](../../apps/admin/src/features/safety/AuditLog.tsx), [StaffList.tsx](../../apps/admin/src/features/safety/StaffList.tsx); the photo queue's [PhotoQueue.tsx](../../apps/admin/src/features/media/PhotoQueue.tsx), the Matching switch's [MatchingSwitch.tsx](../../apps/admin/src/features/pond/MatchingSwitch.tsx) and the announcements' [Announcements.tsx](../../apps/admin/src/features/notifications/Announcements.tsx); the panel's [README](../../apps/admin/README.md)
- API, identity slice: `GET /admin/auth/start`, the shared `GET /auth/callback`, `POST /admin/auth/exchange`, `GET /admin/whoami`, `POST /admin/auth/logout` in [routes.ts](../../apps/api/src/identity/routes.ts), with [admin-session.ts](../../apps/api/src/identity/admin-session.ts) and [login.ts](../../apps/api/src/identity/login.ts); the staff guard on every admin route in [admin-middleware.ts](../../apps/api/src/lib/admin-middleware.ts), each route's roles pinned in the route table's test, [app.test.ts](../../apps/api/src/app.test.ts)
- API, safety slice ([README](../../apps/api/src/safety/README.md)): `GET /admin/reports`, `GET /admin/reports/{id}`, `GET /admin/reports/{id}/copy/{seq}/photo`, `GET /admin/reports/{id}/photo`, `POST /admin/reports/{id}/decision` in [report-admin-routes.ts](../../apps/api/src/safety/report-admin-routes.ts) and [report-queue.ts](../../apps/api/src/safety/report-queue.ts); `GET /admin/sanctions/automatic`, `GET` and `POST /admin/accounts/{id}/sanctions`, `POST /admin/accounts/{id}/bans`, `POST /admin/sanctions/{id}/lift` and `/review`, `POST /admin/bans/{id}/lift` and `/review` in [sanction-routes.ts](../../apps/api/src/safety/sanction-routes.ts) and [sanctions.ts](../../apps/api/src/safety/sanctions.ts); the six rules in [automatic.ts](../../apps/api/src/safety/automatic.ts); `GET /admin/overview` in [overview-routes.ts](../../apps/api/src/safety/overview-routes.ts); `GET /admin/accounts/{id}` in [account-routes.ts](../../apps/api/src/safety/account-routes.ts) with [accounts.ts](../../apps/api/src/safety/accounts.ts); `GET /admin/feedback` and `POST /admin/feedback/{id}/handled` in [feedback-routes.ts](../../apps/api/src/safety/feedback-routes.ts) with [feedback.ts](../../apps/api/src/safety/feedback.ts); `GET /admin/config` and `POST /admin/config/{key}` in [config-routes.ts](../../apps/api/src/safety/config-routes.ts) with [config.ts](../../apps/api/src/safety/config.ts); `GET /admin/audit` in [audit-routes.ts](../../apps/api/src/safety/audit-routes.ts); `GET /admin/staff` and `POST /admin/staff/{id}/nickname` in [staff-routes.ts](../../apps/api/src/safety/staff-routes.ts) with [staff.ts](../../apps/api/src/safety/staff.ts); the mail to staff in [staff-mail.ts](../../apps/api/src/safety/staff-mail.ts), by the counts of [queues.ts](../../apps/api/src/safety/queues.ts); a take-down through `POST /admin/photos/{id}/decision` in the media slice's [admin-routes.ts](../../apps/api/src/media/admin-routes.ts)
- The person's side: the warning's notice in [notifications.ts](../../apps/api/src/notifications/notifications.ts); what a shadow ban withholds in a conversation in the chat slice's [repo.ts](../../apps/api/src/chat/repo.ts); the night's `end-suspensions` job in [boot.ts](../../apps/api/src/boot.ts)
- Spec: [admin-session.feature](../../features/identity/admin-session.feature), [report-queue.feature](../../features/safety/report-queue.feature), [report-decision.feature](../../features/safety/report-decision.feature), [sanctions.feature](../../features/safety/sanctions.feature), [automatic-shadow-bans.feature](../../features/safety/automatic-shadow-bans.feature), [velocity.feature](../../features/safety/velocity.feature), [feedback.feature](../../features/safety/feedback.feature), [config.feature](../../features/safety/config.feature), [audit.feature](../../features/safety/audit.feature); a take-down in [moderation.feature](../../features/media/moderation.feature)
- Maestro: the panel's own flows are Playwright's ([README](../../apps/admin/e2e/README.md)): [sign-in.spec.ts](../../apps/admin/e2e/sign-in.spec.ts), [roles.spec.ts](../../apps/admin/e2e/roles.spec.ts) (a screen the role does not open), [staff.spec.ts](../../apps/admin/e2e/staff.spec.ts) (the staff list and a nickname), [notifications.spec.ts](../../apps/admin/e2e/notifications.spec.ts) (a panel left open), [report.spec.ts](../../apps/admin/e2e/report.spec.ts) (a report with its pointed photo, dismissed), [sanctions.spec.ts](../../apps/admin/e2e/sanctions.spec.ts) (a person's page, a suspension applied and lifted, a take-down); the app's [sign-in-refusals.yaml](../../apps/mobile/e2e/flows/sign-in-refusals.yaml) walks a banned person refused at the bank login (step 50)
- ADRs: [ADR-006](../adr/006-photo-moderation.md) §5 and §6 (staff sessions, the audit log), [ADR-023](../adr/023-feedback-from-the-app.md) (feedback), [ADR-024](../adr/024-sanctions.md) (sanctions), [ADR-089](../adr/089-telling-the-moderators.md) (the mail to staff, and an open panel's notifications), [ADR-073](../adr/073-telling-a-sanction.md) (what a sanction tells its person), [ADR-025](../adr/025-admin-host.md) (the panel's host), [ADR-026](../adr/026-limits-per-person-and-sign-in-doors.md) §4 (too many sign-ins), [ADR-030](../adr/030-reports-and-blocks.md) §6, §8, §12 and §13 (what each side learns, the frozen copy, the photo a report points at), [ADR-031](../adr/031-chat.md) §4 (what a shadow ban withholds in a conversation), [ADR-033](../adr/033-automatic-shadow-bans.md) (automatic shadow bans), [ADR-040](../adr/040-found-them.md) (the front page's count), [ADR-041](../adr/041-velocity.md) (velocity), [ADR-050](../adr/050-admin-components.md) (the panel's components), [ADR-051](../adr/051-admin-flows-with-playwright.md) (the panel's flows), [ADR-062](../adr/062-one-queue.md) §9 (no ceiling on cards, the alarms that stand), [ADR-084](../adr/084-mail-suppression-and-inactivity.md) (mail suppression and the opt-in reminder)
- Rules: the register's [Safety](../decisions.md#safety), [Sign-in and identity](../decisions.md#sign-in-and-identity), [Photos](../decisions.md#photos) and [Retention](../decisions.md#retention) rows
- Other flows: [Report and block](report-and-block.md), [Photos](photos.md), [People on Kumpa](people-on-kuutti.md), [Announcements](announcements.md), [Signing in](sign-in.md)

## History

- 2026-09-25 (#49, PR #60): staff sign in to the panel with their bank, through the same login as everyone, when their identity has a role; an eight-hour session with no refresh, and every look and decision an audit row.
- 2026-10-12 (#250, PR #266): a session that ends or is taken away sends the panel back to the sign-in, which says the session has ended.
- 2026-10-15 (#171, PR #295): the feedback people send from the app waits in the panel, a bug first, until a moderator marks it handled.
- 2026-10-16 (#302, PR #314): a page per screen and a menu by role; a role with no screen is told so, and the sign-in comes back to the page it started from.
- 2026-10-16 (#307, PR #315): sanctions are recorded and settle the person's state: a suspension or a ban ends every session and refuses the bank login, a shadow ban hides the person without telling them, and the night lifts a suspension at its day.
- 2026-10-16 (#304, #305, PR #316): an admin reads every tunable with its versions and changes one with a reason, used from the next request.
- 2026-10-16 (#303, PR #317): the panel opens on what waits in each queue and how long the oldest has, Late past `moderation_response_hours`.
- 2026-10-16 (#306, PR #320): a person's page, opened by account id only, every look an audit row.
- 2026-10-16 (#309, #310, PR #321): admins read the audit log fifty rows a page, and the staff list with each member's last sign-in.
- 2026-10-16 (#308, PR #322): staff warn, hide, suspend or ban from a person's page through a confirm step, a ban an admin's; somebody else may look at a sanction again, and any may be lifted.
- 2026-10-16 (#313, PR #323): the panel gets a host of its own on staging, so staff open it from their browser rather than a developer's machine.
- 2026-10-16 (#41, PR #325): too many sign-ins started from one address are refused before the bank, and the panel asks for a minute's wait.
- 2026-10-17 (#202, #250, PR #330): a refused staff bank login of a known identity in good standing is recorded on it, and a staff attempt the API no longer takes goes back to the panel, not to the app.
- 2026-10-17 (#348, PR #352): a ban closes the person's conversations for good, and a shadow-banned person's lines are withheld from the people they write to until the lift.
- 2026-10-19 (#176, PR #367): a warned person sees the warning among the notices on the home screen until they read it.
- 2026-10-19 (#311, PR #369): the report queue: reports waiting oldest first, those about one person together, with both people's histories, the decided ones behind a filter, and none the moderator is a party to.
- 2026-10-19 (#312, PR #370): a moderator opens a report, reads the reporter's words and the conversation as it was when reported, sees its photos on request, and dismisses it or closes it as acted on with a sanction.
- 2026-10-19 (#105, PR #371): three rules hide a person at once on reports by different people, many first messages or the same first message to many; moderators confirm or reverse each under Automatic bans, and a confirmed one may close the reports filed before it.
- 2026-10-21 (#83, PR #392): the front page also counts how many told Kuutti they found someone, by reason.
- 2026-10-21 (#86, PR #400): three velocity rules hide an account that takes in other people's photos, cards or the round faster than a person does, on the same list, for the reason Scraping.
- 2026-10-27 (#477, PR #479): a moderator takes down one approved photo from the person's page, through a step that says what it does and a reason the owner is told; nothing is deleted, and it is not a sanction.
- 2026-10-27 (#476, PR #481): a report can point at the one photo it is about: a conversation's line is marked and listed first, and a card's photo is shown on request with the take-down beside it.
- 2026-10-29 (#470, PR #498): a shadow ban also holds back the person's read mark from the people they talk to, and a lift brings nothing it withheld into a conversation that ended meanwhile.
- 2026-10-31 (#500, PR #555): an admin's menu gains Ponds, where matching was opened pond by pond, as the pond's gate goes.
- 2026-11-01 (#500, PR #563): Ponds becomes Matching, one switch for everybody, and a person's page no longer names a pond.
- 2026-11-03 (#502, PR #578): with one queue in the day's round's place and no ceiling on cards, the rule on cards served is switched on beside the one on photos, and the read rule counts reads of the queue; a shadow-banned person's waiting likes and fish are held back until the lift, those queued before the ban too.
- 2026-11-03 (#575, PR #582): opening a starred person's card counts as a read of the queue for the read rule.
- 2026-11-05 (#581, PR #600): the panel's words: the menu says Automatic shadow bans and Photos, as their screens do; a count reads as so many waiting or "Nothing waiting"; the actions are Warn, Shadow ban, Suspend and Ban; a report's reason stands at the top of its page, not beside the actions; the header no longer says when the session ends, and Sign in and Staff lose their explanations.
- 2026-11-07 (#573, PR #646): an admin's menu gains Announcements, where one admin writes an announcement to everybody and another approves it.
- 2026-11-13 (#657): a failed exchange request returns to Sign in with the existing failure message.
- 2026-11-13 (#380): pending confirmations stay open; session checks precede staff screens, late page answers are ignored, and completed feedback receives focus without offering the action again.
- 2026-11-16 (#687): a clock counted back over the queue's log is refused past the year the log is kept, in words of its own.
- 2026-11-16 (#700, PR #701): the panel's overview and its sanctions, and a ban's refusal at the bank, name the app Kumpa.
- 2026-11-16 (#208): the researcher's role leaves the panel, so every role that signs in opens screens, and a person's page has no research id to leave out.
- 2026-11-17 (#715, PR #719): every sanction staff applies tells its person what it does, why, the section of the terms and how to contest it, by writing to hello@kuutti.app, a moderator's shadow ban included and at once, in the app or at the bank login and once by e-mail to a confirmed address; each step in the panel says what the person is told. An automatic rule's shadow ban is still never told, and its review hours go from 48 to 168.
- 2026-11-18 (#681): the star is the Later list, which Later puts people on: opening a card from it is still a read of the queue, and a ban takes the person off others' lists.
- 2026-11-21 (#715, PR #742): to contest a sanction the person writes to hello@kumpa.fi, the website's address, which the statement names in the app, at the bank login and in the mail.
- 2026-12-25 (#196) Sanction mail skips suppressed addresses.
- 2026-12-25 (#192): a staff role given, changed or taken away is an audit row, written with the role, with who did it by their own word; the Audit log says it in words. The roles given before have none.
- 2026-12-29 (the designers' "Let them hear you"): "Voice answers", a queue of its own in the menu and on the front page; a person's page and a card's report play one on request and can take an approved one down.
- 2026-12-30 (#929): the menu in two groups, "Moderation" and "Administration", which open and close; "A person" is called "Search" and still takes an account id alone.
- 2026-12-30 (#929): "Staff" opens to moderators, by nickname, role and account id, and staff give one another nicknames; who gave a role and the last sign-in stay an admin's.
- 2026-12-30 (#929): staff are mailed each morning what waits and when a report comes in, and the front page says how many are new in the last 24 hours.
- 2026-12-30 (#929): an open panel looks at the queues every two minutes, its front page keeps up by itself, and the browser may say what is new.
- 2026-12-30 (#929): each sanction's statement ends with a case number for the person to quote; the number stands on the sanction in the panel, and Search takes it and opens the person's page at that sanction.
- 2026-12-30 (#929): an admin's front page also says how many accounts and finished profiles there are, and how many people seek women, men and everyone.
- 2027-01-01 (#975): opening the card of somebody one liked is counted by the automatic rules as opening one from the Later list is, and a shadow ban takes the person off others' lists of likes too.
