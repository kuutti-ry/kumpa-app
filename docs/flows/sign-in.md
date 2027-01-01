# Signing in

<!-- draws
apps/mobile/app/index.tsx
apps/mobile/app/auth.tsx
apps/mobile/app/+native-intent.ts
apps/mobile/src/features/home/HomeRoute.tsx
apps/mobile/src/features/home/HomeScreen.tsx
apps/mobile/src/features/identity/SignInScreen.tsx
apps/mobile/src/features/identity/browser.ts
apps/mobile/src/features/identity/Intro.tsx
apps/mobile/src/components/LanguageChoices.tsx
apps/mobile/src/features/identity/review/ReviewLock.tsx
apps/mobile/src/features/identity/review/ReviewersWayIn.tsx
apps/mobile/src/features/identity/review/ReviewNotice.tsx
apps/mobile/src/lib/review.ts
apps/mobile/src/features/identity/TermsOfUse.tsx
apps/mobile/src/features/identity/SensitiveConsent.tsx
apps/mobile/src/features/identity/held-answers.ts
apps/mobile/src/features/identity/onboarding/save-held.ts
apps/mobile/src/features/identity/after/mark.ts
apps/mobile/src/features/identity/agreements.ts
apps/mobile/src/features/identity/verifier.ts
apps/mobile/src/features/identity/return-link.ts
apps/mobile/src/features/identity/session.tsx
apps/mobile/src/features/identity/SignedOutToStart.tsx
apps/mobile/src/features/identity/onboarding/useOnboardingGate.ts
apps/mobile/src/features/settings/SettingsScreen.tsx
apps/mobile/src/features/settings/DeviceActions.tsx
apps/api/src/identity/routes.ts
apps/api/src/identity/review.ts
apps/api/src/identity/login.ts
apps/api/src/identity/links.ts
apps/api/src/identity/registration.ts
apps/api/src/identity/codes.ts
apps/api/src/identity/sessions.ts
apps/api/src/identity/onboarding-routes.ts
-->

How a person gets into Kumpa and out again: the first screen, the questions and the terms before the bank, the bank login itself, who the bank login lets in and who not, how a session on a phone ends, and the way in for a store's reviewer, who has no Finnish bank. Everyone who uses the app goes through it, at their first sign-in and on every new phone.

## Part 1: signing in

```mermaid
flowchart TB
  accTitle: Signing in, part 1
  accDescr: The person can choose a language before signing in. The first screen says what Kumpa is and why it asks for a bank ID. Get started leads to the questions and the photos that everybody answers before the bank, held on the phone, then the terms; I already have an account leads to the terms unless this phone recorded them, then the bank, whose pages open inside the app: in a browser sheet on an iPhone, in a tab of the phone's own browser on Android. The API refuses too many sign-ins, a bank answer that is not a fresh login of this attempt, anyone under 18, a banned or suspended person and anyone inside the wait after deleting their account. Otherwise it resumes or creates the account and the app exchanges a one-time code for a session, records the terms, saves the answers held for this attempt where the account has none, carries the photos on for onboarding to upload, and goes home, which sends an unfinished account to onboarding, a new one for its extra questions too. Every refusal is said in the app, a ban's or a suspension's with its reason and how to contest it, over a button that says Sign in with your bank after a refusal that rests on the person, which also removes the answers held, and Try again after any other.
  subgraph person["The person"]
    s1(["Opens the app, signed out"])
    s3["Chooses Get started, or I already have an account"]
    s7["Reads Accept terms of use and chooses Agree and continue"]
    s9["Chooses Sign in with your bank"]
    s20["Chooses the button under the refusal"]
  end
  subgraph app["The app"]
    s2["First screen: choose a language, Get started or I already have an account"]
    s4["The questions everybody answers and the photos, held on this phone for thirty days: see Onboarding, parts 1 and 2"]
    s5{"Somebody with an account, on a phone that recorded the terms and the privacy notice before?"}
    s6["Accept terms of use: the terms in one line, both texts as links, and for a newcomer the consent for sensitive answers"]
    s8["Identification: why the bank, not a payment, what Kumpa keeps"]
    s15{"Did this phone start this sign-in, and is it signed out?"}
    s17["Keeps the session, records the terms, saves the answers held for this attempt, keeps the photos for onboarding to upload"]
    s18(["Home, signed in: part 2; onboarding first while a step is open: see Onboarding"])
    s19["Says Couldn’t sign in, with the reason where it has one, over Sign in with your bank after a lasting refusal, else Try again"]
  end
  subgraph api["The API"]
    s10{"Too many sign-ins started from this network just now?"}
    s12{"Did the bank answer this attempt with a fresh login?"}
    s13{"Under 18, banned, suspended, or inside the wait after deleting their account?"}
    s14["Resumes the account, ending a break, or creates a new one; sends the browser back with a one-time code"]
    s16{"Is the code unused, still fresh, and sent with this phone's own secret?"}
  end
  subgraph bank["The bank, through Telia"]
    s11["The person logs in at their bank, afresh every time, or cancels: inside the app, in a browser sheet on an iPhone and a tab of the phone's own browser on Android"]
  end
  s1 --> s2
  s2 --> s3
  s3 -->|"Get started"| s4
  s3 -->|"I already have an account"| s5
  s4 --> s6
  s5 -->|"yes"| s8
  s5 -->|"no"| s6
  s6 --> s7
  s7 --> s8
  s8 --> s9
  s9 --> s10
  s10 -->|"yes"| s19
  s10 -->|"no"| s11
  s11 --> s12
  s11 -->|"closes the sheet or the tab"| s8
  s12 -->|"no"| s19
  s12 -->|"yes"| s13
  s13 -->|"yes"| s19
  s13 -->|"no"| s14
  s14 --> s15
  s15 -->|"no"| s19
  s15 -->|"yes"| s16
  s16 -->|"no"| s19
  s16 -->|"yes"| s17
  s17 --> s18
  s19 --> s20
  s20 --> s5
```

