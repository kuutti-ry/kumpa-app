# Inviting a friend

<!-- draws
apps/mobile/src/features/rewards/Invitations.tsx
apps/mobile/src/features/rewards/RedeemInvitation.tsx
apps/mobile/src/features/rewards/held-code.ts
apps/mobile/app/+native-intent.ts
apps/mobile/src/features/rewards/InvitationStep.tsx
apps/mobile/src/features/rewards/useInvitations.ts
apps/mobile/src/features/rewards/words.ts
apps/mobile/src/features/identity/onboarding/OnboardingScreen.tsx
apps/mobile/src/features/notifications/Notices.tsx
apps/api/src/rewards/routes.ts
apps/api/src/rewards/invitations.ts
apps/api/src/rewards/repo.ts
apps/api/src/rewards/link.ts
apps/api/src/rewards/ledger.ts
apps/api/src/jobs/invitation-count.ts
apps/api/src/jobs/pool.ts
-->

How a person whose profile is complete invites a friend with a code and one link, how the friend gets the app and uses the code, and what both earn the night the friend's profile is complete. It is for the person who invites and for the friend they invite.

## Part 1: making and sharing an invitation

```mermaid
flowchart TB
  accTitle: Inviting a friend, part 1: making and sharing an invitation
  accDescr: The person opens Invitations in Settings. Once their profile is complete, they create an invitation, see its code once, and hand a message with one link and the code to the phone's share sheet. An invitation waiting to be used can be withdrawn after a dialog.
  subgraph person["The person"]
    s1(["Opens Invitations in Settings"])
    s5["Chooses Create an invitation"]
    s10["Chooses Share the code"]
    s13["Chooses Withdraw beside an invitation waiting, and confirms"]
  end
  subgraph app["The app"]
    s3(["Says: You can invite friends once your profile is complete."])
    s4["Explains flowers and lists unused invitations and any flowers left from invitations"]
    s7(["Explains the limit on unused invitations"])
    s9["Shows the code once, large, with Share the code"]
    s11["Hands the share sheet a message with one link that carries the code, and the code"]
    s15(["Says the invitation was withdrawn, and it leaves the list"])
  end
  subgraph api["The API"]
    s2{"The person's profile complete now?"}
    s6{"Fewer invitations waiting than invitations_open?"}
    s8["Makes a code and keeps only a one-way fingerprint of it"]
    s14["Deletes the open invitation"]
  end
  subgraph other["The other person"]
    s12(["The friend gets the message, outside Kuutti: part 2"])
  end
  s1 --> s2
  s2 -->|"no"| s3
  s2 -->|"yes"| s4
  s4 --> s5
  s5 --> s6
  s6 -->|"no"| s7
  s6 -->|"yes"| s8
  s8 --> s9
  s9 --> s10
  s10 --> s11
  s11 --> s12
  s4 --> s13
  s13 --> s14
  s14 --> s15
```

### Steps

