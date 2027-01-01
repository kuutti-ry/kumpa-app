# E-mail and its confirmation

<!-- draws
apps/mobile/app/account/email.tsx
apps/mobile/src/features/settings/SettingsScreen.tsx
apps/mobile/src/features/identity/EmailCard.tsx
apps/mobile/src/features/identity/email-client.ts
apps/mobile/src/features/notifications/InactivityMailChoice.tsx
apps/api/src/identity/account-routes.ts
apps/api/src/identity/email.ts
apps/api/src/notifications/announcements.ts
apps/api/src/notifications/routes.ts
apps/api/src/notifications/inactivity.ts
apps/api/src/notifications/unsubscribe.ts
apps/api/src/lib/mail-suppression.ts
apps/api/src/lib/mail-feedback.ts
-->

Members can add an optional e-mail address in Settings or after the last of the [profile questions](profile.md#part-4-the-later-questions). Kumpa sends a confirmation code, then account decisions, any announcements the member has enabled and one reminder after a long absence if they ask for it. Other members never see the address, and it cannot be used to sign in.

## Part 1: adding an address

```mermaid
flowchart TB
  accTitle: Adding an address
  accDescr: The person opens the e-mail in Settings or after the last later question, types an address and sends it with Send a confirmation code. A malformed address is refused in words. A valid one is stored unconfirmed, and the app asks for its code by itself.
  subgraph person["The person"]
    s1(["Opens the E-mail row in Settings, or reaches the end of the later questions"])
    s5["Types an address and taps Send a confirmation code"]
  end
  subgraph app["The app"]
    s2["Asks for the address"]
    s4["Shows why the address is asked, the field E-mail address, and Send a confirmation code for an address not kept yet"]
    s7["Says That does not look like an e-mail address."]
    s9(["Asks for a code by itself: part 2"])
  end
  subgraph api["The API"]
    s3["Answers the address, whether it is confirmed, and whether a code waits"]
    s6{"An e-mail address?"}
    s8["Stores it unconfirmed, drops a code that waited for an old one, and sends nothing yet"]
  end
  s1 --> s2
  s2 --> s3
  s3 --> s4
  s4 --> s5
  s5 --> s6
  s6 -->|"no"| s7
  s7 --> s5
  s6 -->|"yes"| s8
  s8 --> s9
```

### Steps

1. The person opens Settings and the row "E-mail", there while they are signed in, which opens in place; its value is the address once it is confirmed, "(the address), not confirmed yet", marked, while it waits for its code, or "Add your e-mail". Or they reach the last of the later screens, "When you have a moment", after the last of the profile's later questions, where the same card stands as "A way to stay in touch", with "Done" under it, which leads to the lock's one offer ([The app lock](app-lock.md)) or home, with the questions no longer behind it.
2. The app asks the API for the person's address, saying "Loading…".
3. The API answers the address or none, whether it is confirmed, and until when a code waits for it. If the read fails, the app says why and offers the way out that fits.
4. The app says "Your e-mail address is optional. Other members can’t see it, and you can’t use it to sign in. Once you confirm it with a code, we’ll send you announcements and decisions about your account. You can turn off announcement e-mails in Settings.", then the field "E-mail address", and "Send a confirmation code", drawn only while the field holds an address other than the one kept; the keyboard's own send key does the same. With an address kept it also shows the code's part while the address is unconfirmed (part 2) and "Remove the address" (part 3). Nothing on the card says in words that an address is confirmed: the row's value says it in Settings, and the later screen has no row. In Settings, an address typed and not sent marks the row "Not saved", and leaving the list then asks first.
5. The person types an address and taps "Send a confirmation code".
6. The API checks that it is an e-mail address of a bounded length. No: 7. Yes: 8.
7. The app says "That does not look like an e-mail address." Nothing is stored (5).
8. The API stores the address. An address different from the one stored is unconfirmed, and a code that waited for the old one stops working. Storing sends nothing, so a send that fails never undoes the address.
9. Since no code waits, the app asks for one by itself (part 2, step 11). "Saved." and, once the code is on its way, "A code is on its way to the address." are heard, not drawn: the code's part shows it. If the person was signed out before the save was answered, the app asks for no code. An answer to anything on this screen that comes after a sign-out is neither shown nor heard.

## Part 2: the code

```mermaid
flowchart TB
  accTitle: The code
  accDescr: A code of digits goes to the unconfirmed address through SES, within the day's count of codes. The person types it in the app. The right code in time confirms the address, a wrong one costs a try, and a spent, expired or missing code asks for a new one.
  subgraph person["The person"]
    s10(["Taps Send a code or Send a new code, or has just sent an address"])
    s17["Reads the code in the message Your code for Kumpa"]
    s18["Types the code and taps Confirm the address"]
  end
  subgraph app["The app"]
    s11["Asks for a code"]
    s13(["Says You’ve reached today’s limit. Try again after midnight."])
    s14(["Says The code could not be sent just now. Try again later."])
    s16["Shows A code is on its way to the address., the code's field, Confirm the address and Send a new code"]
    s20["Says That is not the code. Check the message and try again."]
    s21["Says the code is spent, expired or gone: Send a new one"]
    s23(["Says The address is confirmed."])
  end
  subgraph api["The API"]
    s12{"Can a code go?"}
    s15["Stores a fresh code's hash, good for email_code_minutes and email_code_attempts wrong tries, and sends it through SES"]
    s19{"The right code, in time?"}
    s22["Confirms the address; the code goes"]
  end
  s10 --> s11
  s11 --> s12
  s12 -->|"email_codes_per_day spent"| s13
  s12 -->|"mail unavailable, address suppressed or send failed"| s14
  s12 -->|"yes"| s15
  s15 --> s16
  s16 --> s17
  s17 --> s18
  s18 --> s19
  s19 -->|"yes"| s22
  s22 --> s23
  s19 -->|"wrong, a try left"| s20
  s20 --> s18
  s19 -->|"spent, expired or none"| s21
  s21 --> s10
```

### Steps

10. The person taps "Send a code", shown while the address is unconfirmed and no code waits, or "Send a new code", shown while one does; or step 9 asks by itself after an address was sent.
11. The app asks the API for a code.
12. The API checks whether a code may go. The codes sent today, by the Finnish day, reach `email_codes_per_day`: 13. If mail is unavailable, the address is on the suppression list (33) or SES refused the message, go to 14. Otherwise: 15. An address removed or confirmed on another phone meanwhile is no refusal the person sees: the app reads the address again and shows what the API holds, with "The address is confirmed." when it was confirmed there.
13. The app says "You’ve reached today’s limit. Try again after midnight.", after "Saved." when the address was just sent: the address is kept.
14. The app says "The code could not be sent just now. Try again later.", after "Saved." when the address was just sent. Nothing was stored or counted.
15. The API makes a code of digits, replaces any code that waited, keeps only the code's hash, good for `email_code_minutes` and `email_code_attempts` wrong tries, counts the send, and sends the message through SES, all in one step: a send that fails leaves no code and counts nothing. Neither the address nor the code reaches a log line.
16. The app shows "A code is on its way to the address.", naming no time, with the field "The code from the message", "Confirm the address", which opens once the code is whole, and "Send a new code". A new code asked for while one waited says the line again under the buttons.
17. The person reads the message "Your code for Kumpa": "Your code is (the code). It works for (`email_code_minutes`) minutes.", "Someone added this address in the Kumpa app as a way to stay in touch. If that was not you, you can ignore this message.", and "Kuutti ry". It names nobody and carries no link.
18. The person types the code and taps "Confirm the address".
19. The API checks the code. The right one in time: 22. Wrong with a try left: 20. Wrong at the last of `email_code_attempts`, past `email_code_minutes`, or no code waiting (none was sent, or the address changed since): 21.
20. The app says "That is not the code. Check the message and try again." The try is counted (18).
21. The app says "Too many wrong codes. Send a new one.", "That code has expired. Send a new one." or "There’s no active code. Request a new one."; the code is gone, and "Send a code" takes the place of the code's field (10). Any other failure of the code says "Something went wrong with the code. Try again."
22. The API confirms the address, and the code goes. The same code typed again, from a second tap or a second phone, gets the same answer.
23. The app says "The address is confirmed." The code's part goes, and in Settings the row's value becomes the address alone, unmarked. Confirming is optional: nothing in the app waits for it.

## Part 3: changing, removing, and what the address is for

```mermaid
flowchart TB
  accTitle: Changing or removing the address
  accDescr: Changing an address starts confirmation again. Removing it also clears the code. A confirmed address can receive account decisions, announcements and one optional reminder. A permanent bounce or complaint stops all mail.
  subgraph person["The person"]
    s24(["Has an address, confirmed or not"])
    s25{"Change it, remove it, or keep it?"}
    s26["Types a different address and taps Send a confirmation code"]
    s29["Taps Remove the address"]
  end
  subgraph app["The app"]
    s28(["Asks for a code for the new address: part 2"])
    s31(["Shows the field empty, with nothing to confirm; Removed. is heard"])
  end
  subgraph api["The API"]
    s27["Stores it unconfirmed; a code that waited for the old address stops working"]
    s30["Removes the address with its confirmation and its code"]
    s32["Sends account decisions to confirmed addresses, announcements while enabled and one reminder on request"]
    s33(["Stops all mail to an address after a permanent bounce or complaint"])
  end
  s24 --> s25
  s25 -->|"change"| s26
  s26 --> s27
  s27 --> s28
  s25 -->|"remove"| s29
  s29 --> s30
  s30 --> s31
  s25 -->|"keep"| s32
  s32 --> s33
```

### Steps

24. The person has an address, confirmed or not, and opens it again (step 1).
25. The person chooses: change it (26), remove it (29), or keep it (32).
26. The person types a different address and taps "Send a confirmation code". With the kept address in the field the button is not drawn, and the API would change nothing for the same address, its confirmation included.
27. The API stores the new address unconfirmed, and a code that waited for the old address stops working.
28. The app asks for a code for the new address by itself (part 2, step 11), and "Saved." is heard.
29. The person taps "Remove the address".
30. The API removes the address with its confirmation and any code that waited.
31. The app shows the field empty, with no code to confirm and nothing to remove; "Removed." is heard, not drawn, and in Settings the row says "Add your e-mail" again.
32. Before confirmation, Kumpa sends only the code. A confirmed address outside the suppression list receives moderator decisions about the account regardless of notification preferences. Announcements are on by default. Members can turn them off under Notifications in Settings or use the unsubscribe option in their mail app. The API uses the language in which the member read the terms. See [Announcements](announcements.md#part-3-everybody-is-told). The data export includes the address and when it was confirmed. Deleting the account removes the address, the code and the day’s count of sends.
33. If SES reports a permanent delivery failure or any complaint, Kumpa keeps a fingerprint of the address and skips it for all mail, including new codes. A temporary delivery failure does not add the address to the list. Changing the capitalisation or deleting the account does not remove that protection. The reminder has its own switch (part 4).

## Part 4: one optional reminder

```mermaid
flowchart TB
  accTitle: Choosing one e-mail reminder
  accDescr: The E-mail row in Settings offers a reminder, off by default. After a long absence the night sends one reminder to an eligible confirmed address. Using Unsubscribe in the mail app turns off only the reminder.
  subgraph person["The person"]
    s34(["Opens E-mail in Settings"])
    s36["Changes the E-mail reminder switch"]
    s43["Reads Your Kumpa account"]
    s44["Chooses Unsubscribe in the mail app"]
  end
  subgraph app["The app"]
    s35["Shows E-mail reminder and the number of days away"]
    s38["Keeps the previous choice and says That didn’t work. Try again."]
  end
  subgraph api["The API"]
    s37{"Choice saved?"}
    s39(["Leaves the reminder off"])
    s45(["Turns off the reminder alone"])
  end
  subgraph night["The night's jobs"]
    s40{{"Waits for the nightly check"}}
    s41{"Eligible after inactivity_mail_days away?"}
    s42["Records the one attempt and sends the reminder"]
  end
  s34 --> s35
  s35 --> s36
  s36 --> s37
  s37 -->|"failed"| s38
  s38 --> s36
  s37 -->|"off"| s39
  s37 -->|"on"| s40
  s40 --> s41
  s41 -->|"no"| s40
  s41 -->|"yes"| s42
  s42 -->|"delivered"| s43
  s43 -->|"optional"| s44
  s44 --> s45
```

### Steps

34. The person opens "E-mail" in Settings. They can choose a reminder even before adding an address. The card after the profile questions has no such switch.
35. The app reads the choice, off by default, and shows "E-mail reminder" and "If you don’t use Kumpa for (`inactivity_mail_days`) days, we’ll send one reminder to your confirmed e-mail address." If the read fails, the person can try again.
36. The person changes the switch. It waits for the save before it can change again.
37. The API saves the choice independently of announcements. A failed save leads to 38, switching off to 39 and switching on to 40.
38. The app keeps the previous choice and says "That didn’t work. Try again." The person can try again (36).
39. No reminder is due while the switch is off.
40. The next night checks who may receive a reminder.
41. The switch must still be on and the address confirmed and outside the suppression list. The account must be registered, active or shadow-banned. A break, suspension, ban or deletion rules out a reminder. At least `inactivity_mail_days` must have passed since the latest of switching on, confirming the address and using Kumpa on any device. Signing out does not shorten that wait. If eligible and no attempt has been made, go to 42. Otherwise the night skips the account (40).
42. The night checks again just before sending and records the attempt first. It sends in the language of the terms the person read. A failed send, another absence or changing the switch again never gives that account another attempt.
43. If delivered, the person reads "Your Kumpa account", "It’s been a while since you used Kumpa. You can return whenever you like. You can manage your email preferences in Settings." and "Kuutti ry".
44. The person can choose "Unsubscribe" in their mail app without signing in to Kumpa.
45. The API turns off the reminder alone. Simply opening the link changes nothing.

## Where it lives

- Screens: [account/email.tsx](../../apps/mobile/app/account/email.tsx) (after the later questions); the E-mail row of Settings in [SettingsScreen.tsx](../../apps/mobile/src/features/settings/SettingsScreen.tsx), at [settings/index.tsx](../../apps/mobile/app/settings/index.tsx)
- App: [EmailCard.tsx](../../apps/mobile/src/features/identity/EmailCard.tsx) (the card, the screen after the questions and the row's value), [email-client.ts](../../apps/mobile/src/features/identity/email-client.ts), [InactivityMailChoice.tsx](../../apps/mobile/src/features/notifications/InactivityMailChoice.tsx)
- API: `GET`, `PUT` and `DELETE /account/email`, `POST /account/email/code` and `POST /account/email/confirm` in the identity slice, [account-routes.ts](../../apps/api/src/identity/account-routes.ts), [email.ts](../../apps/api/src/identity/email.ts), [repo.ts](../../apps/api/src/identity/repo.ts); announcements in [announcements.ts](../../apps/api/src/notifications/announcements.ts) and account decisions in [sanction-mail.ts](../../apps/api/src/notifications/sanction-mail.ts); the mail itself through [mail.ts](../../apps/api/src/lib/mail.ts); `email_code_minutes`, `email_code_attempts` and `email_codes_per_day` in `matching_config` ([seed.ts](../../packages/db/src/seed.ts))
- Reminder and suppression: `GET` and `PUT /account/mail-preferences` in [routes.ts](../../apps/api/src/notifications/routes.ts), the night's check in [inactivity.ts](../../apps/api/src/notifications/inactivity.ts), `POST /mail/unsubscribe/{token}` in [unsubscribe.ts](../../apps/api/src/notifications/unsubscribe.ts), [mail-feedback.ts](../../apps/api/src/lib/mail-feedback.ts), [mail-suppression.ts](../../apps/api/src/lib/mail-suppression.ts)
- Spec: [email-confirmation.feature](../../features/identity/email-confirmation.feature), [announcements.feature](../../features/notifications/announcements.feature) (whom an announcement's e-mail reaches), [inactivity.feature](../../features/notifications/inactivity.feature)
- Maestro: [email.yaml](../../apps/mobile/e2e/flows/email.yaml)
- ADRs: [ADR-043](../adr/043-email-confirmation.md) (the confirmation, SES, where mail goes), [ADR-068](../adr/068-announcements.md) §5 and §6 (announcements), [ADR-073](../adr/073-telling-a-sanction.md) §4 (account decisions), [ADR-007](../adr/007-erasure-and-export.md) (the export and erasure), [ADR-084](../adr/084-mail-suppression-and-inactivity.md) (mail suppression and the opt-in reminder)
- Rules: the register's [E-mail](../decisions.md#e-mail) rows, and its [Other](../decisions.md#other) row on how Settings saves

## History

- 2026-10-09 (#148, PR #156): the optional e-mail, on the settings sheet and after the last later question: checked as an address and nothing more, never a login, never shown, sent nothing.
- 2026-10-14 (#287, PR #290): the e-mail gets its own screen in Settings.
- 2026-10-20 (#385, PR #387): it is called a way to stay in touch, not a way back in.
- 2026-10-22 (#385, PR #403): a code confirms the address, sent through SES after a save or on request and typed in the app, within `email_code_minutes`, `email_code_attempts` and `email_codes_per_day`.
- 2026-10-30 (#511, PR #516): the e-mail becomes a row of Settings' one list that opens in place, its value the address, or that it waits for its code, or "Add your e-mail"; its one button, "Send a confirmation code", keeps the address and sends its code.
- 2026-11-04 (#581, PR #590): the lines saying whether an address is set and confirmed go, the line while a code waits names no time, the button is not drawn while the field holds the kept address, and a save, a removal and a first code are heard rather than drawn.
- 2026-11-05 (#581, PR #598): the screen after the later questions loses its way to the deal-breakers; Done is its one way on.
- 2026-11-07 (#573, PR #643): a confirmed address is also sent an announcement to everybody while the person's Announcements switch is on.
- 2026-11-16 (#700, PR #701): the screen, the code's e-mail and an announcement's subject and lines name the app Kumpa.
- 2026-11-18 (#196): an announcement's e-mail carries the person's one-click unsubscribe in its headers, which turns their Announcements switch off.
- 2026-12-25 (#55): the confirmation screen explains which e-mails arrive after confirmation and how to turn announcements off.
- 2026-12-25 (#196) One optional reminder has its own switch and unsubscribe. A permanent bounce or complaint stops all mail to the address.
- 2026-12-27 (#882): a save answered once its person is signed out asks for no code, where it could ask in the name of whoever signed in next on the phone; and what comes of a save, a removal, a code or a confirmation is no longer read aloud to them.
- 2027-01-01 (#975): "Done" after the last of the later questions goes home with the questions gone, so Android's back button does not walk through them again.