### Steps

1. The person opens the app with no session on this phone. While the app reads whether it holds one, the screen shows Kumpa's mark and name.
2. The first screen offers English, Suomi and Svenska. The choice takes effect immediately, stays on this phone and follows the person through the questions, consent and bank login. Settings can restore the phone default, and offers Stadi too, which is Finnish with some words in slang; with Stadi on, Suomi is the one ticked here. In Swedish, the legal summaries appear in English. The first screen says what Kumpa is and why it asks for a bank ID: "A more confident start to dating", "Everyone on Kumpa has verified their identity.", "Verify your identity with a Finnish bank ID.", "Free dating for adults in Finland. Run by a registered association." and "Your answers stay on this phone until you create an account." There is no legal text on it. On a build that names a test environment, a lock in the top right corner, named "For app reviewers", is the way in for a store's reviewer: part 3. Its buttons are "Get started" and "I already have an account"; while answers given within the last thirty days wait on the phone (see [Onboarding](onboarding.md), parts 1 and 2), "Continue where you left off" and "Start over" stand in the first one's place, and Start over removes them, the photos with them.
3. "Get started", or "Continue where you left off": 4. "I already have an account": 5.
4. What everybody has to answer, part by part: about oneself, the name for the card, the gender, with more detail for whoever is non-binary and wants to give it, the height, the home postal code with what the card shows of it, the education level with the schools, the languages, the kids, had and wanted, and smoking with other nicotine; then whom one seeks with the sensitive-answers consent, and what one is here for; and last two photos and three questions answered in one's own words. What nobody has to answer, the ages among it, is asked after the bank. Each screen's answers are held on this phone for thirty days after the last answer and sent nowhere, the photos as files of the app's own: see [Onboarding](onboarding.md), parts 1 and 2. Continue where you left off opens the walk where it stood, or the terms once everything the app needs is held. Then 6, every time: a newcomer always accepts the terms for the attempt that will save their answers.
5. Is this somebody with an account, on a phone that has recorded the terms and the privacy notice before, whichever their versions, at an earlier sign-in or on onboarding's welcome step, or who accepted them on this screen a moment ago? Yes: 8. No: 6. A new phone shows the terms again; a new version of them is asked after the bank, on onboarding's welcome step. After a refusal (step 20), somebody whose answers wait for this attempt is a newcomer: 6.
6. "Accept terms of use": for a newcomer, "To save your answers, accept the terms and verify your identity with your bank. This creates your account."; then the terms in one line, "Be respectful. Use photos of yourself. Don't copy or collect other members' photos or profiles.", "We may remove accounts that break these rules.", and "Read the Terms of Use" and "Read the Privacy Notice", each a link to the newest text on the website, which opens over the screen, in a browser sheet on an iPhone and in a tab of the phone's own browser on Android, each closed with its own button; and right over the button, in sight whenever it is, "By tapping Agree and continue, you accept our Terms of Use and our Privacy Notice." "Back" goes to the walk's last screen, or for somebody with an account to the first screen. For a newcomer the "Sensitive answers" card stands under the two links: that these answers are special categories of personal data, which Kuutti ry may process with the consent; the three answers, each in bold with an open or a crossed eye and what the profile shows of it ("Never shown on your profile" for whom one seeks, "You choose if they’re shown" for the parties and "You choose if it’s shown" for the religion); what they are used for, that others can filter by a party or a religion that is hidden, and may infer it; and that the consent can be withdrawn in the app, and what goes then. Then, in Finnish and Swedish, the line that the English text counts; "Read the full text on the website" with its version, which is what is consented to; and the switch "I agree to Kuutti ry processing these sensitive answers". "Agree and continue" opens only once the switch is on, and keeps the consent on the phone with the answers; turning the switch off takes it back at once. The bank cannot be reached before it.
7. The person chooses "Agree and continue". There is no account yet, so the app holds the acceptance in memory and sends nothing. It belongs to the next bank attempt only: leaving the app before the bank opens, a refusal, a second attempt, or the attempt's time running out drops it, and whoever signs in next accepts again. The answers and the photos held stay on the phone, within their thirty days.
8. "Identification": "Use your Finnish bank ID to confirm your identity and age.", "This is an identity check, not a payment.", "Kumpa doesn’t store the name or personal identity code your bank provides. Others see the name you choose.", and the button "Sign in with your bank". The lock of step 2 stands in the top right corner here too. "Back" goes to the terms, or for somebody with an account to the first screen; Android's back button steps back the same way, and leaves the app from the first screen, also when that is where the bank's answer led.
9. The person chooses "Sign in with your bank". The app opens the API in a browser that is not its own, with the fingerprint of a secret it keeps for this attempt and the app's language for the bank's chooser. On an iPhone that browser is Safari's sheet, which rises inside Kumpa and shows the address of the page, so the person can see whose page asks for their bank ID; Kumpa reads nothing of what is typed there. On Android it is a tab of the phone's own browser, which opens over Kumpa with the page's address in sight the same way; a phone with no browser that can draw such a tab opens the page in its browser, outside the app. Until the sheet has closed, or the tab or the browser has the page, another press starts nothing. A newcomer's held answers are tied to this attempt: only its exchange saves them.
10. The API counts the sign-ins started from this network just now. Too many: 19, "Too many sign-in attempts. Wait a minute and try again." The same refusal comes, rarely, when so many sign-ins are under way across Kumpa that none can make room; before that, the oldest attempts the bank has not answered end to make it. Otherwise the API remembers the attempt and sends the browser on to Telia's bank chooser: 11.
11. The person chooses their bank and logs in there. Kumpa asks for the bank every time, so a bank login left open in the browser, perhaps by somebody else, is never reused. Or the person cancels at the bank. Or they close the sheet with its own button, or on Android the tab with its cross or the phone's back button: 8, the screen as they left it, with nothing said. A press there is a new attempt: somebody whose acceptance went with the first one accepts the terms again (step 7), and a phone that had recorded them goes to the bank.
12. The bank's answer comes back to the API, which answers each attempt once. Cancelled: 19, "Nothing was saved." An attempt the API does not know, has answered already or has seen expire, a failure of the bank's service, or a bank login older than this attempt: 19, with the card's title alone. Otherwise: 13. From the personal identity code the API takes the year and month of birth and a code that cannot be turned back into the person, and keeps nothing else of it.
13. Under 18: 19, "Kumpa is for adults. You are welcome once you are 18." Nothing is stored. Otherwise the API looks the person up by that code. Banned: 19, "This person may not use Kumpa." Suspended: 19, "This account is suspended. You can sign in again from:" and the day, or "This account is suspended for now." when there is no end day. A ban's and a suspension's refusal also carries the reason of the newest one open, a value of the closed list. Deleted their own account and still inside the wait before a new one: 19, "You deleted your account recently. The earliest day for a new one:" and the day. Each of these refusals is counted on the person. Otherwise: 14.
14. A person with an account resumes it, and an account on a break comes off the break. A person the bank has never brought here, or whose last account was deleted longer ago than the wait, gets a new account with nothing restored, and the whole range of ages to meet, from the lowest to the highest Kumpa allows, until they set their own. The browser goes back to the app with a one-time code. Where the phone has checked that links at the API's address are Kumpa's, the code comes in such a link, which the phone hands to Kumpa alone; otherwise, and on a build from before these links, it comes in the app's own kind of link, which another app could ask for too. A browser that opens the first kind by itself is sent on to the second. On an iPhone Kumpa closes the sheet as the link arrives.
15. The app takes the code only if this phone started a sign-in a short while ago and is not signed in. A link this phone did not ask for, of either kind, such as a code somebody else sent as a link, is refused and the session is left as it was: 19, "This sign-in link was not requested from this phone." A link that says a sign-in was refused is held to the same: with no sign-in started on this phone in the last ten minutes, or with its code back already, it says those words and nothing of what it carries, and it removes nothing. Somebody who was longer than that at the bank did ask: they read the title alone. Otherwise: 16, while the screen says "Signing you in…" under the mark and the name, with no arrow, no lock and no way back from the test environment beside it, and Android's back key and an iPhone's swipe back do nothing until somebody is signed in or the code is refused; after a refusal the arrow and Android's key are the ways back. Another link opened meanwhile can still show the first screen or the bank's, a refusal on it: neither has the lock or the way back until then.
16. On an iPhone the app first asks Apple to certify that it is the real app on a real phone, waiting ten seconds at most, and sends Apple's answer with the code. An iPhone whose build is from before #184's native batch, one Apple gives no answer, and every other phone send the code alone. The API takes the code once, while it is fresh, and only with the secret this phone kept for the attempt, so a code another app read off the link is worth nothing. Used, expired, unknown or not this phone's: 19, with the card's title alone; the same when a minute passes with no answer, as long as a code lives, and an answer that comes later is not used. Apple's answer missing where the API asks for it, which it does nowhere yet, or not holding: 19, "Apple could not confirm the app on this iPhone." Too many requests from this network: 19, as in step 10. Otherwise the API opens a session for this phone, a short-lived access and a renewal that only this phone holds: 17.
17. The app keeps the session in the phone's secure store, which is never backed up or moved to another phone. If the person accepted step 7 for this attempt, the app records the terms, then the privacy notice, before anything else; once both are recorded, the phone remembers that, so its next sign-in for somebody with an account skips the terms (step 5). Then, once the account holds the terms and the privacy notice in force, the answers held for this attempt are saved through the account's own routes, each only where the account has none: the gender; the sensitive-answers consent, and then whom one seeks, which is not sent without it; the home with what the card shows of it; and the name, the words for a non-binary gender, the profile's other answers with what the person kept off their card, and the answered questions, in one save, which goes once more without the words when the API refuses a text. A save that does not get through is kept in the app's memory and tried again by itself, and the person is asked nothing twice (see [Onboarding](onboarding.md), step 65). Answers begun in an older app are saved the same way, with what that app asked here and this one asks after the bank: the ages, in place of an untouched whole range, a religion and the parties, held to the same consent, and a few words. When the exchange made a new account, the phone also notes that it has the extra questions to go through, so an app closed before they are over comes back to them. "Signing you in…" waits fifteen seconds at most for all of this; what is still on its way then lands behind the next screen. The answers are removed from the phone's store as they are taken, before the first of these requests. If the person is signed out while one of them is still without an answer, nothing more of theirs is sent, whoever signs in next. The photos are not sent here: the app carries them, in memory, to onboarding, which uploads them through the API (Onboarding, step 60), as it does a recording an older app held; they, and answers still waiting for the terms, are given to the session that brought them and to no other, and a photo not yet up when that session ends stays on the phone. The app keeps the photos' files from before it sends the code until they are up, so somebody who swipes back while "Signing you in…" stands, and so opens onboarding before the app is through with these requests, loses none: onboarding sends them once it has them, and reads again what is still missing. A record of the terms that fails is asked again on onboarding's welcome step. "Signing you in…" stands until the next screen takes over, and a person who has left that screen meanwhile stays where they are.
18. The app goes back to the home the bank was opened from, with none of the sign-in's screens left behind it, so Android's back button leaves the app from there. Home asks the API where onboarding stands, saying "Loading…" meanwhile. Finished: home, signed in: part 2; after the sign-in that ended a break, it says once: "Welcome back. Your profile is visible again." Not finished, as a new account never is: onboarding opens, for a new account with "Identity verified" and later the extra questions, for anybody else at the first open step: see [Onboarding](onboarding.md), part 3. It opens on the welcome step, which asks the terms again, when the terms or the privacy notice are missing: a new version came out on the website since the person agreed, a second person signing in on a shared phone, a record that failed, or an acceptance lost when Android ended the app while the bank was open.
19. The sign-in screen says "Couldn’t sign in". A refusal with a fact of its own says it under the title, in the words given at each step; a link gone stale or a failure on the way has the title alone. Under a ban's or a suspension's sentence it says why and how to contest it, as every sanction does: "Why:" and the reason, the section of the terms it rests on, "A moderator decided this." and "If you think we got this wrong, write to hello@kumpa.fi and give your case number. Someone other than the person who decided will look at it again.", and "Case number:" with the number, such as K-7F3A-91C2. A reason that is not one of the list adds nothing, nor does a number in another shape. The acceptance held for this attempt is dropped. The button under it says "Sign in with your bank" after a refusal that rests on the person (under 18, banned, suspended, or inside the wait after a deletion), since another try only repeats it, and "Try again" after any other. A refusal that rests on the person also removes the answers and the photos held on the phone; a cancellation, or any other refusal, keeps them for the next try, within their thirty days. A link this phone did not ask for (step 15) removes and drops nothing, and where answers are held its button and "Back" lead to the first screen: 2, since nobody knows whose the answers are.
20. The person chooses the button: 5; under a link this phone did not ask for, with answers held: 2. Either button opens the bank again, but on a phone that has not recorded the terms and the privacy notice, or for a newcomer whose answers wait, it shows the terms first, never the bank straight away.