1. The person opens Invitations in Settings. Once they may invite, its row says how many invitations wait to be used, or "Create an invitation" while none does.
2. The API reads the person's invitations, each time Invitations opens and when the app comes back to the front, and answers whether the person's profile and onboarding are complete now, by the test People uses (every step onboarding asks, enough approved photos, the current consents and an account in good standing); whether they may still type a friend's code; what an invitation earns today under `invitation_reward`; their invitations waiting; and their unused flowers from invitations. A shadow ban changes nothing here, since a shadow ban never shows. Yes: 4. No: 3.
3. The app says "You can invite friends once your profile is complete." While the person may still type a code of their own, its field is below (part 2, from step 25). The flow ends here for them.
4. The app says what an invitation earns, a whole sentence for the sides `invitation_reward` names, the person and the friend ("When a friend you invite finishes their profile, you get …"), with "A flower is a like that comes first in the other person's queue, ahead of ordinary likes."; neither is said while an invitation earns nothing. Then "Create an invitation"; the invitations under "Waiting to be used", each "Made {date}" with "Withdraw"; and any unused flowers ("You have one unused flower from an invitation."). It never names a friend, and never says that one used a code and has not finished. Creating one: 5. Withdrawing one: 13.
5. The person chooses "Create an invitation".
6. The API counts the person's invitations waiting, under a lock on the account, in the statement that makes the new one. Fewer than `invitations_open`, and never more than a ceiling the contract sets whatever the panel says: 8. Otherwise: 7. A profile no longer complete meanwhile is refused in the words of step 3.
7. The app says "You’ve reached the limit for unused invitations. Withdraw one or wait until a friend uses one." Nothing was made.
8. The API makes a code from an alphabet without look-alike letters, shown in groups, and keeps only a one-way fingerprint of it. The code itself is in no record, log line or export.
9. "Your invitation is ready. Its code is below." is said aloud, and the app shows the code under "Your invitation code", large, selectable and read to a screen reader one character at a time, with "You’ll only see this code once. Share it with one friend." The code goes from the screen once a later read no longer lists it as waiting: a friend used it, or it was withdrawn.
10. The person chooses "Share the code".
11. The app hands the phone's share sheet a message: "You're invited to Kumpa, a free dating app for Finland where everyone signs in with their bank ID.", then, while `invitation_reward` gives the friend a flower, what the code earns the friend and the person, with "A flower is a like that says a little more."; then "Get the app:" and the one link, an address of the API's with the code in it; then "After signing in, type this code:" and the code. Nothing else about the person. If the sheet does not open, the app says "Couldn’t open the sharing menu. You can copy the code above instead."
12. The friend gets the message in whatever app the person chose, outside Kuutti. Part 2 follows the friend.
13. The person chooses "Withdraw" beside an invitation waiting; a dialog asks "Withdraw this invitation?" ("Its code stops working at once."), and they choose "Withdraw the invitation". "Keep it" closes the dialog.
14. The API deletes the invitation, if it is the person's own and still waiting. One a friend has used cannot be withdrawn.
15. "The invitation was withdrawn. Its code no longer works." is said aloud, and the invitation leaves the list; the code goes from the screen if it was this one's. Where the list cannot be read again, the words are drawn too.

## Part 2: the friend follows the link and uses the code

```mermaid
flowchart TB
  accTitle: Inviting a friend, part 2: the friend follows the link and uses the code
  accDescr: On a phone that has Kumpa the link opens it, and Kumpa keeps the code. Otherwise the link sends a phone to its store, and anything else to the website. After the bank login the friend is offered the code once in onboarding, with a code that came by the link or with an Android install already in the field, or uses it later in Settings. The API counts the day's tries, checks the friend and then the code, and records the invitation used.
  subgraph app["The app"]
    s21["Keeps the link's code on the phone and opens at home"]
    s24(["Onboarding goes on to its next step without a code"])
    s25["Asks Did a friend invite you? once, on the first walk after the bank login, with what the code earns, the field, a code that came by itself already in it, and Skip"]
    s28(["Says: You’ve reached today’s limit. Try again after midnight."])
    s30(["Says this account cannot use an invitation code"])
    s32["Says: That code does not work. Check it and try again."]
    s34(["Says: Invitation code accepted. Part 3"])
  end
  subgraph api["The API"]
    s17{"Which phone asks?"}
    s18["Sends an iPhone or iPad to the App Store"]
    s19["Sends an Android phone to Play, the code with it"]
    s20["Sends anything else, or a phone whose store is not out yet, to the website, kumpa.fi"]
    s23{"May the friend still use a code?"}
    s27{"Tries left today, by invitation_tries_per_day?"}
    s29{"May the friend still use a code, checked again?"}
    s31{"An open invitation with this code, and not the friend's own?"}
    s33["Records that the friend used the invitation: it leaves the person's list"]
  end
  subgraph other["The other person"]
    s16{"The friend taps the link: does the phone hand it to Kumpa?"}
    s22["Gets the app if the phone has none, answers onboarding's questions and signs in with the bank"]
    s26{"Uses a code, typed or already in the field, or skips?"}
  end
  s16 -->|"yes"| s21
  s16 -->|"no, the browser opens it"| s17
  s17 -->|"iPhone or iPad"| s18
  s17 -->|"Android"| s19
  s17 -->|"anything else"| s20
  s18 --> s22
  s19 --> s22
  s21 --> s22
  s20 --> s22
  s22 --> s23
  s23 -->|"no"| s24
  s23 -->|"yes"| s25
  s25 --> s26
  s26 -->|"skips"| s24
  s26 -->|"uses one"| s27
  s27 -->|"no"| s28
  s27 -->|"yes"| s29
  s29 -->|"no"| s30
  s29 -->|"yes"| s31
  s31 -->|"no"| s32
  s32 --> s26
  s31 -->|"yes"| s33
  s33 --> s34
```

### Steps

