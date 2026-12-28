# Onboarding

<!-- draws
apps/mobile/app/onboarding.tsx
apps/mobile/src/features/identity/walk/
apps/mobile/src/features/identity/held-answers.ts
apps/mobile/src/features/identity/SensitiveConsent.tsx
apps/mobile/src/features/identity/TermsOfUse.tsx
apps/mobile/src/features/identity/onboarding/OnboardingScreen.tsx
apps/mobile/src/features/identity/onboarding/save-held.ts
apps/mobile/src/features/identity/onboarding/ProfileOffer.tsx
apps/mobile/src/features/identity/onboarding/ProfileReady.tsx
apps/mobile/src/features/identity/onboarding/useOnboarding.ts
apps/mobile/src/features/identity/onboarding/useOnboardingGate.ts
apps/mobile/src/features/rewards/InvitationStep.tsx
apps/mobile/src/features/rewards/RedeemInvitation.tsx
apps/mobile/src/features/profile/PlaceEditor.tsx
apps/mobile/src/features/profile/FieldEditor.tsx
apps/mobile/src/features/profile/seek/AgeWindowPicker.tsx
apps/mobile/src/features/media/PickedPhotos.tsx
apps/mobile/src/features/media/PhotosScreen.tsx
apps/api/src/identity/onboarding-routes.ts
apps/api/src/identity/onboarding.ts
apps/api/src/matching/routes.ts
apps/api/src/matching/preferences.ts
apps/api/src/pond/routes.ts
apps/api/src/pond/home.ts
apps/api/src/rewards/invitations.ts
packages/schema/src/onboarding.ts
packages/schema/src/profile.ts
packages/schema/src/plain-text.ts
-->

What a person answers before Kumpa can show them to anyone, all of it before the bank: the name for their card, their gender, whom they seek, the ages, what they are here for and their home, then, if they like, the rest of the profile, two photos and a few words of their own, one question per screen, held on the phone. The bank login saves it into the new account, and what comes after the bank is short: that the identity is verified, what the card says of home, a friend's code, and the photos going up. Everyone with a new account goes through it, and a person whose terms changed, or who took back the consent for whom they seek, comes back to the part that is open again.

## Part 1: before the bank, what the app cannot do without

```mermaid
flowchart TB
  accTitle: Onboarding, part 1: before the bank, what the app cannot do without
  accDescr: Steps 1 to 8 of 8, before any login. The person types the name for their card, declares their gender and after non-binary may add a label, chooses whom they seek with the sensitive-answers consent on the same screen, sets the ages, chooses what they are here for, may answer or pass the relationship structure and the height, and taps their home's area. Each screen's answers stay on the phone, sent nowhere, until the bank login saves them. Then the offer to finish the profile, in part 2.
  subgraph person["The person"]
    s2["Types the name for the card, chooses Continue"]
    s5["Chooses Woman, Man or Non-binary, then Continue"]
    s8["Chooses a label and Continue, or Skip"]
    s10["Chooses whom, turns on I agree to Kuutti ry processing these sensitive answers, chooses Continue"]
    s12["Moves either end of the range, chooses Continue"]
    s14["Chooses one, then Continue"]
    s16["Answers and chooses Continue, or Ask me later, on each"]
    s18["Types the postal code and taps one of the areas listed under it"]
  end
  subgraph app["The app"]
    s1["What should we call you?, step 1 of 8"]
    s3["Holds each screen's answers on this phone alone, sent nowhere"]
    s4["How do you describe yourself?, step 2"]
    s6{"Non-binary?"}
    s7["Step 2 continued: Would you like to describe your gender in more detail?"]
    s9["Step 3: Who are you looking for? The Sensitive answers card follows."]
    s11["Step 4: What age range?, one track with two ends"]
    s13["Step 5: What are you here for?"]
    s15["Steps 6 and 7: Relationship structure, then Height"]
    s17["Step 8: Where do you live? A postal code field, and the areas it matches under it"]
    s19(["The offer to finish the profile: part 2"])
  end
  s1 --> s2
  s2 --> s3
  s3 --> s4
  s4 --> s5
  s5 --> s6
  s6 -->|"yes"| s7
  s6 -->|"no"| s9
  s7 --> s8
  s8 --> s9
  s9 --> s10
  s10 --> s11
  s11 --> s12
  s12 --> s13
  s13 --> s14
  s14 --> s15
  s15 --> s16
  s16 --> s17
  s17 --> s18
  s18 --> s19
```

### Steps