## Part 2: sessions and logging out

```mermaid
flowchart TB
  accTitle: Signing in, part 2: sessions and logging out
  accDescr: While the app runs it renews the session when its short-lived access is about to run out, and each renewal moves the session's end further on, never past a ceiling counted from the bank login. A session ended elsewhere, by a sanction, a break, a deletion, an earlier renewal presented again or by time sends the phone back to the sign-in. In Settings, under Logging out, Log out ends this phone's session and Log out everywhere, after asking, ends every session of the account. The app lock's way out signs the phone out as Log out does. Each sign-out forgets the session and turns the app lock off.
  subgraph person["The person"]
    s21(["Uses the app, signed in"])
    s25["Opens Settings and, under Account, Logging out"]
    s26{"Log out, or Log out everywhere?"}
    s27["At the app lock, chooses Sign in with your bank instead, or types the last wrong passcode: see The app lock"]
    s30{"Log out on every phone, or Stay logged in?"}
  end
  subgraph app["The app"]
    s22["Renews the session when its short-lived access is about to run out, and once more when the API turns a request down"]
    s29["Asks first: Log out on every phone?"]
    s31{"Does the API answer?"}
    s32(["Says Not logged out everywhere; this phone stays signed in"])
    s34["Forgets the session and turns the app lock off"]
    s35(["Back at the sign-in screen, part 1; after the lock or a break it says why"])
  end
  subgraph api["The API"]
    s23{"Is the session still open, and is this renewal its newest?"}
    s24["Renews it, moving the session's end further on, never past a ceiling counted from the bank login"]
    s28["Ends this phone's session; other phones stay signed in"]
    s33["Ends every session of the account, this phone's too"]
  end
  s21 -->|"while the app runs"| s22
  s22 --> s23
  s23 -->|"yes"| s24
  s24 --> s21
  s23 -->|"no"| s34
  s21 -->|"in Settings"| s25
  s21 -->|"at the lock"| s27
  s25 --> s26
  s26 -->|"Log out"| s28
  s26 -->|"Log out everywhere"| s29
  s27 --> s28
  s28 -->|"answered, or not within a few seconds"| s34
  s29 --> s30
  s30 -->|"Stay logged in"| s21
  s30 -->|"Log out on every phone"| s31
  s31 -->|"no"| s32
  s31 -->|"yes"| s33
  s33 --> s34
  s34 --> s35
```

