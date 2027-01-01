# Settings, consents and feedback

<!-- draws
apps/mobile/app/settings/index.tsx
apps/mobile/app/settings/support.tsx
apps/mobile/app/settings/licenses/
apps/mobile/src/features/settings/SettingsScreen.tsx
apps/mobile/src/features/settings/open-rows.ts
apps/mobile/src/components/LanguageChoices.tsx
apps/mobile/src/features/settings/ThemeChoices.tsx
apps/mobile/src/features/settings/SourcePanel.tsx
apps/mobile/src/features/settings/LicensesScreen.tsx
apps/mobile/src/features/settings/image-credits.ts
apps/mobile/src/features/settings/typeface-credit.ts
apps/mobile/src/features/settings/LicenseTextsScreen.tsx
apps/mobile/src/features/settings/SupportScreen.tsx
apps/mobile/src/features/settings/support-lines.ts
apps/mobile/src/features/settings/FeedbackForm.tsx
apps/mobile/src/features/identity/ConsentSwitches.tsx
apps/mobile/src/features/identity/LegalSummary.tsx
apps/mobile/src/features/identity/LegalTextLink.tsx
apps/mobile/src/features/identity/browser.ts
apps/api/src/identity/onboarding-routes.ts
apps/api/src/identity/onboarding.ts
apps/api/src/safety/feedback-routes.ts
apps/api/src/safety/feedback.ts
apps/admin/src/features/safety/FeedbackList.tsx
-->

How a person finds their way around Settings: the language and the look of the app, the legal texts they accepted, the source code and the licences, where to turn when it is hard, the sensitive-answers consent they can give and take back, and a few lines of feedback to the moderators. It is for every person with the app; the rows with a flow of their own are linked from part 1.

## Part 1: the Settings list

```mermaid
flowchart TB
  accTitle: Settings, consents and feedback, part 1: the Settings list
  accDescr: The person opens Settings from home: one list of rows in sections, each row opening what it holds under itself, one at a time. The language and the theme change the app at once and stay on the phone. The terms and the privacy summary show what was accepted, with a link to the full text. The source code, the licences and the page of support are there for everybody. The sensitive answers and the feedback go on in parts 2 and 3, and the other rows have flows of their own.
  subgraph person["The person"]
    s1(["Opens Settings with the gear on home"])
    s3{"Which row?"}
  end
  subgraph app["The app"]
    s2["Lists the rows in sections, each saying its value, or what to do while it holds nothing"]
    s4["Language: Same as the phone, and each language under its own name; the app changes at once"]
    s5["Theme: Same as the phone, Light or Dark, and High contrast; the app changes at once"]
    s6(["Keeps the choice on this phone, still chosen after a restart"])
    s7["Terms of use or Privacy: a short summary, and the link to the newest text on the website"]
    s8(["Opens the full text of that version inside the app: in a browser sheet on an iPhone, in a tab of the phone's own browser on Android"])
    s9(["Source code: the address of the running service's source, opened in the browser"])
    s10["Licences: each package with who provides it, its version and its licence, then the data, the images and the typeface the app carries"]
    s11(["Licence texts: each licence once with its packages' copyright lines, then the notices"])
    s12(["Support when it's hard: 112, then four services with their numbers, hours and sites"])
    s13(["Part 2: the sensitive answers"])
    s14(["Part 3: Give feedback"])
    s15(["Other rows have their own flows, including the reminder under E-mail"])
  end
  s1 --> s2
  s2 --> s3
  s3 -->|"Language"| s4
  s3 -->|"Theme"| s5
  s4 --> s6
  s5 --> s6
  s3 -->|"Terms of use or Privacy"| s7
  s7 --> s8
  s3 -->|"Source code"| s9
  s3 -->|"Licences"| s10
  s10 -->|"the last row, Licence texts"| s11
  s3 -->|"Support when it's hard"| s12
  s3 -->|"Sensitive answers"| s13
  s3 -->|"Give feedback"| s14
  s3 -->|"another row"| s15
```