16. The friend taps the link in the message. A phone that has Kumpa, and has checked with the link's address that such links are Kumpa's, hands the link to Kumpa: 21. Any other phone, and a computer, opens it in the browser: 17.
17. The API looks at which phone asks, by the request's User-Agent alone. The code is never looked up, so every code gets the same answer, and nothing is kept. iPhone or iPad: 18. Android: 19. Anything else: 20.
18. An iPhone or an iPad goes to the App Store, or to the website, kumpa.fi, while the store's listing is not out (#193). The App Store carries nothing through an install, so the friend types the code (25), or taps the link once more when Kumpa is on the phone (16). Then 22.
19. An Android phone goes to Play, the code with it as the install referrer, which Kumpa asks Play for once, when the code's field first shows (25); or to kumpa.fi while the listing is not out. Then 22.
20. Anything else goes to kumpa.fi, whose page has both stores. Then 22.
21. Kumpa keeps the link's code on the phone and opens at home. It keeps one code, the newest link's, and only what reads as a code: a link with anything else opens home with nothing kept. Nothing is looked up or sent, and no code is used by a tap on a link. The code waits on the phone, across the bank login and onboarding, until it is used or refused (30, 32, 34). A friend who has not signed in: 22. One who has: 23, the next time onboarding's step or Invitations opens.
22. The friend gets the app if the phone has none, answers onboarding's questions, picks their photos, accepts the terms and signs in with their bank ([Signing in](sign-in.md), [Onboarding](onboarding.md)).
23. Onboarding asks the API whether the friend may still use a code: their profile and onboarding are not complete, their identity has never had an account deleted, they have used no code before, and they have agreed to the terms and the privacy notice in force ([Onboarding](onboarding.md), step 46). Yes: 25. No, or the question could not be answered: 24.
24. Onboarding goes on to its next step, the photos or whatever is still open, without asking for a code. The flow ends here for the friend.
25. Onboarding asks "Did a friend invite you?" once, on the friend's first walk after the bank login, after "Identity verified", with what the code earns them while `invitation_reward` gives the friend a flower ("The code earns you … once your profile is complete."), the field "Invitation code", which shows the code's shape while it is empty, "Use the code" and "Skip"; it has no step number, as no step after the bank has. A code the phone kept from the link (21), or on an Android phone the one Play says the install came with, asked once, is already in the field in its two groups, unless the friend typed first; it is theirs to send, change or clear. The same field stays in Settings' Invitations, under "Have an invitation code?", for as long as step 23's answer is yes, so a friend who skipped, or got the code later, uses it there, and the steps from 26 on are the same.
26. The friend types the code, or leaves the one already in the field, or chooses "Skip". "Use the code" stays dimmed until what is in the field reads as a code (upper or lower case, with or without spaces and the hyphen, O read as zero, I and L as one), so a slip spends no try. Chooses "Use the code": 27. Skips: 24, and a code the phone kept stays for Settings.
27. The API counts the friend's tries of the Finnish day: every code typed counts, whatever the answer. Within `invitation_tries_per_day`: 29. Otherwise: 28.
28. The app says "You’ve reached today’s limit. Try again after midnight." The flow ends here for today; a code the phone kept stays.
29. The API checks the friend again, as in step 23, under a lock on their account, before it looks at the code, so it tells nothing about a code to somebody who could not use one. Yes: 31. No: 30.
30. The app says "You can’t use an invitation code on this account. Only new members can use one, and only once, before completing their profile." It never says which condition failed. If the code was the one the phone kept, the phone forgets it.
31. The API looks the code up. An open invitation with that code, made by somebody else: 33. A code that does not exist, one already used and the friend's own all get the same answer: 32.
32. The app says "That code does not work. Check it and try again." If the code was the one the phone kept, the phone forgets it, so it is not offered again. Back to 26.
33. The API records that the friend used the invitation. It leaves the person's list of invitations waiting, and the person's screen shows nothing more about it. A person can use one invitation, ever.
34. The app says "Invitation code accepted."; in onboarding, "Continue" goes on to its next step. The phone forgets any code it kept. Part 3.

## Part 3: the night counts it