### Steps

21. The person uses the app, signed in on this phone. Closing and reopening the app keeps the session: there is no bank login at every start.
22. Before a request, when the session's short-lived access is about to run out, the app renews the session, and once more whenever the API turns a request down: that one renewal decides whether the session is over. A renewal that fails for another reason, the API unwell or no network, keeps the session for the next try. A session that began with Apple's answer is renewed with a signature of the same phone's key, which no copy of the session elsewhere can make.
23. Is the session still open, and is this renewal its newest? Yes: 24. No: 34, and every such renewal is answered the same. A session is over after Log out everywhere on another phone, a ban or a suspension, a break taken on another phone, the account deleted, the phone left unused until the session's end, or the ceiling counted from the bank login, however often the phone is used. Any earlier renewal of the session presented again, however many renewals back it is, is taken for a copy: the API ends the session for every phone that holds it.
24. The API renews the session and moves its end further on, never past that ceiling, so a phone in use stays signed in and nothing shows: 21.
25. The person opens "Settings", the gear on home, and under "Account" the row "Logging out", which opens in place: "Log out", and "Log out everywhere" with "For a lost or lent phone."
26. "Log out": 28. "Log out everywhere", the way back from a lost phone: 29.
27. At the app lock the person chooses "Sign in with your bank instead", or types the last wrong passcode: see [The app lock](app-lock.md). It signs this phone out as Log out does: 28.
28. The API ends this phone's session, and the person's other phones stay signed in. The app waits a few seconds at most and signs the phone out whatever the answer; when the API did not take the logout, the phone also drops its token for notifications, so that nothing is pushed to it for a session the API may still hold: 34.
29. The app asks first: "Log out on every phone?", "You’ll need your bank ID to sign in again on each phone, including this one."
30. "Stay logged in": 21, and nothing changes. "Log out on every phone": 31.
31. The app asks the API to end every session. No answer, or a failure at the API: 32. An answer that every session is ended, or that this one was over already: 33.
32. "Not logged out everywhere. Check your connection and try again." This phone stays signed in.
33. The API ends every session of the account, this phone's too. Each other phone finds out at its next request (step 23).
34. The app forgets the session on this phone, and the app lock with it: any sign-out turns the lock off.
35. The app goes back to the sign-in screen, step 1, from whatever screen was open. Right after the lock signed this phone out it says "You’ve been signed out" and "Your account is unchanged. The app lock is off until you turn it back on in Settings."; right after a break began on this phone, "Your account is on a break". Reopening the app does not bring the session back.