1. The person chose "Get started" on the first screen of [Signing in](sign-in.md) (steps 2 and 3), and nobody has signed in yet. "What should we call you?", with "Name on your card" over the field, which is never filled in from the bank and shows "First name or nickname" while it is empty; under it, "Always on your card". "Step 1 of 8" stands over each of the eight, over a row of dots of which the one the person is on is drawn wide, with a button, "Back", beside it to the screen before, and from the first one to the first screen.
2. The person types a name and chooses "Continue", which opens once the field has something in it. A name that carries an e-mail address, a link, a phone number or a social media handle is refused in words, as every text typed on these screens is, and the screen stays: after the bank there is no screen left to say it on.
3. Each screen's answers are held as its button leaves it, with the screen to go on from, in this phone's keychain or keystore alone: readable while the phone is unlocked, never on another phone (an iPhone's backup leaves them out; on Android the secure store's file is not excluded from the phone's backup yet, where it is ciphertext whose key stays in the keystore, ADR-010 §23), and never sent, logged or reported before the bank login saves them. They are kept for thirty days after the last answer, each answer moving the thirty days on. They also go when a store's reviewer turns the phone to the test environment, or back ([Signing in](sign-in.md), steps 43 and 47). The sensitive-answers consent is never kept there: the app holds it in memory, for whoever is at the phone.
4. "How do you describe yourself?": "You choose what appears on your card. This information doesn’t come from your bank." Woman, Man or Non-binary, each with a circle before it, since one answer stands; "Always on your card". "Step 2 of 8".
5. The person chooses one and "Continue".
6. Non-binary: 7. Otherwise: 9.
7. "Would you like to describe your gender in more detail?": "Shown on your card, never used for matching." The labels as rows the width of the screen, and "Show on my card", ticked, over the button. Still step 2.
8. The person chooses a label and "Continue", which opens once one is chosen, or "Skip", which holds none. A gender changed away from non-binary drops the label held with it.
9. "Who are you looking for?": "You’ll only see people of the genders you choose. Your card is only shown to people looking for someone of your gender." Women, Men, Non-binary people, or Anyone, each with a box before it, since several can stand. Below, the "Sensitive answers" card (in English when the app is in Swedish): its summary, which says that whom one seeks is used for matching and for statistics shown in the app in which no person can be identified, and is not shown to other users; its version as a link to the full text; in Finnish the line that the English text counts; and the switch "I agree to Kuutti ry processing these sensitive answers". Under it, "Never shown to anyone. Only used for matching." "Step 3 of 8".
10. The person chooses one or more, turns the switch on, and chooses "Continue", which opens only with both. The app holds whom they seek on the phone, and the consent's version and the language it was read in in memory alone; nothing is recorded yet. Turning the switch off takes the consent back, and the switch goes off by itself when the app leaves the screen.
11. "What age range?": one track with two ends between the lowest and highest ages Kumpa allows, the range in figures over it, starting at the whole of it, since the app does not know the person's age before the bank. With "Show under photos" on in Settings' photo descriptions, or a screen reader running, two pairs of buttons stand in the track's place, "Youngest" and "Oldest". "Never shown to anyone. Only used for matching." "Step 4 of 8".
12. The person moves either end: the youngest never passes the oldest and neither leaves the bounds. Then "Continue".
13. "What are you here for?": "You're shown only to people who want the same thing." "Something long-term", "Something casual", "Open to either" or "A dance partner", each a row the width of the screen with its circle, and "Show on my card", ticked, over the button. Open to either covers long-term and casual; a dance partner meets dance partners only. "Step 5 of 8".
14. The person chooses one and "Continue", which opens once one is chosen.
15. "Relationship structure", step 6, and "Height", step 7, the height on a track, or between a minus and a plus as in step 11. Each says "If you skip a question, it won’t appear on your card." and has "Show on my card" over its button.
16. On each the person answers and chooses "Continue", or chooses "Ask me later" at the top, which goes on and holds nothing chosen on that screen.
17. "Where do you live?": "Kumpa uses your postal code to work out how far away people live. Others see your town or area by name. Your postal code stays private." A field, "Postal code", showing "For example 00530" while it is empty, which never opens the keyboard by itself, and under it the areas whose codes start with the digits typed, from the phone's own list, each a button with its code and its name. Digits that no code starts with are said at once, "We can't find that code. Choose the nearest area from the list.", with the nearest areas to choose from. "Step 8 of 8".
18. The person types the postal code and taps their area, which holds its five digits.
19. On to part 2, from step 20.

## Part 2: before the bank, what can wait, the photos and one's own words

```mermaid
flowchart TB
  accTitle: Onboarding, part 2: before the bank, what can wait, the photos and one's own words
  accDescr: The app offers once to finish the profile. Finish my profile leads through nine screens of questions nobody has to answer, each with Ask me later. Either way the person then picks at least two photos, which stay on the phone. Whoever took the offer may add answers to questions and a few words. Then the terms and the bank, in Signing in. Everything held is removed thirty days after the last answer.
  subgraph person["The person"]
    s21["Chooses Finish my profile or Not now"]
    s24["Answers what they like and chooses Save and continue, or Ask me later, on each"]
    s26["Adds photos from the phone, may change which is first, chooses Continue"]
    s30["Adds questions and answers, writes a few words or picks a line, or Ask me later"]
    s32(["Leaves the app midway"])
  end
  subgraph app["The app"]
    s20["Finish your profile"]
    s22{"Finish my profile?"}
    s23["About you, 1 to 9 of 9: religion, parties, lifestyle, kids, education, work, languages, hobbies, star sign"]
    s25["Two photos of you"]
    s27["Keeps each picked photo, made smaller, as a file of its own on this phone; nothing is uploaded"]
    s28{"Was the offer taken?"}
    s29["Your words, 1 and 2 of 2: Questions, then About you"]
    s31(["Accept terms of use, then the bank: see Signing in"])
    s33{"Opened again within thirty days of the last answer?"}
    s34(["The first screen offers Continue where you left off and Start over: see Signing in"])
    s35(["Answers and photos removed; the first screen offers Get started"])
  end
  s20 --> s21
  s21 --> s22
  s22 -->|"yes"| s23
  s22 -->|"no"| s25
  s23 --> s24
  s24 --> s25
  s25 --> s26
  s26 --> s27
  s27 --> s28
  s28 -->|"yes"| s29
  s28 -->|"no"| s31
  s29 --> s30
  s30 --> s31
  s32 --> s33
  s33 -->|"yes"| s34
  s33 -->|"no"| s35
```

### Steps

20. "Finish your profile": "A fuller profile helps Kumpa suggest people to meet. You can add a few words about yourself, answer some questions or continue as you are." It has no number. The phone remembers that the offer was made, whichever way it is answered, so that the walk after the bank does not make it again.
21. The person chooses "Finish my profile" or "Not now".
22. Finish my profile: 23. Not now: 25, and the questions that can wait stay for the profile ([Profile](profile.md)).
23. Nine screens under "About you 1 of 9" to "9 of 9", each with "Ask me later" at the top: "Religion" and "Parties you could vote for", which are sensitive answers under the consent of step 10; "Lifestyle" (smoking, nicotine, drinking, drugs, exercise, pets); "Kids"; "Education" (the level, the university, and the guilds of the schools that have them); "Work" (the work status, the field of study or work with its switch to hide from people of the same field, the job title); "Languages"; "Hobbies"; "Star sign". An answer has a circle before it where one stands and a box where several can; an answer a card can carry has "Show on my card" under it, or over the button where the screen asks one thing, ticked, which the person may untick to keep the answer for matching alone, and one that no card carries (drinking, the attitude to drugs, the level of education) says "Never on your card. Only used for matching." in its place. A screen of several questions counts "2 of 6 answered".
24. On each the person answers what they like and chooses "Save and continue", or "Ask me later", which holds nothing chosen on that screen. A job title that carries a way to reach the person is refused as in step 2.
25. "Two photos of you": "A photo that shows your face helps people notice your profile." A place for each photo there is room for: the ones picked so far, the first marked "Main photo" and each other with "Make main photo", each with a cross on its corner to remove it, then empty places that a tap fills as "Add a photo" does; "A new photo is checked before anyone else sees it."; "Always on your card". It has no number. Of a picked picture the phone keeps the resized copy alone: the picker's own full-size one goes as soon as that is made.
26. The person adds photos from the phone's library, several at once if they like, may make another the main one or remove one, and chooses "Continue", which opens once there are two. A phone that refuses the library says so: "Kumpa could not open your photos. Allow access in the phone's settings and try again."
27. Each picked photo is made smaller on the phone, which drops where and when it was taken, and kept as a file of the app's own until it is uploaded: nothing is uploaded before the bank, and no check has looked at it yet. The app keeps as many as its code holds. They go with the answers: after thirty days, with Start over, and once they are up.
28. Did the person choose "Finish my profile" at step 21? Yes: 29. No: 31.
29. "Questions", under "Your words 1 of 2": each question picked with a field for its answer, showing "Your answer" while empty, and "Remove"; and "Add a question", which lists the questions not picked yet on a screen of their own, where a tap on one brings it back here. Then "About you", "2 of 2": a field showing "A few words about you" while empty, with its count, or one of the ready lines in its place. Each says "On your card" and has "Ask me later".
30. The person writes what they like and chooses "Save and continue" on each, or "Ask me later". A question left without an answer is not held; words that carry a way to reach the person are refused as in step 2.
31. "Accept terms of use", then the bank: [Signing in](sign-in.md), step 6. When the app was left since step 10, the consent for sensitive answers stands under the terms again, switch off: one a bank attempt carries is for that login alone. Nothing of all this is on an account until the bank login saves it, right after the exchange (Signing in, step 17): what the account already has is kept, and what the save could not land is asked again after the bank (part 4). A save that could not even read where the account stands is done once more as onboarding opens, before anything is asked.
32. The person leaves the app, or closes it, before the bank.
33. Opened again within thirty days of the last answer: 34. Later: 35.
34. The first screen offers "Continue where you left off", which opens the walk on the screen it stood on, or at the first of the questions the app cannot do without that has no answer, and goes straight to the terms only for a walk that was walked to its end with everything the app needs still held, the two photos among it; and "Start over", which removes the answers, the photos and the acceptances and opens the first question.
35. The answers and the photos' files are removed as they are read, and the first screen offers "Get started" as on the first day.

## Part 3: after the bank: arriving, the terms, Identity verified and a friend's code

```mermaid
flowchart TB
  accTitle: Onboarding, part 3: after the bank, arriving, the terms, Identity verified and a friend's code
  accDescr: After the bank login has saved what the phone held, home asks the API which steps are open. With none, home opens. Otherwise onboarding opens. The terms and the privacy notice are asked again when their acceptance is missing. On a first walk the app says that the identity is verified, shows what the card says of the home, and offers a friend's invitation code once, while the API says a code may still be used. Then part 4.
  subgraph person["The person"]
    s36(["Has just signed in with their bank, or opens home with a step open"])
    s46["Chooses Agree and continue"]
    s50["Chooses Continue"]
    s53["Chooses the town or the area, then Continue"]
    s57["Types a code and chooses Use the code, or Skip"]
  end
  subgraph app["The app"]
    s37["Home asks where onboarding stands"]
    s39{"Anything open?"}
    s40(["Home: see People on Kumpa"])
    s41["Opens onboarding at the first thing open"]
    s42{"Terms or privacy notice missing?"}
    s43{"Carries the current versions?"}
    s44(["Update the app to continue"])
    s45["The welcome step: Accept terms of use"]
    s48{"A first walk?"}
    s49["Identity verified"]
    s51{"A home just saved, not yet shown?"}
    s52["What should your card show?"]
    s55{"May still use a code?"}
    s56["Did a friend invite you?"]
    s58(["Part 4: the photos, and anything still open"])
  end
  subgraph api["The API"]
    s38["Lists the open steps, and turns the account active once it has what matching needs"]
    s47["Records both acceptances; the answers that waited for them are saved"]
    s54["Answers whether a friend's code may still be used, and what it earns"]
  end
  s36 --> s37
  s37 --> s38
  s38 --> s39
  s39 -->|"no"| s40
  s39 -->|"yes"| s41
  s41 --> s42
  s42 -->|"yes"| s43
  s42 -->|"no"| s48
  s43 -->|"no"| s44
  s43 -->|"yes"| s45
  s45 --> s46
  s46 --> s47
  s47 --> s48
  s48 -->|"yes"| s49
  s48 -->|"no"| s58
  s49 --> s50
  s50 --> s51
  s51 -->|"yes"| s52
  s51 -->|"no"| s54
  s52 --> s53
  s53 --> s54
  s54 --> s55
  s55 -->|"yes"| s56
  s55 -->|"no"| s58
  s56 --> s57
  s57 --> s58
```

### Steps

36. The person has just signed in with their bank, which saved what they answered before it (see [Signing in](sign-in.md), step 17), or home has come to the front while a step of onboarding is open: a wording of the terms, the privacy notice or the sensitive-answers consent changed, the person turned off "Store my sensitive answers" in Settings, which takes whom they seek with it, or the place kept as their home is one the list of places no longer knows. The profile's What you seek sends a person back here the same way when whom they seek is missing.
37. Home asks the API where onboarding stands, every time it comes to the front. Until the answer is there it says "Loading…" and shows nothing that needs a finished account; an answer it cannot read keeps it closed, says why, and offers Try again.
38. The API lists the steps still open, in the order the app asks them, and the person's age from the bank's year and month of birth. On the first read that finds them all, for a newcomer this one, it turns the account active: the gender, whom one seeks with its consent, the age window, the home, and the terms and the privacy notice in their current wording. Nothing on the screen changes for it, and home still sends the person back while anything is open; matching opens for a person only once nothing is open, their photos are approved and an admin has opened it: see [People on Kumpa](people-on-kuutti.md).
39. Nothing open: 40. Something open: 41. A new account always has something open: its photos at least, which go up in part 4.
40. Home: see [People on Kumpa](people-on-kuutti.md).
41. The app opens onboarding at the first thing open, each screen under its question as its one heading, and nothing after the bank numbered. After every answer it asks the API again and shows what is next; a step already answered is passed over, so a walk left midway goes on where it stopped (step 80). A step the API does not take says why in its own words where it has them, else "Something did not load. Try again." Nothing under onboarding is a screen to go back to.
42. The terms or the privacy notice missing for their current wording: 43. Otherwise: 48.
43. Does this app carry the current version of both texts? No: 44. Yes: 45.
44. "This text has a newer version than the one built into this app. Update the app to continue." There is no button: nothing goes further until the app is updated.
45. The welcome step, the fallback for the acceptance normally given before the bank: the screen of [Signing in](sign-in.md) step 6, "Accept terms of use" with the terms in one line, that accounts which break them may be removed, "Read the Terms of Use" and "Read the Privacy Notice" as links to the full texts at the versions the app carries, and over Agree and continue what it accepts, without the line about keeping the answers. It comes when a wording changed since the person accepted it, when a second person signs in on a phone that remembered the first one's acceptance, or when the acceptances given before the bank did not land.
46. The person chooses "Agree and continue".
47. The API records the terms and the privacy notice for the versions the app showed, in the language they were shown in; a consent it has already is recorded once. The phone remembers the versions, so its next sign-in skips the terms before the bank. Answers from the phone that waited for the acceptances are saved now, as the bank login would have saved them.
48. Is this a first walk: did this sign-in bring answers from the phone, or has nobody ever answered the ages on this account? Yes: 49. No, an account coming back to a step that opened again: part 4, from step 59.
49. "Identity verified": "You’re confirmed as an adult.", and "Your answers are saved." when the phone's answers all landed; "Bank ID checked" and "Age 18 or older", each with a tick; "Your age is always on your card". Said once: an app closed here does not say it again.
50. The person chooses "Continue".
51. Has a home just been saved, by the save after the bank or at step 69, and not yet shown? Yes: 52. No: 54.
52. "What should your card show?", with the town and the area as rows the width of the screen, the town chosen, and "Continue". The town is the kept place's own municipality when it has at least `home_town_min_inhabitants` people, else the nearest one that has. Where the place keeps no area, or the area bears the town's name, the heading says "On your card:" and the place, with "Continue" alone. The phone's own list cannot say this before the bank, so it comes here, once: the profile still offers the area later.
53. The person chooses the town or the area, which is saved at once, and "Continue".
54. On a first walk the API answers whether this person may still use a friend's invitation code: only while their profile is not complete, they never had an account deleted, they have used no code, and they have the current terms and privacy notice. It also answers what a code earns, which `invitation_reward` sets.
55. Yes: 56. No, or the answer could not be read: 58, and Settings offers the code later while it may still be used.
56. "Did a friend invite you?" While `invitation_reward` gives the person typing a code a flower, a line says what the code earns them, and their friend when the friend earns too, once their profile is complete. Under it the field "Invitation code", showing the code's shape while it is empty, "Use the code" and "Skip". A code that came to the phone by a friend's link, or on an Android phone with the install, is already in the field, unless the person typed first ([Inviting a friend](invitations.md), steps 21 and 25).
57. The person types the code, or leaves the one already in the field, and chooses "Use the code": a code that works says "Invitation code accepted." with "Continue", and one that does not is said in words. Or they choose "Skip". Either way the code is done with for this walk: see [Inviting a friend](invitations.md).
58. On to part 4, from step 59.

## Part 4: after the bank: the photos going up, anything still open, and Profile ready

```mermaid
flowchart TB
  accTitle: Onboarding, part 4: after the bank, the photos going up, anything still open, and Profile ready
  accDescr: The photos picked before the bank are uploaded through the API in the order they were picked, behind whatever the person reads. A photo the API did not take is offered again. Any question the save did not land is asked again and stored at once. The photos screen stands until two photos count. A walk that showed something ends on Profile ready, then on the offer to finish the profile where this phone has not made it, then home.
  subgraph person["The person"]
    s63["Chooses Try again, or Continue"]
    s66["Answers and chooses Continue"]
    s70["Adds photos and chooses Continue"]
    s74["Chooses Continue"]
    s77["Chooses Finish my profile or Not now"]
    s79(["Leaves the app midway"])
  end
  subgraph app["The app"]
    s59["Sends the photos from the phone up, one after another"]
    s61{"All up when the walk gets here?"}
    s64{"A question still open?"}
    s62["Saving your photos: which one is going, or how many could not be saved"]
    s65["Asks it under its question, with no number"]
    s68{"Two photos that count?"}
    s69["The photos screen: Two photos of you"]
    s72{"Did this walk show something?"}
    s73["Profile ready!"]
    s75{"Offer never made on this phone, and no words on the profile?"}
    s76["Finish your profile"]
    s78(["Home, or the profile with home under it"])
    s80(["Opened again: the first thing still open"])
  end
  subgraph api["The API"]
    s60["Takes each photo through its pipeline and the automatic check"]
    s67["Stores the answer"]
    s71["Counts the photos the check has not refused"]
  end
  s59 --> s60
  s60 --> s61
  s61 -->|"no"| s62
  s61 -->|"yes"| s64
  s62 --> s63
  s63 -->|"Try again"| s59
  s63 -->|"Continue"| s64
  s64 -->|"yes"| s65
  s64 -->|"no"| s68
  s65 --> s66
  s66 --> s67
  s67 --> s64
  s68 -->|"no"| s69
  s68 -->|"yes"| s72
  s69 --> s70
  s70 --> s71
  s71 --> s68
  s72 -->|"yes"| s73
  s72 -->|"no"| s78
  s73 --> s74
  s74 --> s75
  s75 -->|"yes"| s76
  s75 -->|"no"| s78
  s76 --> s77
  s77 --> s78
  s79 --> s80
```

### Steps

59. The photos the sign-in brought from the phone start going up as soon as the terms and the privacy notice are the account's, one after another in the order they were picked, so the first is the main photo, behind whatever the person is reading in part 3. Only an account that lacks photos takes them, as with every other answer; for one that has its photos, the files are removed at the save and nothing is sent, also where onboarding never opens because nothing is missing. They are one person's: once the session that brought them is over, no more of them goes up, and their files are left on the phone, which may hold the next person's by then (#880).
60. The API takes each through its pipeline and the automatic check, as every photo ([Photos](photos.md)): nothing reaches the bucket by another way.
61. When the walk gets here, are all of them up? Yes: their files are removed from the phone, and 64. No, some are still going or the API did not take one: 62.
62. "Saving your photos": while they go, "Photo 2 of 4", said as it changes. When some did not go up, "One photo couldn’t be saved." or how many, with "Try again" and "Continue".
63. "Try again" sends those once more: 59. "Continue" removes their files and goes on: 64, and the photos screen asks for what is missing (step 68).
64. Is one of the questions of part 1 still open? One is when a save failed or the API refused one, the person signed in with no answers on the phone, a wording of the sensitive-answers consent changed, the consent was withdrawn, or the home's place is one the list no longer knows. The name, the gender, whom one seeks, the ages, what one is here for or the home, in that order: 65. None: 68.
65. Onboarding asks it in part 1's words, under its question and with no step number. After a non-binary gender the label is offered once. On whom one seeks the switch stays on once turned on; when the app carries an older wording of the consent than the API, the card says "This text has a newer version than the one built into this app. Update the app to continue." in place of the switch, and the step cannot be passed; after a new wording, the choice starts from the answer stored before. The ages start a few years either side of the person's own age, which the bank has now given, inside the bounds, and are asked only while no window is stored. A phone with an older postal list can still offer a code the API no longer has: "We can't find that code. Choose the nearest area from the list.", and nothing is kept.
66. The person answers as before the bank and chooses "Continue", which stores the answer at once.
67. The name and what one is here for are saved on the profile; the gender is stored as declared, nothing from the bank informing it, and onboarding asks it only while none is stored, so the wait of `change_cadence_days` between two changes of gender never applies here (a later change is the profile's: see [Profile](profile.md)). The API records the sensitive-answers consent as soon as its switch is turned on, and stores whom the person seeks, a filter that holds both ways, only while the consent of the current wording stands, read under the same lock a withdrawal takes: without it, "This field needs your explicit consent first.", nothing is stored, and the switch can be turned on again. The age window is a filter that holds both ways. For the home the API keeps a place of at least `home_min_inhabitants` people: the postal area if it has that many, else its municipality, else the nearest municipality that has them; the digits of an area too small to keep are looked up and gone, and what the card shows of it follows once (steps 52 and 53). Then 64.
68. Does the person have two photos the check has not refused? One waiting for the check or for a moderator counts, a refused one does not. Yes: 72. No: 69.
69. The photos step is the photos screen itself: "Two photos of you", "A photo that shows your face helps people notice your profile.", the grid of photos, "Add a photo" and "Continue", its only way on.
70. The person adds photos from the phone, several at once if they like, as on the photos screen of the profile (see [Photos](photos.md)), and chooses "Continue", which opens once enough photos count.
71. Continue reads the photos and the open steps again. A photo refused meanwhile keeps the step, and its tile says why: 68. The card and matching wait for the photos' approval. A bio, a ready line or prompts are no step: a profile is complete without them.
72. Nothing is open now. Did this walk show something? Yes: 73. No, the person came here with nothing missing: 78.
73. "Profile ready!", "Nicely done. That was the hard part.", the person's own first photo in a circle, and "Continue", the one way on. It promises nothing about who will see the profile or when, which home's matching card says. With reduce motion on it stands as it ends.
74. The person chooses "Continue".
75. Has this phone never made the offer of step 20, and has the profile no words, neither a bio of the length the code holds, a ready line, nor two answered prompts? Yes, as for somebody who signed in with no answers on the phone: 76. No: 78.
76. "Finish your profile", in step 20's words. It is marked as shown as it shows, and never comes back on this phone: there is no reminder.
77. The person chooses "Finish my profile" or "Not now".
78. "Finish my profile" opens the profile, with home under it; "Not now", or no offer, goes home, with nothing between: see [People on Kumpa](people-on-kuutti.md). The questions that can wait and the rest of the profile are there: see [Profile](profile.md).
79. The person closes the app, or leaves it, midway.
80. When they open it again, home asks where onboarding stands (step 37) and onboarding opens at the first thing still open; nothing answered is asked again. Each answer after the bank was stored with its Continue, the sensitive-answers consent with its switch, the home with its tap, each photo as it went up. What lived only in the app's memory is gone: photos from the phone that were not up yet, whose files the app removes as it opens, so the photos screen asks for them; a choice not yet continued; "Identity verified" and a friend's code, which are a first walk's alone (Settings offers the code while it may still be used); the label's offer after non-binary; and the choice of what the card shows of the home (the town stays, and the profile still offers the area).

## Open

- How many photos close the photos step (steps 26 and 68). The code asks for two that the check has not refused ([profile.ts](../../packages/schema/src/profile.ts), read in [onboarding.ts](../../apps/api/src/identity/onboarding.ts) and in [PhotosScreen.tsx](../../apps/mobile/src/features/media/PhotosScreen.tsx)), the step's title is "Two photos of you", [ADR-009](../adr/009-profile-and-card.md) §4 has said two since 2026-10-05 (#56), and ADR-010's History of 2026-11-04 speaks of two. [ADR-010](../adr/010-onboarding-and-consents.md) §10 still says three photos, and so do the spec's scenario in [onboarding.feature](../../features/identity/onboarding.feature) and the opening comment of the Maestro flow [onboarding.yaml](../../apps/mobile/e2e/flows/onboarding.yaml); the scenario and the flow add three and pass either way. The register notes it under [Found on the way](../decisions.md#found-on-the-way).

## Where it lives

- Screens: [onboarding.tsx](../../apps/mobile/app/onboarding.tsx); in the identity feature [OnboardingScreen.tsx](../../apps/mobile/src/features/identity/onboarding/OnboardingScreen.tsx) (the steps and their order), [ProfileReady.tsx](../../apps/mobile/src/features/identity/onboarding/ProfileReady.tsx) (Profile ready!), [useOnboarding.ts](../../apps/mobile/src/features/identity/onboarding/useOnboarding.ts), [useOnboardingGate.ts](../../apps/mobile/src/features/identity/onboarding/useOnboardingGate.ts) (home sends an unfinished account here), [client.ts](../../apps/mobile/src/features/identity/onboarding/client.ts), the welcome step's [TermsOfUse.tsx](../../apps/mobile/src/features/identity/TermsOfUse.tsx) and [agreements.ts](../../apps/mobile/src/features/identity/agreements.ts); the screens before the bank in [Walk.tsx](../../apps/mobile/src/features/identity/walk/Walk.tsx), their order in [steps.ts](../../apps/mobile/src/features/identity/walk/steps.ts), the consent's card [SensitiveConsent.tsx](../../apps/mobile/src/features/identity/SensitiveConsent.tsx), the answers and the photos held by [held-answers.ts](../../apps/mobile/src/features/identity/held-answers.ts) and saved after the bank by [save-held.ts](../../apps/mobile/src/features/identity/onboarding/save-held.ts); a question's [FieldEditor.tsx](../../apps/mobile/src/features/profile/FieldEditor.tsx), the ages' [AgeWindowPicker.tsx](../../apps/mobile/src/features/profile/seek/AgeWindowPicker.tsx) and the photos picked before the bank in [PickedPhotos.tsx](../../apps/mobile/src/features/media/PickedPhotos.tsx); the offer's [ProfileOffer.tsx](../../apps/mobile/src/features/identity/onboarding/ProfileOffer.tsx); the code step's [InvitationStep.tsx](../../apps/mobile/src/features/rewards/InvitationStep.tsx) and [RedeemInvitation.tsx](../../apps/mobile/src/features/rewards/RedeemInvitation.tsx); the home's [PlaceEditor.tsx](../../apps/mobile/src/features/profile/PlaceEditor.tsx); the photos step [PhotosScreen.tsx](../../apps/mobile/src/features/media/PhotosScreen.tsx)
- API: `GET /onboarding`, `PUT /account/gender` and `POST /consents` in the identity slice's [onboarding-routes.ts](../../apps/api/src/identity/onboarding-routes.ts), with [onboarding.ts](../../apps/api/src/identity/onboarding.ts) (the open steps, activation); `PUT /preferences` in the matching slice's [routes.ts](../../apps/api/src/matching/routes.ts), with [preferences.ts](../../apps/api/src/matching/preferences.ts) (whom one seeks with its consent, the ages); `PUT /account/home` in the pond slice's [routes.ts](../../apps/api/src/pond/routes.ts), with [home.ts](../../apps/api/src/pond/home.ts) and [places.ts](../../apps/api/src/pond/places.ts) (the place kept, the town); `PUT /profile` in the profile slice's [routes.ts](../../apps/api/src/profile/routes.ts); `GET /invitations` and `POST /invitations/redeem` in the rewards slice's [routes.ts](../../apps/api/src/rewards/routes.ts) with [invitations.ts](../../apps/api/src/rewards/invitations.ts); the steps, activation's six and the age bounds in [packages/schema/src/onboarding.ts](../../packages/schema/src/onboarding.ts), the photos a finished profile needs, and the words the offer looks for, in [packages/schema/src/profile.ts](../../packages/schema/src/profile.ts); what a typed text may not carry in [packages/schema/src/plain-text.ts](../../packages/schema/src/plain-text.ts)
- Spec: [onboarding.feature](../../features/identity/onboarding.feature), [preferences.feature](../../features/matching/preferences.feature), [home.feature](../../features/pond/home.feature)
- Maestro: [onboarding.yaml](../../apps/mobile/e2e/flows/onboarding.yaml) (the whole walk, the questions before the bank in three languages, closed and resumed), [age-window-bounds.yaml](../../apps/mobile/e2e/flows/age-window-bounds.yaml), [identity-label-on-card.yaml](../../apps/mobile/e2e/flows/identity-label-on-card.yaml), [terms-asked-again.yaml](../../apps/mobile/e2e/flows/terms-asked-again.yaml), [sensitive-answers-withdrawal.yaml](../../apps/mobile/e2e/flows/sensitive-answers-withdrawal.yaml); the shared step [welcome-step.yaml](../../apps/mobile/e2e/common/welcome-step.yaml)
- ADRs: [ADR-010](../adr/010-onboarding-and-consents.md) §4 (a consent bound to its version), §6 (activation), §10 (the field sheet's steps), §13 (whom one seeks saved on its own), §15 (the consents before the bank, the welcome step as the fallback), §16 (whom one seeks refused without the consent), §22 (the questions before the bank held on the phone, their save, the words a one-time offer), §23 (everything before the bank, thirty days, the photos); [ADR-019](../adr/019-profile-fields-and-roles.md) §1 (the label) and §4 (the sensitive-answers consent); [ADR-060](../adr/060-no-waiting-at-the-pond.md) §9 (no wait on whom one seeks, gender's stays); [ADR-061](../adr/061-one-home-no-ponds.md) §1 to §4 (the home, the place kept, what the card shows, the list of places); [ADR-044](../adr/044-invitations.md) §6 and §12 and [ADR-074](../adr/074-the-links-the-app-takes.md) §4 (a friend's code, and one that came by a link); [ADR-009](../adr/009-profile-and-card.md) §4 (what a finished profile needs, no words since #681)
- Rules: the register's [Sign-in and identity](../decisions.md#sign-in-and-identity), [Profile](../decisions.md#profile), [Filters](../decisions.md#filters) and [Invitations and rewards](../decisions.md#invitations-and-rewards) rows

## History

- 2026-09-26 (#46, PR #65): onboarding: both consents for the version read, the gender, whom one seeks with the age window, the area, and the research question; home sends anybody unfinished back to it, and the account turns active once the answers are there.
- 2026-10-08 (#146, PR #154): the field sheet's order, one question per screen: the welcome with the norms, the name, the gender and after non-binary a label, whom one seeks with the sensitive-answers consent on the same screen, the intent, the ages as two steppers, photos and a few words; the one area is assigned without a step.
- 2026-10-09 (#147, PR #155): a change of whom one seeks from an earlier answer waits `change_cadence_days`, and the step says from which day.
- 2026-10-10 (#146, PR #169): the photos screen has Done, the way back to onboarding.
- 2026-10-10 (#174, PR #212): a second area: "Where do you live?" after the ages, one button per area, named in the person's language.
- 2026-10-10 (#204, PR #214): after the sensitive-answers consent is withdrawn, only whom one seeks is asked again; the age window stays.
- 2026-10-10 (#146, PR #219): whom one seeks is saved on leaving its screen, so closing the app before the ages keeps it.
- 2026-10-13 (#239, PR #271): a ready line counts as a few words.
- 2026-10-14 (#175, PR #284): "A dance partner" joins the intents.
- 2026-10-14 (#223, PR #286): "Save and continue" on the words waits until they count, and a refused save says why.
- 2026-10-17 (#208, PR #343): each legal text on the welcome step and on whom one seeks shows its version as a link to the full text.
- 2026-10-22 (#107, PR #417): a friend's invitation code, offered once before the name, with Skip.
- 2026-10-22 (#418, PR #422): the consents move before the bank login, the welcome step becomes the fallback with no step number, the research step goes, and the steps are counted as eight from the name.
- 2026-10-31 (PR #554): whom one seeks is refused without the sensitive-answers consent of the current wording, as when it was withdrawn on another phone while the step was open, and the step says so.
- 2026-10-31 (#500, PR #555): a change of whom one seeks no longer waits; the wait of `change_cadence_days` stays on the gender alone.
- 2026-11-01 (#514, PR #556): the home postal code after the ages, in the area's place: a place of at least `home_min_inhabitants` people is kept, the person chooses whether the card shows its town or its area, and the account turns active with a home.
- 2026-11-01 (#542, PR #561): after a new wording of the consent, whom one seeks starts from the answer stored before and the step stays until Continue; whom one seeks, the ages and the gender can be changed later in the profile.
- 2026-11-05 (#581, PR #597): each step's question is its one heading and "Welcome to Kuutti" goes; the intents are rows the width of the screen; the photos step is the photos screen itself, ended by its own Continue, where Add photos and Done went; "All set." goes and home follows.
- 2026-11-16 (#208): the welcome step and the sensitive answers carry the texts in force, version 2026-11-1, and everybody is asked again; the line about the text that counts is shown in Finnish alone and says that the English text is the one.
- 2026-11-16 (#700, PR #701): the home step names the app Kumpa, and the consent to store whom one seeks is given to Kuutti ry.
- 2026-11-16 (#208): research leaves the app, consent and all; onboarding already asked nothing about it.
- 2026-11-17 (#184, PR #723): a friend's code that came by their link, or with an Android install, is already in the code's field.
- 2026-11-18 (#681): the photos step picks several photos at once, as the photos screen does.
- 2026-11-19 (#681): turned round: the name, the gender and its label, whom one seeks with the sensitive-answers consent, and the home are asked before the bank, counted as four, held on the phone for an hour, the consent in memory for whoever is at the phone, and saved by the bank login once the account holds the terms; after it come a friend's code, what the card shows of the home, the ages, the intent and the photos, with no step number, and a question the save did not land; the welcome step is the terms in one line and two links; a few words are no step, and a walk ends on one offer to finish the profile, once on a phone.
- 2026-11-20 (#411): in Kumpa, the look every phone starts in, a walk that asked something ends on "Profile ready!" before the offer to finish the profile or home; today's look, on the tech screen, goes straight on.
- 2026-12-23 (#560): the answers held before the bank also go when a store's reviewer turns the phone to the test environment, or back.
- 2026-12-25 (#55): the first questions explain how gender and preferences affect matching and which location details stay private.
- 2026-12-26 (#863): turned round once more, into the designers' order: everything is asked before the bank, the ages and what one is here for among it, then the relationship structure and the height, the offer to finish the profile and behind it nine screens of questions that can wait, two photos, and one's own words, counted "Step 1 of 8", "About you 1 of 9" and "Your words 1 of 2"; the answers and the photos are held on the phone for thirty days in place of the hour, and the consent for sensitive answers is asked again with the terms when the app was closed in between; an answer has a circle where one stands and a box where several can, "Show on my card" replaces the Hide button, the ages and the height are tracks, and the fields show an example while empty; after the bank the app says "Identity verified", shows what the card says of home, offers a friend's code, and sends the photos up, with another try for one that did not go.
- 2026-12-26 (#861): "Profile ready!" ends every walk that showed something: the look that went straight on is gone.
- 2026-12-27 (#877): a consent a bank attempt carries is for that login alone once the app was left, so the switch is off for whoever comes back; before, it could show the last person's.
- 2026-12-27 (#880): the photos and the answers a sign-in brought from the phone are given to its own session alone, and the photos' upload stops when that session ends.
- 2026-12-27 (#802): the screens look as the designers' wireframe draws them: dots over each step in place of a bar, the photos picked in a grid of places, a question picked on a screen of its own, "Continue" where a question belongs to the eight steps, and what the card shows of an answer over the button of a screen that asks one thing.