```mermaid
flowchart TB
  accTitle: Inviting a friend, part 3: the night counts it
  accDescr: The first night the friend’s profile is complete, the invitation counts. The inviter gets a notice. A friend who earns flowers also gets a notice. The app spends flowers from invitations after the regular allowance runs out.
  subgraph person["The person"]
    s40["Chooses Got it, and the notice leaves home"]
    s42(["The app uses flowers from invitations after the regular allowance runs out"])
  end
  subgraph app["The app"]
    s38["Shows the person, on home under Notices: A friend used your invitation, with what it earned"]
    s39["Shows the friend, while invitation_reward gives them a flower: Your invitation reward"]
  end
  subgraph other["The other person"]
    s35["Finishes their profile"]
    s41["Chooses Got it"]
    s43(["The friend uses flowers the same way"])
  end
  subgraph night["The night's jobs"]
    s36{{"Waits for the first night the friend's profile is complete"}}
    s37["Counts the invitation once and awards flowers according to invitation_reward"]
  end
  s35 --> s36
  s36 --> s37
  s37 --> s38
  s38 --> s40
  s40 --> s42
  s37 --> s39
  s39 --> s41
  s41 --> s43
```

### Steps

35. The friend finishes their profile: every step onboarding asks, with approved photos and the current consents ([Onboarding](onboarding.md), [Photos](photos.md)).
36. The night's jobs wait for the first night the friend's profile and onboarding are complete, by the test People uses, whether or not matching has opened. The count runs as a batch at night, so its moment tells the person neither which friend it was nor how far the friend got. A friend suspended or banned is not complete while it stands, so their invitation waits.
37. The night counts the invitation once: the person earns the flowers `invitation_reward` gives the inviter that night, and the friend the flowers it gives the friend. An invitation whose inviter deleted their account before it counted still counts, for the friend alone: they get their flowers and their notice, and nothing tells them the inviter left. A friend who deletes their account before this night takes the invitation they used with them, uncounted. Then 38 for the person and 39 for the friend.
38. On the person's home screen, under "Notices", the app says "A friend used your invitation": "Somebody you invited has finished their profile." and what it earned, or "Thank you for inviting them." when it earned nothing; never who ([Notifications and notices](notifications.md)). There is no push.
39. A friend who earns a flower sees "Your invitation reward" and "The invitation earned you a flower." The notice leaves out the inviter’s name. There is no push.
40. The person chooses "Got it", and the notice leaves home.
41. The friend chooses "Got it".
42. Invitations shows any unused flowers from invitations. Once the person has used the regular `fish_budget` for `fish_window_days`, the next flower comes from this balance automatically. Sending it still uses one of the day’s likes. Changing the decision that day returns the flower. Liking someone back uses no flower. See [People](queue.md).
43. The same rules apply to the friend’s flowers.

## Open

- **Where Invitations sits in Settings.** The code has Invitations as a row of Settings' one list, under Community, that opens in place ([SettingsScreen.tsx](../../apps/mobile/src/features/settings/SettingsScreen.tsx), since #511, PR #516); [ADR-044](../adr/044-invitations.md) §12 still says Settings › Invitations, a row under Account, at a route that is gone. The register has no note on it yet. Step 1 says neither.

## Where it lives