## Part 3: a store's reviewer

```mermaid
flowchart TB
  accTitle: Signing in, part 3: a store's reviewer
  accDescr: A reviewer of Apple's or Google's store has no Finnish bank ID. On a build that names a test environment, the first screen and Identification carry a lock in the top right corner, named For app reviewers. It opens a screen that says whom it is for and takes the review password of the store's notes. The API the build was made for counts the tries and compares the password with the one it holds. Too many tries, another password or no password held are said in words, and nothing changes. On a yes the app marks the phone and starts again against the test environment, where every person is invented. Both screens then say so in a card where the lock was, the bank login is the test bank's, and Leave the test environment starts the app again against Kumpa itself.
  subgraph person["The person"]
    s36(["A store's reviewer, signed out, on the first screen or on Identification"])
    s37["Chooses the lock in the top right corner, For app reviewers"]
    s39["Types the review password of the store's notes and chooses Open the test environment"]
    s45["Signs in with a test bank user, as in part 1, and tries the app"]
    s46["Signed out again, chooses Leave the test environment"]
  end
  subgraph app["The app"]
    s38["For app reviewers: why the lock is there and whom it is not for, and the field Review password"]
    s43["Marks this phone and starts again, against the test environment"]
    s42["Says why not, under the button: not the password, too many tries, or that it cannot be opened now"]
    s44["Both screens say Test environment in a card, where the lock was"]
    s47(["Removes the mark and starts again against Kumpa itself: part 1, with the lock back"])
  end
  subgraph api["The API"]
    s40{"Too many tries from this network just now?"}
    s41{"Does this environment hold a review password, and is this it?"}
  end
  s36 --> s37
  s37 --> s38
  s38 --> s39
  s38 -->|"Back"| s36
  s39 --> s40
  s40 -->|"yes"| s42
  s40 -->|"no"| s41
  s41 -->|"no"| s42
  s41 -->|"yes"| s43
  s42 --> s39
  s43 --> s44
  s44 --> s45
  s45 --> s46
  s46 --> s47
```

### Steps

36. A reviewer of Apple's or Google's store has no Finnish bank ID, and Kumpa has no account without one. The store's notes give them a review password and two test bank users. The lock is drawn only by a build that names a test environment; no store's build does yet, and a developer's build uses its own API as one.
37. The lock is a button with a keyhole in the top right corner of the first screen and of Identification, named "For app reviewers" for a screen reader. It is never drawn while a sign-in is being finished, and nothing else opens what is behind it.
38. Its screen has the title "For app reviewers" and says "Apple's and Google's reviewers have no Finnish bank ID. With the password from the review notes, this phone opens Kumpa's test environment, where every person is invented." and "Not reviewing the app? Go back. Kumpa is used with your own bank ID." Under them the field "Review password" and the button "Open the test environment", which waits for something typed. "Back" returns to the screen the lock was on, as it was.
39. What is typed is shown, never dotted, in a field that wraps, so a long password is whole in sight; every space and line break in it is dropped before it is sent. The app asks the API the build was made for, a store's production build production's, and keeps nothing of the password.
40. The API counts the tries from this network, as it counts sign-in starts. Too many: 42, "Too many tries. Wait a minute and try again.", the right password too.
41. The API compares what was typed with the review password this environment holds, and creates or looks up nothing: no account, no session. Another password: 42, "That is not the review password. Check the review notes and try again." An environment that holds none, or an API out of reach: 42, "The test environment cannot be opened right now. Try again in a while." The password: 43. Nothing of what was typed is logged.
42. The words stand under the button, the field keeps what was typed, and typing again takes them away: 39.
43. The app forgets what was answered on this phone before a sign-in, keeps a mark on it, which is no secret, and starts again by itself. Every request now goes to the test environment's API, and what is kept there of a sign-in is kept apart from Kumpa's own. Where the phone will not start the app again, the screen says "Close the app and open it again."
44. The first screen and Identification carry a card in place of the lock: "Test environment", "This phone uses Kumpa's test environment. Every person here is invented, and nothing reaches Kumpa itself. Sign in with a test bank user from the review notes.", and the button "Leave the test environment". Everything else is the build's own: its version, its languages and no technical screen on a production build.
45. The sign-in is part 1's, with the test environment's bank: the reviewer chooses a test bank and types a test user of the notes, and lands in the app as that invented person. Closing and opening the app keeps both the session and the test environment. Logging out is part 2's, and leads back to the two screens with their card.
46. "Leave the test environment" is on both screens whenever nobody is signed in, and nowhere else: not while a sign-in is completing, and not where a link opens these screens on a signed-in phone, which has no lock there either.
47. The app forgets what was answered here before a sign-in, removes the mark and starts again against Kumpa itself, with the lock back in the corner: part 1. A session of the test environment is never read by the app once it has left, nor Kumpa's own by a turned phone.