### Steps

1. The person opens Settings with the gear at the top of home, "Settings" to a screen reader.
2. The app lists the rows in six sections, the account last: "Appearance and language" (Language, Theme, Photo descriptions, Like and Pass); "Notifications and contacts" (E-mail, Ways to reach you); "Privacy and security" (Lock, Sensitive answers); "Community" (Support when it's hard); "About Kumpa" (Version, Terms of use, Privacy, Source code, Licences); and "Account" (Logging out, Your account). Four more rows stand in the list, Notifications, Invitations, Give feedback and the one that holds "Download my data", whose places the records give otherwise (see Open). A row's second line is its value (the language, the theme, On or Off, the address, the contacts kept) or, while it holds nothing, what to do, such as "Add your e-mail"; a row with no value, the legal texts and Licences among them, has no second line, and Version shows the build's version and opens nothing. A mark stands beside a setting that does not do what it says: an address not confirmed, a consent for a wording newer than the app, notifications the phone refuses. A row opens what it holds under itself, with a chevron pointing down, and closes it again, one row at a time; Support when it's hard and Licences open screens of their own, with a chevron pointing right (for Give feedback, see Open). While the app runs the list opens with the row last left open, for the same session; a cold start, or a sign-in after a logout, finds every row closed. The rows that need an account show only while the phone is signed in, and Lock only on a phone, never in the web preview. A row whose panel holds something not saved says "Not saved", marked, and leaving the list then asks "Leave without saving?", with "Keep editing" and "Leave without saving".
3. The person chooses a row. Language: 4. Theme: 5. Terms of use or Privacy: 7. Source code: 9. Licences: 10. Support when it's hard: 12. Sensitive answers: 13. Give feedback: 14. Any other: 15.
4. Under Language, the person can keep the choice made before [signing in](sign-in.md), switch to English, Suomi, Svenska or Stadi, or choose "Same as the phone". By default the app uses the first of the phone’s languages it supports, falling back to English. Each has a circle before it, the chosen one filled and ticked. The change takes effect immediately. Stadi is Finnish with some words in Stadin slangi, under Finland's flag. Development builds also offer a test language with longer text.
5. Theme offers "Same as the phone", the default, "Light" and "Dark", with the same circles, and the "High contrast" switch, a second set of colours for either, whose words turn it too. The app changes at once.
6. The app keeps the choice on this phone only, never on the server, as it keeps the phone's other small choices, Photo descriptions and Like and Pass. The choice is still there after the app is closed and opened again, and so is the session: no bank login again. The consents and the notification choices are kept by the API instead, so every phone of the person's reads the same.
7. Terms of use or Privacy opens a short summary, as the app carries it and never machine-translated, and under it "Read the Terms of Use" or "Read the Privacy Notice", which opens the newest text on the website, the one that is agreed to. There is no switch: the agreement ends only with the account, and a new version is asked of everybody again ([Onboarding](onboarding.md#part-3-after-the-bank-arriving-the-terms-identity-verified-and-a-friends-code)).
8. The link opens the full text of that very version on the public website, kumpa.fi, by way of the API, which sends it on (ADR-010 §21): inside the app, on an iPhone in Safari's sheet and on Android in a tab of the phone's own browser, each closed with its own button; an Android phone with no browser that can draw such a tab opens the page in its browser. The site's English text is the one that binds.
9. Source code says "Kumpa is free software under the AGPL-3.0 licence, published at:" and the address of the running service's source, which the API names as the row opens; the address opens in the browser. While the API cannot say it, the words stand alone. It is there for everybody, signed in or not.
10. Licences opens a screen of its own, "Licences of the packages": the packages whose code ships in this build, in families under headings a screen reader can jump between, each a row that opens nothing, with its name and then who provides it, its version and its licence, or its version and licence alone where it names nobody. Under "Data" stands "Postal areas": where the list of places the app carries comes from, on what terms and what Kuutti changed, in Finnish or English. Under "Images" stands "Star signs": who drew the star sign symbols, where they were found and their licence with its address, as one sentence (#405). Under "Typeface" stands "Saiga": who designed it and the foundry, as one sentence, only in a build that carries Saiga (#405). The last row, "Licence texts", opens 11.
11. "Licence texts" shows each licence text once, under "Licence 1", "Licence 2" and on, with "Packages" under it naming each package and its copyright lines, then each "Notice" with the packages that ship it, all in English as written and every paragraph selectable. A package with no licence file of its own says from where upstream the lines and the text come.
12. "Support when it's hard" opens a page of its own, signed in or not: "You don't have to carry everything alone. Here you'll find people who listen. If a line is busy, try again in a moment.", the button "In immediate danger, call 112", then four services one under another, MIELI Crisis Helpline, Nollalinja, Victim Support Finland and Tukinainen, each with its logo, what it is for, its hours, the number to call and its website (in Swedish, MIELI's Swedish line first and its main line beside it), and last "These services are not part of Kumpa. Kumpa doesn't see who opens this page or who you call." The page asks nothing of the API, and no crash report names it. A link, "Support when it's hard", leads to it also where a block or a report goes through ([Report and block](report-and-block.md#part-1-blocking-and-reporting)) and in an ended conversation ([Chat](chat.md#part-4-ending-a-conversation)).
13. Sensitive answers: part 2.
14. Give feedback: part 3.
15. The other rows. Photo descriptions: [Photos](photos.md). Like and Pass: [People](queue.md#part-2-a-card-and-its-decision). Notifications: [Notifications and notices](notifications.md#part-2-the-switches). E-mail: [E-mail and its confirmation](email.md), including [one optional reminder](email.md#part-4-one-optional-reminder). Ways to reach you: [Chat](chat.md#part-3-sharing-a-contact). Lock: [The app lock](app-lock.md). Download my data: [Downloading one's data](erasure-and-export.md#part-2-downloading-ones-data). Invitations: [Inviting a friend](invitations.md#part-1-making-and-sharing-an-invitation). Logging out: [Signing in](sign-in.md#part-2-sessions-and-logging-out). Your account: [Found them](found-them.md), [Taking a break](break.md) and [Deleting the account](erasure-and-export.md#part-1-deleting-the-account).

## Part 2: the sensitive answers

```mermaid
flowchart TB
  accTitle: Settings, consents and feedback, part 2: the sensitive answers
  accDescr: The row Sensitive answers holds the consent's switch. Turned on, the API records the yes to the version this app carries, within a cap of changes a day. Turned off, it marks the consent withdrawn and deletes whom the person seeks, their parties, their religion and their deal-breakers on the two, and home sends them back to whom they seek, with the consent beside it, before matching goes on.
  subgraph person["The person"]
    s16(["Opens Sensitive answers in Settings"])
    s21{"Which way?"}
  end
  subgraph app["The app"]
    s18{"No consent given, and a newer wording than this app carries?"}
    s19(["Says the text has a newer version; the switch waits for an app update"])
    s20["Says what the consent covers, with the switch Store my sensitive answers and a link to its full text"]
    s23(["Keeps the saved switch position and says That didn’t work. Try again."])
    s26(["Shows the yes as kept, under the row and as its value"])
    s27["Says Off; back on home, onboarding asks Who are you looking for? again, the consent beside it"]
    s28(["Matching waits until both are given again"])
  end
  subgraph api["The API"]
    s17["Answers the consents given and the current version of each wording"]
    s22{"Given fewer times in a day than its cap?"}
    s24["Records the yes to this version, in the language shown"]
    s25["Marks the consent withdrawn and deletes whom the person seeks, their parties, their religion and their deal-breakers on the two"]
  end
  s16 --> s17
  s17 --> s18
  s18 -->|"yes"| s19
  s18 -->|"no"| s20
  s20 --> s21
  s21 -->|"on"| s22
  s22 -->|"no"| s23
  s22 -->|"yes"| s24
  s24 --> s26
  s21 -->|"off"| s25
  s25 --> s27
  s27 --> s28
```

### Steps

16. The person opens the row "Sensitive answers" in Settings, there while they are signed in, whose value says "On", "Off", or, marked, "Update the app to change it".
17. The API answers the consents the person has given and the current version of each wording, as the list comes to the front and as the row opens.
18. The app looks for a consent that stands, of any wording, and compares the version the API names with the one built into it. None given, and the API has moved on: 19. Otherwise: 20, where a consent to an earlier wording is on too, since its answers are stored, and can be withdrawn without accepting the newer one, which onboarding asks for.
19. The row says "This text has a newer version than the one built into this app. Update the app to continue.", with "Update the app" under it, and the switch is drawn but cannot be turned: a yes is given only to a text this app has shown.
20. The row says "This covers who you’re looking for, which parties you’d consider voting for and your religion. Turning it off deletes these answers and your deal-breakers on parties and religion, and pauses matching. You keep your profile. To start matching again, you’ll need to tell us who you’re looking for.", then the switch "Store my sensitive answers", whose words turn it too, and "Read the full text on the website (version …)". The wording the person agreed to at the seek step lists the three answers with what the profile shows of each, and says that whom they seek is used to match them and for the statistics in the app, and that other people can filter by the parties and by religion, hidden or not, and so can the person ([Onboarding](onboarding.md#part-2-before-the-bank-whom-you-look-for-the-photos-and-the-questions), step 23). If the consents cannot be read, the row says why, the connection, the server or an app older than the server, with the way out that fits.
21. The person turns the switch. On: 22. Off: 25.
22. The API counts how many times this consent was given in the day just past, counted back from now: each yes is a row kept as proof, so the changes are capped, at a number kept in code. Under the cap: 24. At it: 23.
23. The app says "That didn’t work. Try again." under the switch, and the switch shows what the API holds. The same words follow whenever a change does not go through, either way.
24. The API records the yes for the version this app carries, in the language of the legal text, English for a Swedish interface and Finnish for Stadi. Turned on again after a withdrawal, it leaves whom the person seeks still to be answered: home asks it, as in step 27.
25. The API marks the sensitive-answers consent withdrawn and, in the same step, deletes whom the person seeks, the parties and the religion on their profile, and their deal-breakers on the parties and on religion. The age window, the other deal-breakers and the rest of the profile stay. The withdrawn row stays as the proof of what was agreed and when, until the account goes. Then 27.
26. The switch shows the yes as the API keeps it, and the row's value says On.
27. The switch and the row say Off. When the person goes back to home, home reads where onboarding stands again and sends them to "Who are you looking for?", with the switch "I agree to Kuutti ry processing these sensitive answers" beside it; Continue waits for both ([Onboarding](onboarding.md#part-4-after-the-bank-photos-that-did-not-go-up-and-anything-still-open)). The age window is not asked again. The profile's What you seek asks for both as well while the consent is gone ([the profile](profile.md#part-5-what-you-seek)). Whom one seeks may be answered again at once: no wait applies to it.
28. Until whom they seek is given again with the consent, the person is in nobody's People and has none of their own, since home sends them to onboarding first; the profile stays as it was.

## Part 3: feedback

```mermaid
flowchart TB
  accTitle: Settings, consents and feedback, part 3: feedback
  accDescr: The person opens Give feedback, chooses a kind, writes a few lines and sends them. Within feedback_per_day the API stores them for the moderators with the app's version, the platform and the language, and the app thanks the person. The feedback waits in the moderation panel until a moderator marks it handled.
  subgraph person["The person"]
    s29(["Opens Give feedback in Settings"])
    s31["Chooses a kind, writes a few lines, chooses Send"]
  end
  subgraph app["The app"]
    s30["Says the moderators see whose it is and the sender gets no e-mail; asks What is it about? and Your feedback"]
    s32["Sends the kind and the words, with the app's version, the platform and the language"]
    s34(["Keeps the draft and says You’ve reached today’s limit. Try again after midnight."])
    s36(["Says Thank you, with Send more"])
  end
  subgraph api["The API"]
    s33{"Fewer than feedback_per_day sent this Finnish day?"}
    s35["Stores the feedback; its log line names the kind and the build, never the words"]
  end
  subgraph moderator["A moderator"]
    s37{{"Waits in the panel's feedback list until a moderator marks it handled"}}
  end
  s29 --> s30
  s30 --> s31
  s31 --> s32
  s32 --> s33
  s33 -->|"no"| s34
  s33 -->|"yes"| s35
  s35 --> s36
  s35 --> s37
```

### Steps

29. The person opens "Give feedback" in Settings, there while they are signed in (where it sits: see Open).
30. The app says "Only moderators can see which account sent this feedback. You get no e-mail about it." and asks "What is it about?": "A bug", "An idea", "A complaint" or "Praise", each with a circle before it, the chosen one filled and ticked, never told by colour alone. Below it, the field "Your feedback". "Send" stays disabled until a kind is chosen and something is written. Words typed and not sent mark the row "Not saved", and leaving Settings then asks first.
31. The person chooses a kind, writes a few lines, up to a length the contract sets, and chooses "Send", which says "Sending…".
32. The app sends the kind and the words, trimmed, with the app's version, the platform (iOS, Android, or web for the preview) and the language it shows, which it reads by itself. If sending fails for any reason but the day's cap, it says "That didn’t work. Try again." and keeps the kind and the words.
33. The API counts the person's feedback of the Finnish day, in the same statement that would store the new one. Fewer than `feedback_per_day`: 35. Otherwise: 34.
34. The app says "You’ve reached today’s limit. Try again after midnight." and keeps the kind and the words.
35. The API stores the feedback with the person's account. Its log line names the kind, the build and the account, never the words.
36. The app says "Thank you", heard too, with "Send more", which opens the empty form again. No answer comes back in the app.
37. The feedback waits in the moderation panel's feedback list, a bug first and praise last, the oldest first within a kind, with its words, the build, the platform, the language and the sender's account, until a moderator marks it handled ([Moderation](moderation.md)). The person's data export lists their feedback and whether a moderator has handled it, and it goes with the account.

## Open

- **Where Give feedback sits.** [ADR-023](../adr/023-feedback-from-the-app.md) §5 makes it a row under Account in Settings with a screen of its own, and so does the register's row "Feedback from the app is a form under Account in Settings" ([Other](../decisions.md#other)); the code makes it a row of the section "Community" that opens in place ([SettingsScreen.tsx](../../apps/mobile/src/features/settings/SettingsScreen.tsx), [FeedbackForm.tsx](../../apps/mobile/src/features/settings/FeedbackForm.tsx), since #511, PR #516). The register has no note on it under Found on the way. Steps 2, 29 and 30 say neither.
- **Where Download my data sits.** The code gives it a row of its own, "A copy of your data", in the section "Privacy and security" ([SettingsScreen.tsx](../../apps/mobile/src/features/settings/SettingsScreen.tsx), since PR #516); [ADR-022](../adr/022-taking-a-break.md) §6, as amended on 2026-10-14, still puts it behind the "Your account" row, in a Settings of four sections, and [ADR-007](../adr/007-erasure-and-export.md) §5 on home's account card. The six sections step 2 names are those of the code and of the register's row "Settings is one list in six sections" ([Other](../decisions.md#other)), the maintainer's of 04/11/2026. The register has no note on it under Found on the way. Step 2 places Download my data neither way, nor does [Deleting the account and downloading one's data](erasure-and-export.md), which names it under its own Open.
- **The cap on a consent's changes.** The code counts each kind of consent apart, the sensitive answers too, over a rolling day ([repo.ts](../../apps/api/src/identity/repo.ts), `recordConsent`); [ADR-010](../adr/010-onboarding-and-consents.md) §4 named a cap of changes a day for the research opt-in alone, a kind gone since 2026-11-16 (#208, ADR-071). The register holds the note under [Found on the way](../decisions.md#found-on-the-way), its Limits row on how often a person may change a consent. Step 22 draws the code's cap, which the record does not deny.
- **Where Notifications and Invitations sit.** Their own records place them under Account and the code elsewhere, as the Open of [Notifications and notices](notifications.md) and of [Inviting a friend](invitations.md) say; step 2 places neither.

## Where it lives

- Screens: [settings/index.tsx](../../apps/mobile/app/settings/index.tsx) (the list), [settings/support.tsx](../../apps/mobile/app/settings/support.tsx), [settings/licenses/](../../apps/mobile/app/settings/licenses); the settings slice's [SettingsScreen.tsx](../../apps/mobile/src/features/settings/SettingsScreen.tsx) (the rows, their values and marks), [open-rows.ts](../../apps/mobile/src/features/settings/open-rows.ts) (one row open, remembered while the app runs), [LanguageChoices.tsx](../../apps/mobile/src/components/LanguageChoices.tsx), [ThemeChoices.tsx](../../apps/mobile/src/features/settings/ThemeChoices.tsx), [SourcePanel.tsx](../../apps/mobile/src/features/settings/SourcePanel.tsx) with [SourceOffer.tsx](../../apps/mobile/src/features/settings/SourceOffer.tsx), [LicensesScreen.tsx](../../apps/mobile/src/features/settings/LicensesScreen.tsx) with [image-credits.ts](../../apps/mobile/src/features/settings/image-credits.ts) and [typeface-credit.ts](../../apps/mobile/src/features/settings/typeface-credit.ts), [LicenseTextsScreen.tsx](../../apps/mobile/src/features/settings/LicenseTextsScreen.tsx), [SupportScreen.tsx](../../apps/mobile/src/features/settings/SupportScreen.tsx) with [support-lines.ts](../../apps/mobile/src/features/settings/support-lines.ts), [FeedbackForm.tsx](../../apps/mobile/src/features/settings/FeedbackForm.tsx); the identity slice's [ConsentSwitches.tsx](../../apps/mobile/src/features/identity/ConsentSwitches.tsx), [LegalSummary.tsx](../../apps/mobile/src/features/identity/LegalSummary.tsx) (the summary shown before the bank too) and [LegalTextLink.tsx](../../apps/mobile/src/features/identity/LegalTextLink.tsx); the way to the support page from elsewhere, [SupportLink.tsx](../../apps/mobile/src/components/SupportLink.tsx); what the phone keeps, [preferences.ts](../../apps/mobile/src/lib/preferences.ts), and the languages offered, [locale.tsx](../../apps/mobile/src/lib/locale.tsx)
- Admin: the feedback list, [FeedbackList.tsx](../../apps/admin/src/features/safety/FeedbackList.tsx)
- API: `GET /consents`, `POST /consents` and `DELETE /consents/{kind}` in the identity slice ([onboarding-routes.ts](../../apps/api/src/identity/onboarding-routes.ts), [onboarding.ts](../../apps/api/src/identity/onboarding.ts)); `POST /feedback`, and the panel's `GET /admin/feedback` and `POST /admin/feedback/{id}/handled`, in the safety slice ([feedback-routes.ts](../../apps/api/src/safety/feedback-routes.ts), [feedback.ts](../../apps/api/src/safety/feedback.ts)); the source's address from `GET /health` ([health/index.ts](../../apps/api/src/health/index.ts))
- Config: `feedback_per_day` in `matching_config` (defaults in [seed.ts](../../packages/db/src/seed.ts))
- Spec: [onboarding.feature](../../features/identity/onboarding.feature) (the sensitive-answers consent withdrawn), [feedback.feature](../../features/safety/feedback.feature)
- Maestro: [sensitive-answers-withdrawal.yaml](../../apps/mobile/e2e/flows/sensitive-answers-withdrawal.yaml), [language.yaml](../../apps/mobile/e2e/flows/language.yaml), [settings-survive-relaunch.yaml](../../apps/mobile/e2e/flows/settings-survive-relaunch.yaml) (the theme, the language and the rows closed after a restart), [give-feedback.yaml](../../apps/mobile/e2e/flows/give-feedback.yaml); the shared steps [open-settings-row.yaml](../../apps/mobile/e2e/common/open-settings-row.yaml) and [close-settings-row.yaml](../../apps/mobile/e2e/common/close-settings-row.yaml). No flow opens the legal texts, the source code, the licences or the support page from Settings
- ADRs: [ADR-010](../adr/010-onboarding-and-consents.md) §4 (a consent bound to its version), [ADR-019](../adr/019-profile-fields-and-roles.md) §4 (the sensitive-answers consent), [ADR-013](../adr/013-waitlist-counter.md) §20 (the consent names the shares on home), [ADR-023](../adr/023-feedback-from-the-app.md), [ADR-084](../adr/084-mail-suppression-and-inactivity.md) (mail suppression and the opt-in reminder)
- Rules: the register's [Other](../decisions.md#other) rows (Settings, the languages, the legal texts, feedback), its [Profile](../decisions.md#profile) rows (the sensitive answers), its [Safety](../decisions.md#safety) row on the page of support, and its [Limits](../decisions.md#limits) rows

## History

- 2026-09-26 (#46, PR #65): the research opt-in becomes a consent of its own, given to the version of the text the app shows, with a switch to withdraw it that waits for an app update when the wording has moved on.
- 2026-10-08 (#143, PR #152): Settings arrives: the theme and high contrast (the phone's by default) and the language (the phone's by default), kept across a restart; log out here or everywhere; the source code.
- 2026-10-08 (#146, PR #154): the sensitive-answers consent, given on the seek screen, gets its own switch; withdrawing it takes whom one seeks, the parties and the religion with it, and onboarding asks whom one seeks again.
- 2026-10-10 (#146, PR #169): home reads where onboarding stands each time it comes back to the front, so a consent withdrawn in Settings asks whom one seeks at once rather than at the next launch.
- 2026-10-10 (#204, PR #207): the sensitive-answers consent is held once: given on the seek step, withdrawn only in Settings, whose line says what withdrawing does.
- 2026-10-10 (#204, PR #214): after the sensitive-answers consent is withdrawn, only whom one seeks is asked again; the age window stays.
- 2026-10-14 (#287, PR #290): Settings in sections, each row a screen of its own that says what is chosen: the two consents with On, Off or an update needed, the terms and the privacy summary with their version, and the version, the source code and the licences in every build.
- 2026-10-15 (#171, PR #295): Give feedback: a kind, a few lines, Send and the thanks, within `feedback_per_day`; the moderators read it in their panel.
- 2026-10-17 (#208, PR #343): under every legal text, the version becomes a link to the full text of that version on kuutti.app.
- 2026-10-20 (#376, PR #377): the sections in the order Appearance and language, Account, Legal, About Kuutti, a row's second line only where it is its value, and the licences in families.
- 2026-10-22 (#416, PR #419): each package in Licences opens its copyright lines and licence text.
- 2026-10-22 (#418, PR #422): the research question moves before the bank login and leaves onboarding, Settings keeping its switch; the Lock row joins Account.
- 2026-10-30 (#511, PR #516): Settings becomes one list in sections, the account last, whose rows open what they hold under themselves, one at a time, a row's value saying what is chosen and a mark beside a setting that does not do what it says; the theme and the language say Same as the phone; leaving with something not saved asks first.
- 2026-10-30 (#510, PR #531): Support when it's hard, a page of where to turn, in Settings for everybody, signed in or not, with links to it where a block or a report goes through and in an ended conversation.
- 2026-10-30 (#521, PR #534): Stadi, a made-up language over Finnish, joins the languages outside production.
- 2026-10-31 (#512, PR #540): Licences lists each package with who provides it, its version and its licence, opening nothing, and the licence texts and notices stand behind one last row.
- 2026-10-31 (#500, PR #555): whom one seeks, asked again after the sensitive-answers consent is withdrawn, no longer waits for `change_cadence_days`.
- 2026-11-01 (#514, PR #556): Licences also names the data the app carries, the postal areas, with where they come from and on what terms.
- 2026-11-03 (#507, PR #585): the sensitive-answers consent's new wording says that whom one seeks is also counted, with everyone else's answers, for the shares on the home screen, and it is asked of everybody again.
- 2026-11-04 (#545, PR #595): the Research row leaves Settings: nothing is asked about research until there is a researcher, and a yes given before can no longer be withdrawn in the app.
- 2026-11-10 (#610): the legal texts' summary is the identity slice's `LegalSummary.tsx`, the same card the person reads before the bank; nothing a person sees changed.
- 2026-11-16 (#208): Terms of use and Privacy show the summaries in force for Kumpa, version 2026-11-1, and the site's English text is the one that binds.
- 2026-11-16 (#700, PR #701): About Kumpa, the source line and the support page name the app Kumpa, and the consent to store whom one seeks is given to Kuutti ry.
- 2026-11-16 (#208): research leaves the app, consent and all: a yes given before is deleted with its kind, and feedback writes no research event.
- 2026-11-17 (#208): the link under the legal summaries says "on the website" and goes through the API, which sends the browser to the text at kumpa.fi.
- 2026-11-18 (#405): Licences also credits the images whose licence asks for it, the star signs, with their author, where they were found and their licence.
- 2026-11-23 (#405): Licences also credits the typeface, Saiga, with its designer, Teo Tuominen, and Spoke Type, in a build that carries it.
- 2026-12-08 (#796): on an iPhone the full legal texts open in a browser sheet inside Kumpa; Android opens the phone's browser as before. The source code's address and the support page's lines still open outside the app.
- 2026-12-23 (#560): on Android the full legal texts open in a tab of the phone's own browser over Kumpa, as the bank's pages do.
- 2026-12-25 (#55): Language offers English, Suomi and Svenska, and the consent switch explains which answers turning it off deletes.
- 2026-12-25 (#196) The E-mail row also offers a reminder switch.
- 2026-12-26 (#861): the wrench beside the gear and the "Tech config" screen behind it are gone from every build.
- 2026-12-27 (#802): the languages, the themes and what feedback is about have a circle before each, as the profile's options have.
- 2026-12-29 (#911): Terms of use and Privacy link to the newest text on the website, with no version in the app; and "Sensitive answers" has the button "Update the app" where its text says to.
- 2026-12-29 (#922): whom one seeks and its consent, once taken back, can be given again on the profile's "What you seek" as well as in onboarding.
- 2026-12-30 (#929): the line over the feedback form says that the sender gets no e-mail about it, where it said that no e-mail is sent: the moderators are mailed how much waits, and never what it says.
- 2026-12-31 (#960): turning the sensitive answers off takes the deal-breaker on religion too, and the row says so; a consent to an earlier wording shows as on and can be withdrawn, in an app older than the newest wording too.
- 2026-12-31 (#960): Language offers Stadi in the released app too.
- 2027-01-01 (#958): turning off the sensitive answers also deletes the deal-breaker on the parties, as it does the one on religion, and the row says so; the consent's new wording says that others can filter by the parties too, so everybody is asked again.