- Screens: the Invitations row of Settings, [SettingsScreen.tsx](../../apps/mobile/src/features/settings/SettingsScreen.tsx), holding the rewards slice's [Invitations.tsx](../../apps/mobile/src/features/rewards/Invitations.tsx), [RedeemInvitation.tsx](../../apps/mobile/src/features/rewards/RedeemInvitation.tsx), [held-code.ts](../../apps/mobile/src/features/rewards/held-code.ts) (the code kept from a link or from Play, fed by [+native-intent.ts](../../apps/mobile/app/+native-intent.ts)), [useInvitations.ts](../../apps/mobile/src/features/rewards/useInvitations.ts) and [words.ts](../../apps/mobile/src/features/rewards/words.ts) ([README](../../apps/mobile/src/features/rewards/README.md)); onboarding's step, [InvitationStep.tsx](../../apps/mobile/src/features/rewards/InvitationStep.tsx), in [onboarding.tsx](../../apps/mobile/app/onboarding.tsx) and [OnboardingScreen.tsx](../../apps/mobile/src/features/identity/onboarding/OnboardingScreen.tsx); the notices on home, [index.tsx](../../apps/mobile/app/index.tsx), in [Notices.tsx](../../apps/mobile/src/features/notifications/Notices.tsx)
- API: `GET /invitations`, `POST /invitations`, `DELETE /invitations/{id}` and `POST /invitations/redeem` in the rewards slice ([routes.ts](../../apps/api/src/rewards/routes.ts), [invitations.ts](../../apps/api/src/rewards/invitations.ts), [repo.ts](../../apps/api/src/rewards/repo.ts), [README](../../apps/api/src/rewards/README.md)); the one link, `GET /i/{code}`, in [link.ts](../../apps/api/src/rewards/link.ts), and the two files that make its address Kumpa's on a phone, in the identity slice's [links.ts](../../apps/api/src/identity/links.ts); whether a profile is complete in the jobs' [pool.ts](../../apps/api/src/jobs/pool.ts); the night's count, [invitation-count.ts](../../apps/api/src/jobs/invitation-count.ts), run by [boot.ts](../../apps/api/src/boot.ts); the notices in [notifications.ts](../../apps/api/src/notifications/notifications.ts); spending what was earned in [ledger.ts](../../apps/api/src/rewards/ledger.ts), called by the matching slice's decisions in [queue.ts](../../apps/api/src/matching/queue.ts)
- Config: `invitation_reward`, `invitations_open`, `invitation_tries_per_day`, `fish_budget` and `like_budget_balanced` in `matching_config` (defaults in [seed.ts](../../packages/db/src/seed.ts)); the stores' addresses are the API's configuration, unset until each listing is out; a phone hands the link to Kumpa only where the API serves that platform's file, which is configuration too (`docs/runbooks/devices.md`, Verified links), and until then every tap takes the browser's way (17)
- Spec: [earned.feature](../../features/matching/earned.feature) (spending what was earned); the invitations' scenarios in [erasure.feature](../../features/identity/erasure.feature); the routes, the link and the night's count have ordinary tests
- Maestro: [invite.yaml](../../apps/mobile/e2e/flows/invite.yaml) (create, share, withdraw); [onboarding.yaml](../../apps/mobile/e2e/flows/onboarding.yaml) skips the code step; a tap on the link has no flow yet ([ADR-074](../adr/074-the-links-the-app-takes.md), Left out on purpose)
- ADRs: [ADR-044](../adr/044-invitations.md), [ADR-074](../adr/074-the-links-the-app-takes.md) §4, [ADR-060](../adr/060-no-waiting-at-the-pond.md) §7, [ADR-032](../adr/032-notification-choices-and-notices.md), [ADR-039](../adr/039-the-fish.md), [ADR-036](../adr/036-the-days-likes.md)
- Rules: the register's [Invitations and rewards](../decisions.md#invitations-and-rewards) and [Likes and fish](../decisions.md#likes-and-fish) rows.

## History

- 2026-10-22 (#107, PR #417): a person whose profile is complete makes an invitation, shares its code and withdraws an open one in Settings › Invitations; the friend types the code once in onboarding or in Settings; the night counts it and the person earns what `invitation_reward` says, with a notice on home.
- 2026-10-22 (#418, PR #422): the consents move before the bank login, so the code step comes first in onboarding and counts no number in "Step x of n".
- 2026-10-30 (#511, PR #516): Invitations becomes a row of Settings' one list.
- 2026-10-31 (#500, PR #555): a person may invite once their profile is complete, as asked when Invitations is read, and an invitation counts the first night the friend's profile is complete, with no gate's count before it.
- 2026-11-03 (#503, PR #579): an invitation earns fish alone, for the person and now for the friend too, each told by a notice on home, and the friend is told beforehand what the code earns them; earned likes go; an inviter who deleted their account before the count still leaves the friend their fish.
- 2026-11-04 (#581, PR #590): Invitations loses its opening line and its count of friends who finished; its button is "Create an invitation".
- 2026-11-07 (#574, PR #642): the shared message carries one link with the code, which sends a phone to its store and anything else to the website.
- 2026-11-16 (#700, PR #701): the invitation's message and the line under the code name the app Kumpa.
- 2026-11-17 (#208): the website the link sends a computer to, or a phone whose store is not out, is kumpa.fi, the site's home since that day.
- 2026-11-17 (#184, PR #723): on a phone that has Kumpa the link opens it, and its code waits in the code's field; on Android the code comes with an install from the link too. Nothing uses it but the friend's own tap.
- 2026-11-19 (#681): the name and the other first questions move before the bank login, so the code step is onboarding's first after the bank and goes on to what the card shows of the home or the ages.
- 2026-12-25 (#55): the code screen explains when to save the code, and both friends see their rewards as flowers.
- 2026-12-26 (#863): everything is asked before the bank login, so the code step comes on the first walk after it, behind "Identity verified" and what the card shows of the home, and the photos follow it; the field shows the code's shape while it is empty.
- 2026-12-28 (the designers' notes): the code is asked right after "Identity verified", since what the card shows of the home is asked with the postal code, before the bank.
- 2026-12-29 (#911): the privacy notice's or the terms' version before is enough for a code while it still counts.
- 2026-12-29 (#911): a code needs the terms and the privacy notice in force, the newest on the website, and no version before them.