## Where it lives

- Screens: [index.tsx](../../apps/mobile/app/index.tsx) (the sign-in when signed out, home when signed in), [auth.tsx](../../apps/mobile/app/auth.tsx) (the return from the bank), reached by either link through [+native-intent.ts](../../apps/mobile/app/+native-intent.ts) and [return-link.ts](../../apps/mobile/src/features/identity/return-link.ts); [HomeRoute.tsx](../../apps/mobile/src/features/home/HomeRoute.tsx), [HomeScreen.tsx](../../apps/mobile/src/features/home/HomeScreen.tsx) (Welcome back); in the identity feature [SignInScreen.tsx](../../apps/mobile/src/features/identity/SignInScreen.tsx) (the stages before the bank, the refusals and the button's words), [Intro.tsx](../../apps/mobile/src/features/identity/Intro.tsx) (the first screen), [browser.ts](../../apps/mobile/src/features/identity/browser.ts) (where the bank's page and the legal texts open), the reviewer's lock, its screen and the test environment's card in [review/](../../apps/mobile/src/features/identity/review/), with the mark and the two addresses in [lib/review.ts](../../apps/mobile/src/lib/review.ts) and [lib/api-url.ts](../../apps/mobile/src/lib/api-url.ts), [TermsOfUse.tsx](../../apps/mobile/src/features/identity/TermsOfUse.tsx), [held-answers.ts](../../apps/mobile/src/features/identity/held-answers.ts) (the answers and the photos held on the phone, their thirty days and their attempt), [save-held.ts](../../apps/mobile/src/features/identity/onboarding/save-held.ts) (their save after the exchange), [agreements.ts](../../apps/mobile/src/features/identity/agreements.ts), [verifier.ts](../../apps/mobile/src/features/identity/verifier.ts), [session.tsx](../../apps/mobile/src/features/identity/session.tsx), [SignedOutToStart.tsx](../../apps/mobile/src/features/identity/SignedOutToStart.tsx), [useOnboardingGate.ts](../../apps/mobile/src/features/identity/onboarding/useOnboardingGate.ts); Settings' row Logging out in [SettingsScreen.tsx](../../apps/mobile/src/features/settings/SettingsScreen.tsx) and [DeviceActions.tsx](../../apps/mobile/src/features/settings/DeviceActions.tsx); the stored session and its renewal in [lib/session.ts](../../apps/mobile/src/lib/session.ts) and [lib/api.ts](../../apps/mobile/src/lib/api.ts)
- API: `GET /auth/start`, `GET /auth/callback`, `POST /auth/exchange`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all` in the identity slice's [routes.ts](../../apps/api/src/identity/routes.ts), with [login.ts](../../apps/api/src/identity/login.ts), [registration.ts](../../apps/api/src/identity/registration.ts) (who is let in), [codes.ts](../../apps/api/src/identity/codes.ts) and [sessions.ts](../../apps/api/src/identity/sessions.ts) (the renewal, its end and its ceiling, an earlier renewal presented again); the return's own address, `GET /auth/return`, and the two files that make it Kumpa's on a phone, in [links.ts](../../apps/api/src/identity/links.ts); the review password's `POST /review/unlock` in [review.ts](../../apps/api/src/identity/review.ts); the session check in [auth-middleware.ts](../../apps/api/src/lib/auth-middleware.ts); the acceptance before the bank through `POST /consents` in [onboarding-routes.ts](../../apps/api/src/identity/onboarding-routes.ts), and the answers held through the routes of [Onboarding](onboarding.md#where-it-lives); the bank's dialect in the kit [`@kuutti-ry/tunnistus-oidc`](https://github.com/kuutti-ry/tunnistus-oidc), its own repository, described in [telia.md](../vendors/telia.md)
- Spec: [bank-login.feature](../../features/identity/bank-login.feature), [re-registration.feature](../../features/identity/re-registration.feature), [sessions.feature](../../features/identity/sessions.feature), the questions and the terms before the bank in [onboarding.feature](../../features/identity/onboarding.feature), and the reviewers' way in in [review.feature](../../features/identity/review.feature)
- Maestro: [sign-in-refusals.yaml](../../apps/mobile/e2e/flows/sign-in-refusals.yaml), [sign-in-links.yaml](../../apps/mobile/e2e/flows/sign-in-links.yaml), [log-out-everywhere.yaml](../../apps/mobile/e2e/flows/log-out-everywhere.yaml), [settings-survive-relaunch.yaml](../../apps/mobile/e2e/flows/settings-survive-relaunch.yaml), [terms-asked-again.yaml](../../apps/mobile/e2e/flows/terms-asked-again.yaml), [onboarding.yaml](../../apps/mobile/e2e/flows/onboarding.yaml) (a newcomer through the questions before the bank), [reviewers-lock.yaml](../../apps/mobile/e2e/flows/reviewers-lock.yaml) (part 3); the shared steps [bank-login.yaml](../../apps/mobile/e2e/common/bank-login.yaml), [before-sign-in.yaml](../../apps/mobile/e2e/common/before-sign-in.yaml), [sign-in.yaml](../../apps/mobile/e2e/common/sign-in.yaml) and [sign-out.yaml](../../apps/mobile/e2e/common/sign-out.yaml)
- ADRs: [ADR-010](../adr/010-onboarding-and-consents.md) §15 (the terms before the bank) and §22 (the first screen, the questions held on the phone, their save) and §23 (everything before the bank, thirty days, the photos), [ADR-016](../adr/016-fresh-bank-login.md) (the bank every time), [ADR-017](../adr/017-tunnistus-oidc-package.md) (the bank's dialect), [ADR-022](../adr/022-taking-a-break.md) (a break ends at the next sign-in), [ADR-024](../adr/024-sanctions.md) §4 and §5 (a sanction ends the sessions; the suspension's day), [ADR-073](../adr/073-telling-a-sanction.md) §2 (a ban's and a suspension's reason at the refusal), [ADR-026](../adr/026-limits-per-person-and-sign-in-doors.md) §4 and §6 (too many sign-ins; the oldest attempts making room), [ADR-027](../adr/027-sign-in-code-bound-to-the-device.md) (the code bound to the phone), [ADR-074](../adr/074-the-links-the-app-takes.md) §2 and §3 (the link the code returns in), [ADR-069](../adr/069-an-iphone-proves-it-runs-the-app.md) (Apple's answer at the exchange), [ADR-045](../adr/045-app-lock.md) §2 and §6 (a sign-out turns the lock off; the lock's way out), [ADR-058](../adr/058-sessions-end-after-ninety-idle-days.md) (the session's end and its ceiling), [ADR-059](../adr/059-refresh-token-carries-its-session.md) (an earlier renewal presented again), [ADR-080](../adr/080-an-iphone-signs-in-inside-the-app.md) (the bank's page inside the app, on an iPhone and on Android), [ADR-081](../adr/081-the-reviewers-way-in.md) (the reviewers' lock and the test environment)
- Rules: the register's [Sign-in and identity](../decisions.md#sign-in-and-identity), [Safety](../decisions.md#safety) (a sanction signs every phone out; the suspension's day), [Break and erasure](../decisions.md#break-and-erasure) (the wait after a deletion) and [Limits](../decisions.md#limits) (the sign-in starts) rows

## History

- 2026-09-22 (#33, PR #40): the bank login: under 18 refused, a banned or suspended person and one inside the wait after deleting their account refused, a known person back in their account, a newcomer given one, and a one-time code back to the app.
- 2026-09-23 (#35, PR #42): a session per phone, renewed in the background, ended by logging out or logging out everywhere.
- 2026-09-23 (#36, PR #43): the sign-in screen, the return from the bank into the app, every refusal said in the app, and a return link this phone did not ask for refused.
- 2026-09-23 (#32, PR #45): cancelling at the bank comes back as its own refusal.
- 2026-10-07 (#32, #33, PR #130): the bank is asked every time, and a bank login older than the attempt is refused.
- 2026-10-08 (#143, #36, PR #152): Log out and Log out everywhere move to the Settings screen.
- 2026-10-10 (#146, PR #169): a session that ends while a screen is open takes the app back to the sign-in.
- 2026-10-10 (#35, PR #187): the session stays on the phone that signed in; a phone restored from a backup signs in with the bank.
- 2026-10-13 (#170, PR #277): the sign-in after a break ends it and home says welcome back; the sign-in screen says when a break has begun.
- 2026-10-14 (#287, PR #290): Log out and Log out everywhere move to a screen of their own, Settings › This device.
- 2026-10-16 (#307, PR #315): a suspension's refusal names the day it ends.
- 2026-10-16 (#41, PR #325): too many sign-ins started from one network are refused, with a minute's wait.
- 2026-10-17 (#186, PR #327): the one-time code works only with the secret of the phone that started the sign-in.
- 2026-10-22 (#418, PR #422): the norms, the terms, the privacy summary and the research question move before the bank login, and a phone that recorded them skips them; the sign-in screen says when the app lock signed the phone out.
- 2026-10-28 (#472, PR #489): each renewal moves a session's end further on, never past a ceiling counted from the bank login, so a phone in use stays signed in and one left unused goes to the bank again.
- 2026-10-29 (#490, PR #494): any earlier renewal of a session presented again ends the session for every phone that holds it, however many renewals back it is.
- 2026-10-30 (#511, PR #516): Log out and Log out everywhere move into Settings' one list, under the row Logging out that opens in place; Log out everywhere asks first, and says when it did not go through.
- 2026-10-30 (#466, PR #535): after a refusal that rests on the person (under 18, banned, suspended, inside the wait after a deletion) the button says Sign in with your bank, not Try again.
- 2026-11-04 (#545, PR #595): the research question leaves the screens before the bank: nothing is asked about research until there is a researcher.
- 2026-11-10 (#580): an iPhone whose build can has Apple certify the app at sign-in and signs each renewal with the same key; a refusal for want of that has its own line. No build can yet.
- 2026-11-16 (#208): the terms and the privacy summary are in force for Kumpa, version 2026-11-1, so everybody accepts them again; the line about the text that counts is shown above the Finnish alone and says that the English text is the one.
- 2026-11-16 (#700, PR #701): the refusals of the under-18s and of a ban name the app Kumpa.
- 2026-11-16 (#208): research leaves the app, consent and all; the screens before the bank already asked nothing about it.
- 2026-11-17 (#715, PR #719): a ban's and a suspension's refusal says its reason, the section of the terms and how to contest it.
- 2026-11-17 (#184, PR #723): the bank's return comes in a link that the phone hands to Kumpa alone, where the phone has checked it, and in the app's own kind of link otherwise; an iPhone's build can ask Apple to certify the app.
- 2026-11-19 (#681): the app opens on what Kumpa is and why it asks for a bank ID, with Get started and I already have an account; a newcomer answers the name, the gender, whom they seek and their home before the bank, held on the phone for an hour, the consent in memory for whoever is at the phone, and saved by the bank login; the terms are one line and two links, Accept terms of use, then Identification; a refusal that rests on the person removes the answers, a cancellation keeps them.
- 2026-11-21 (#715, PR #742): a ban's and a suspension's refusal say to write to hello@kumpa.fi to contest it.
- 2026-12-08 (#796): on an iPhone the bank's pages open in a browser sheet inside Kumpa, which shows whose page it is; Kumpa closes it when the bank's answer arrives, and the person may close it themselves, back on the screen as it was. The two links of the terms open the same way. Android opens the phone's browser as before.
- 2026-12-23 (#560): on Android the bank's pages and the two links of the terms open in a tab of the phone's own browser over Kumpa, which goes by itself when the bank's answer arrives; a phone with no such browser opens its browser as before. A lock in the corner of the two screens before the bank is the way in for a store's reviewer: the review password of the store's notes turns that phone to the test environment, which the screens then say, until the reviewer leaves it.
- 2026-12-25 (#55): the first screen offers a language choice before sign-in and keeps it on the phone.
- 2026-12-26 (#863): Get started leads through everything a newcomer answers, the photos and the words among it, held on the phone for thirty days in place of the hour; the terms ask the consent for sensitive answers again when the app was closed since it was given; the bank login saves the whole profile where the account has none and carries the photos on for onboarding to upload; a refusal that rests on the person removes the photos with the answers.
- 2026-12-27 (#870): Android's back key and an iPhone's swipe back do nothing while the code is exchanged, where they led back to screens with the reviewers' lock or the way out of the test environment; no signed-out screen that another link opens meanwhile has the lock or that way out; and an exchange nobody answers ends after a minute, with Try again.
- 2026-12-27 (#880): what a sign-in still had to save when its person was signed out is not sent, where it could go to the account of whoever signed in next on the phone.
- 2026-12-27 (#802): the app opens on its mark and name, which stay over "Signing you in…", in the look of the designers' wireframe; and what Agree and continue accepts stands right over it, which a double tap on the screen before does not press.
- 2026-12-28 (#891, the designers' notes): Get started asks about oneself first, then whom one seeks, with the photos, the questions and the bio last; the height, the education level, a language and three answered questions are needed to go on, and what the card shows of the home is asked with the postal code.
- 2026-12-28 (#898): photos picked before the bank are no longer deleted when the person swipes back while the app still says "Signing you in…": they stay until they are up, and onboarding opened too early sends them once it has them.
- 2026-12-28 (#899): a link that says a sign-in was refused changes nothing on a phone with no sign-in under way: it says the link was not requested from this phone, where before it showed the refusal, and one that rests on the person removed the answers and the photos.
- 2026-12-29 (the designers' "Let them hear you"): a question answered aloud is held on the phone as the photos are, and removed and sent up with them.
- 2026-12-29 (#911): an app that carries the version before of the terms or the privacy notice records it and saves the answers it held, while that version still counts.
- 2026-12-29 (#911): the two links open the newest texts on the website, and agreeing accepts those; a phone that recorded an agreement goes to the bank whichever version it was, and a new one is asked after the login.
- 2026-12-29 (#922): answers that do not save after the bank keep nobody waiting or out: the next screen comes after fifteen seconds at most, and the phone tries again by itself.
- 2026-12-30 (#929): a ban's and a suspension's refusal end with a case number to quote.
- 2026-12-31 (#960): the first screen offers Stadi beside English, Suomi and Svenska.
- 2027-01-01 (#958): before the bank stands only what everybody has to answer, the schools, the kids and smoking now among it; the ages, a voice answer, the bio and the rest are asked after it. A new account begins with the whole range of ages, and the phone notes that its extra questions are still to come.
- 2027-01-01 (#973): the terms' screen asks a newcomer the consent for sensitive answers, once, where the question of whom one seeks asked it before, and explains it more briefly over the link to its full text.
- 2027-01-01 (#973): the first screen offers the three real languages, and Stadi is in Settings alone.
- 2027-01-01 (#975): home after the bank has no screen of the sign-in left behind it, and on Android the back button leaves the app from the first screen at the first press after a bank answer that signed nobody in.
