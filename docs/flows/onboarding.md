# Onboarding

<!-- draws
apps/mobile/app/onboarding.tsx
apps/mobile/src/features/identity/walk/
apps/mobile/src/features/identity/held-answers.ts
apps/mobile/src/features/identity/SensitiveConsent.tsx
apps/mobile/src/features/identity/TermsOfUse.tsx
apps/mobile/src/features/identity/onboarding/OnboardingScreen.tsx
apps/mobile/src/features/identity/onboarding/save-held.ts
apps/mobile/src/features/identity/onboarding/let-in.ts
apps/mobile/src/features/identity/onboarding/ProfileReady.tsx
apps/mobile/src/features/identity/onboarding/useOnboarding.ts
apps/mobile/src/features/identity/onboarding/useOnboardingGate.ts
apps/mobile/src/features/rewards/InvitationStep.tsx
apps/mobile/src/features/rewards/RedeemInvitation.tsx
apps/mobile/src/features/profile/PlaceEditor.tsx
apps/mobile/src/features/profile/FieldEditor.tsx
apps/mobile/src/features/profile/PromptsEditor.tsx
apps/mobile/src/lib/question-deck.ts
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
packages/schema/src/places.ts
-->

What a person answers before Kumpa can show them to anyone, all of it before the bank: about themselves the name for their card, their gender, height, home, education and languages; then whom they look for, the ages and what they are here for; then, if they like, the rest of the profile; and last two photos, three answered questions and, if they like, one answered aloud, held on the phone. The bank login saves it into the new account, and what comes after the bank is short: that the identity is verified, a friend's code, and the photos going up. Everyone with a new account goes through it, and a person whose terms changed, or who took back the consent for whom they seek, comes back to the part that is open again.

## Part 1: before the bank, about you and whom you look for

```mermaid
flowchart TB
  accTitle: Onboarding, part 1: before the bank, about you and whom you look for
  accDescr: Two counted parts, before any login. About you, 1 to 6 of 6, asks the name for the card, the gender and after non-binary a label if the person likes, the height, the home with what the card shows of it, the education level and the languages. Looking for, 1 to 4 of 4, asks whom, with the sensitive-answers consent on the same screen, the ages, what one is here for, and the relationship structure, the only one of the ten that may be passed. Each screen's answers stay on the phone, sent nowhere, until the bank login saves them. Then the offer to tell a little more, in part 2.
  subgraph person["The person"]
    s2["Types the name for the card, chooses Continue"]
    s5["Chooses Woman, Man or Non-binary, then Continue"]
    s8["Chooses a label and Continue, or Skip"]
    s10["Turns the wheel to their height, chooses Continue"]
    s12["Types the postal code, taps their area, chooses the town or the area for the card, then Continue"]
    s14["Chooses their level, and one language or more, Continue on each"]
    s16["Chooses whom, turns on I agree to Kuutti ry processing these sensitive answers, chooses Continue"]
    s18["Moves either end of the range, chooses Continue"]
    s20["Chooses what they are here for; answers the structure, or Ask me later"]
  end
  subgraph app["The app"]
    s1["What should we call you?, About you 1 of 6"]
    s3["Holds each screen's answers on this phone alone, sent nowhere"]
    s4["How do you describe yourself?, 2 of 6"]
    s6{"Non-binary?"}
    s7["Still 2 of 6: Would you like to describe your gender in more detail?"]
    s9["How tall are you?, 3 of 6: a wheel in centimetres"]
    s11["Where do you live?, 4 of 6: a postal code field, the areas it matches, what the card shows"]
    s13["Education, 5 of 6, then Which languages do you speak?, 6 of 6"]
    s15["Who are you looking for?, Looking for 1 of 4. The Sensitive answers card follows."]
    s17["What age range?, 2 of 4, one track with two ends"]
    s19["What are you here for?, 3 of 4, then Relationship structure, 4 of 4"]
    s21(["The offer to tell a little more: part 2"])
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
  s19 --> s20
  s20 --> s21
```

### Steps

1. The person chose "Get started" on the first screen of [Signing in](sign-in.md) (steps 2 and 3), and nobody has signed in yet. "What should we call you?", with "Name on your card" over the field, which is never filled in from the bank and shows "First name or nickname" while it is empty; under it, "Always on your card". Over each screen stands its place in the part of the walk it is in, here "About you 1 of 6", over a row of dots of which the one the person is on is drawn wide, with a button, "Back", beside it to the screen before, and from the first one to the first screen. The way on is always "Continue", over the width of the screen; a screen that asks several questions says over it how many are answered.
2. The person types a name and chooses "Continue", which opens once the field has something in it. An e-mail address, a link, a phone number or a social media handle in the name is refused in words under the field as soon as it is typed, as in every text typed on these screens, and "Continue" waits until it is gone: after the bank there is no screen left to say it on.
3. Each screen's answers are held as its button leaves it, with the screen to go on from, in this phone's keychain or keystore alone: readable while the phone is unlocked, never on another phone or in a backup, and never sent, logged or reported before the bank login saves them. They are kept for thirty days after the last answer, each answer moving the thirty days on. They also go when a store's reviewer turns the phone to the test environment, or back ([Signing in](sign-in.md), steps 43 and 47). The sensitive-answers consent is never kept there: the app holds it in memory, for whoever is at the phone.
4. "How do you describe yourself?": "You choose what appears on your card. This information doesn’t come from your bank." Woman, Man or Non-binary, each with a circle before it, since one answer stands; "Always on your card". "About you 2 of 6".
5. The person chooses one and "Continue".
6. Non-binary: 7. Otherwise: 9.
7. "Would you like to describe your gender in more detail?": "Shown on your card, never used for matching." The labels as rows the width of the screen, and "Show on my card", ticked, over the button. Still 2 of 6.
8. The person chooses a label and "Continue", which opens once one is chosen, or "Skip", which holds none. A gender changed away from non-binary drops the label held with it.
9. "How tall are you?": a wheel of whole centimetres, the one it stands at between two lines and its neighbours paler above and below, starting at an everyday height; "Always on your card" over the button. With "Show under photos" on in Settings' photo descriptions, or a screen reader running, the number stands between a minus and a plus in the wheel's place. It cannot be passed, since a card is not shown without it. "About you 3 of 6".
10. The person turns the wheel and chooses "Continue", which takes the height it stands at.
11. "Where do you live?": "Kumpa uses your postal code to work out how far away people live. Others see your town or area by name. Your postal code stays private." A field, "Postal code", showing "For example 00530" while it is empty, which never opens the keyboard by itself, and under it the areas whose codes start with the digits typed, from the phone's own list, each with its code and its name. Digits that no code starts with are said at once, "We can't find that code. Choose the nearest area from the list.", with the nearest areas to choose from. Once an area is chosen the same screen says what the card will show, "On your card:" and the town, and where the kept place has an area of its own, "What should your card show?" with the town, chosen, and the area. The town is the kept place's own municipality when it has at least `home_town_min_inhabitants` people, else the nearest one that has; the phone works it out from the table it carries, at the numbers the rules began with. "About you 4 of 6".
12. The person types the postal code, taps their area, may choose the area in the town's place, and chooses "Continue", which holds the five digits and that choice.
13. "Education": the level, one of five, with a circle before each and "Never on your card. Only used for matching."; then the university and the guilds of the schools that have them, which nobody has to answer: the schools with the most students first, "University abroad" the tenth, with a field for its name once chosen, and "Show more" for the next. "About you 5 of 6". Then "Which languages do you speak?", with a box before each, the ones most spoken in Finland first, and "Show more" for the next. "About you 6 of 6".
14. The person chooses a level and "Continue", which opens once one is chosen, then one language or more and "Continue", which opens the same way: a card is not shown without either.
15. "Who are you looking for?": "You’ll only see people of the genders you choose. Your card is only shown to people looking for someone of your gender." Women, Men, Non-binary people, or Anyone, each with a box before it, since several can stand. Below, the "Sensitive answers" card (in English when the app is in Swedish): its summary, which lists the three answers, each in bold with an open or a crossed eye and what the profile shows of it ("Never shown on your profile" for whom one seeks, "You choose if they’re shown" for the parties and "You choose if it’s shown" for the religion), and says that whom one seeks is used for matching and for statistics shown in the app in which no person can be identified, and a religion for matching whether or not it is shown; its version as a link to the full text; in Finnish the line that the English text counts; and the switch "I agree to Kuutti ry processing these sensitive answers". Under it, "Never shown to anyone. Only used for matching." "Looking for 1 of 4": from here the screens ask about the people one looks for.
16. The person chooses one or more, turns the switch on, and chooses "Continue", which opens only with both. The app holds whom they seek on the phone, and the consent's version and the language it was read in in memory alone; nothing is recorded yet. Turning the switch off takes the consent back, and the switch goes off by itself when the app leaves the screen.
17. "What age range?": one track with two ends between the lowest and highest ages Kumpa allows, the range in figures over it, starting at the whole of it, since the app does not know the person's age before the bank. With photo descriptions shown or a screen reader running, as in step 9, two pairs of buttons stand in the track's place, "Youngest" and "Oldest". "Never shown to anyone. Only used for matching." "Looking for 2 of 4".
18. The person moves either end: the youngest never passes the oldest and neither leaves the bounds. Then "Continue".
19. "What are you here for?": "You're shown only to people who want the same thing." "Something long-term", "Something casual", "Open to either" or "A dance partner", each a row the width of the screen with its circle, and "Show on my card", ticked, over the button. Open to either covers long-term and casual; a dance partner meets dance partners only. "Looking for 3 of 4". Then "Relationship structure", "Looking for 4 of 4", with "If you skip a question, it won’t appear on your card." and "Ask me later" at the top: the one screen of these two parts that may be passed.
20. The person chooses what they are here for and "Continue", which opens once one is chosen; then answers the structure and chooses "Continue", or chooses "Ask me later", which goes on and holds nothing chosen on that screen.
21. On to part 2, from step 22.

## Part 2: before the bank, what can wait, the photos and three questions

```mermaid
flowchart TB
  accTitle: Onboarding, part 2: before the bank, what can wait, the photos and three questions
  accDescr: The app offers once to tell a little more. Tell more leads through seven screens of questions nobody has to answer, each with Ask me later; Not now passes them. Everybody then picks at least two photos, each cut, turned and given a caption if they like, which are kept on the phone alone and, where the check before the bank is on, looked at by the API at once, and answers three to six questions of a long list, shown a few at a time. Whoever took the offer may record an answer to one more and add a few words. Then the terms and the bank, in Signing in. Everything held is removed thirty days after the last answer.
  subgraph person["The person"]
    s23["Chooses Tell more or Not now"]
    s26["Answers what they like and chooses Continue, or Ask me later, on each"]
    s28["Adds photos from the phone, may cut, turn or caption each or drag them into another order, chooses Continue"]
    s31["Picks questions and answers them, three to six, chooses Continue"]
    s34["Records an answer, writes a few words; Continue or Ask me later on each"]
    s36(["Leaves the app midway"])
  end
  subgraph app["The app"]
    s22["Tell a little more?"]
    s24{"Tell more?"}
    s25["More about you, 1 to 7 of 7: religion, parties, lifestyle, kids, work, hobbies, star sign"]
    s27["Two photos of you, the first of Photos and words"]
    s29["Makes each picked photo smaller, asks the API whether it can be used where that check is on, and keeps it as a file of its own on this phone, its caption with the answers; the API keeps nothing"]
    s30["Questions: a few of the whole list at a time, in an order this phone drew"]
    s32{"Was the offer taken?"}
    s33["Let them hear you: a question answered aloud, then About you: a few words"]
    s35(["Accept terms of use, then the bank: see Signing in"])
    s37{"Opened again within thirty days of the last answer?"}
    s38(["The first screen offers Continue where you left off and Start over: see Signing in"])
    s39(["Answers and photos removed; the first screen offers Get started"])
  end
  s22 --> s23
  s23 --> s24
  s24 -->|"yes"| s25
  s24 -->|"no"| s27
  s25 --> s26
  s26 --> s27
  s27 --> s28
  s28 --> s29
  s29 --> s30
  s30 --> s31
  s31 --> s32
  s32 -->|"yes"| s33
  s32 -->|"no"| s35
  s33 --> s34
  s34 --> s35
  s36 --> s37
  s37 -->|"yes"| s38
  s37 -->|"no"| s39
```

### Steps

22. "Tell a little more?": "The next questions are optional. A fuller profile helps Kumpa suggest people to meet. Your photos come after them." It has no number, and it is made here alone, never after the bank.
23. The person chooses "Tell more" or "Not now".
24. Tell more: 25. Not now: 27, and the questions that can wait stay for the profile ([Profile](profile.md)).
25. Seven screens under "More about you 1 of 7" to "7 of 7", each with "Ask me later" at the top: "Religion" and "Parties you could vote for", which are sensitive answers under the consent of step 16; "Lifestyle" (smoking, which says until it is answered "If you skip this, people who filter by smoking may not see you.", nicotine, drinking, drugs, exercise, pets); "Kids"; "Work" (the work status, the field of study or work with its switch to hide from people of the same field, the job title); "Hobbies"; "Star sign". An answer has a circle before it where one stands and a box where several can; an answer a card can carry has "Show on my card" under it, or over the button where the screen asks one thing, ticked, but not for a religion and the parties, which start off the card, and the person may turn it either way, and one that no card carries (drinking, the attitude to drugs) says "Never on your card. Only used for matching." in its place. No list has a search: a long one shows its most common options, and "Show more" brings the next until it ends. The hobbies stand in seven groups, all closed at first, one open at a time, and "Something else" under them. A screen of several questions counts "2 of 6 answered".
26. On each the person answers what they like and chooses "Continue", or "Ask me later", which holds nothing chosen on that screen. A job title that carries a way to reach the person is refused as in step 2.
27. "Two photos of you", "Photos and words 1 of 4", or 1 of 2 after "Not now". A place for each photo there is room for: the ones picked so far, each with three small buttons on the picture (a cross that removes it, one that cuts and turns it, a pencil for its caption, with a tick once it has one), then empty places that a tap fills as "Add a photo" does, three in a row; "Always on your card". Where photos are checked before the bank, "Each photo you add is sent to us to be checked. We don’t keep it." stands over them. The card shows them in this order. Of a picked picture the phone keeps the resized copy alone: the picker's own full-size one goes as soon as that is made.
28. The person adds photos from the phone's library, several at once if they like, may cut one to the card's shape and turn it, with no filter to choose, give one a caption, a line from the list of the photos screen or none ([Photos](photos.md), step 45), drag one to another place (a screen reader has "move earlier" and "move later" as actions of the photo), its caption with it, or remove one, and chooses "Continue", which opens once there are two. A phone that refuses the library says so: "Kumpa could not open your photos. Allow access in the phone's settings and try again." From then on, and once a picked photo could not be used or kept, "Continue without this" stands under the button while there are fewer than two: the walk goes on, and home says later that photos are missing.
29. Each picked photo is made smaller on the phone, which drops where and when it was taken, and kept as a file of the app's own until it is uploaded: nothing is uploaded before the bank. Where the check before the bank is on ([ADR-090](../adr/090-a-photo-is-checked-before-the-bank.md); off until the privacy notice names it), the app first sends the smaller copy to the API, which looks at it as at an upload, answers and keeps nothing; "Checking the photo…" says so meanwhile, and "Continue" waits. One that cannot be used is on no list: it stands over the others with the reason, such as "Not accepted. A profile photo has to show you.", and can be removed or cut and tried again. Nobody can be asked to look at it there, and it does not open "Continue without this". A photo that is cut is checked anew. A check that cannot be made lets the photo through, and after the bank every photo is checked in full. Its caption is held with the answers. The app keeps as many as its code holds. They go with the answers: after thirty days, with Start over, and once they are up.
30. "Questions": "Answer at least three and at most six." The next number of "Photos and words", and no "Ask me later". A few of the questions stand as rows, in an order this phone draws once and keeps, which is told to nobody; the button in the corner, "Show other questions", brings the next ones in their place, and none comes back before all have been shown.
31. The person taps a question, which stands with a field for its answer, showing "Your answer" while empty, and "Change question" beside it, or "Remove" once there are more than three; "Add a question", which stands over the answers while there are fewer than six, shows the rows again; the newest question stands first under it and those before it go down, while the card keeps the order they were picked in. "3 of 3 answered" stands over "Continue", which opens at three. A question left without an answer is not held; an answer that carries a way to reach the person is refused as in step 2.
32. Did the person choose "Tell more" at step 23? Yes: 33. No: 35.
33. Two screens, each with "Ask me later" at the top. "Let them hear you", "Photos and words 3 of 4": one question answered aloud, in up to thirty seconds, beside those answered in writing ([The voice answer](voice.md), part 1). "About you", 4 of 4: a field showing "A few words about you" while empty, with its count; "On your card". There are no ready lines to pick.
34. The person records an answer and writes what they like, and chooses "Continue", or "Ask me later", on each. The recording is kept as the picked photos are, a file of the app's own that goes nowhere before the bank. Words that carry a way to reach the person are refused as in step 2.
35. "Accept terms of use", then the bank: [Signing in](sign-in.md), step 6. When the app was left since step 16, the consent for sensitive answers stands under the terms again, switch off: one a bank attempt carries is for that login alone. Nothing of all this is on an account until the bank login saves it, right after the exchange (Signing in, step 17): what the account already has is kept, and what did not save is kept in the app's memory and tried again by itself, asked of nobody twice (step 65).
36. The person leaves the app, or closes it, before the bank.
37. Opened again within thirty days of the last answer: 38. Later: 39.
38. The first screen offers "Continue where you left off", which opens the walk on the screen it stood on, or at the first of the questions a card is not shown without that has no answer, and goes straight to the terms only for a walk that was walked to its end with everything the app needs still held, the two photos (unless the person went on without them, step 28) and the three answers among it; and "Start over", which removes the answers, the photos and the acceptances and opens the first question.
39. The answers, the photos' files and the recording are removed as they are read, and the first screen offers "Get started" as on the first day.

## Part 3: after the bank: arriving, the terms, Identity verified and a friend's code

```mermaid
flowchart TB
  accTitle: Onboarding, part 3: after the bank, arriving, the terms, Identity verified and a friend's code
  accDescr: After the bank login has saved what the phone held, home asks the API which steps are open. With none, or for somebody who came through onboarding with something missing, home opens. Otherwise onboarding opens. The terms and the privacy notice are asked again when their acceptance is missing or a newer version is out, and whoever does not agree can log out, take their data or delete the account. On a first walk the app says that the identity is verified and offers a friend's invitation code once, while the API says a code may still be used. Then part 4.
  subgraph person["The person"]
    s40(["Has just signed in with their bank, or opens home with a step open"])
    s47{"Agrees?"}
    s50["Chooses Agree and continue"]
    s54["Chooses Continue"]
    s58["Types a code and chooses Use the code, or Skip"]
  end
  subgraph app["The app"]
    s41["Home asks where onboarding stands"]
    s43{"Anything open to ask this person?"}
    s44(["Home: see People on Kumpa"])
    s45["Opens onboarding at the first thing open"]
    s46{"Terms or privacy notice still to be agreed to?"}
    s49["The welcome step: Accept terms of use, and what changed for whoever agreed before"]
    s48["Other options: log out, a copy of the data, delete the account"]
    s52{"A first walk?"}
    s53["Identity verified"]
    s56{"May still use a code?"}
    s57["Did a friend invite you?"]
    s59(["Part 4: the photos, and anything still open"])
  end
  subgraph api["The API"]
    s42["Lists the open steps, and turns the account active once it has what matching needs"]
    s51["Records both for the versions the website has; the answers that waited for them are saved"]
    s55["Answers whether a friend's code may still be used, and what it earns"]
  end
  s40 --> s41
  s41 --> s42
  s42 --> s43
  s43 -->|"no"| s44
  s43 -->|"yes"| s45
  s45 --> s46
  s46 -->|"yes"| s49
  s46 -->|"no"| s52
  s49 --> s47
  s47 -->|"agrees"| s50
  s47 -->|"does not"| s48
  s48 -->|"Back"| s49
  s50 --> s51
  s51 --> s52
  s52 -->|"yes"| s53
  s52 -->|"no"| s59
  s53 --> s54
  s54 --> s55
  s55 --> s56
  s56 -->|"yes"| s57
  s56 -->|"no"| s59
  s57 --> s58
  s58 --> s59
```

### Steps

40. The person has just signed in with their bank, which saved what they answered before it (see [Signing in](sign-in.md), step 17), or home has come to the front while a step of onboarding is open: a new version of the terms or the privacy notice came out on the website, the wording of the sensitive-answers consent changed, the person turned off "Store my sensitive answers" in Settings, which takes whom they seek with it, or the place kept as their home is one the list of places no longer knows.
41. Home asks the API where onboarding stands, every time it comes to the front. Until the answer is there it says "Loading…" and shows nothing that needs a finished account; an answer it cannot read keeps it closed, says why, and offers Try again.
42. The API lists the steps still open, in the order the app asks them, and the person's age from the bank's year and month of birth. On the first read that finds them all, for a newcomer this one, it turns the account active: the gender, whom one seeks with its consent, the age window, the home, and the terms and the privacy notice in force. Nothing on the screen changes for it, and home still sends the person back while anything is open; matching opens for a person only once nothing is open, their photos are approved and an admin has opened it: see [People on Kumpa](people-on-kuutti.md).
43. Nothing open: 44. Something open: 45. A new account always has something open: its photos at least, which go up in part 4. Somebody who came through onboarding with something missing (step 76) goes to 44 as well, for as long as they are signed in on this phone, unless what is open is the terms or the privacy notice: without those home does not open. Once nothing is missing the phone forgets it, so that a step which opens again later is asked as of anybody. If the API cannot be reached at all, home cannot say anything and offers Try again, as in step 41.
44. Home: see [People on Kumpa](people-on-kuutti.md). It says what the profile still lacks, with the way there, and reads it again when an answer that was waiting on the phone has been saved.
45. The app opens onboarding at the first thing open, each screen under its question as its one heading, and nothing after the bank numbered. After every answer it asks the API again and shows what is next; a step already answered is passed over, so a walk left midway goes on where it stopped (step 81). A step the API does not take says why in its own words where it has them, else "Something did not load. Try again.", and from then on "Continue without this" stands under Continue: the person goes on to the next step without the answer, and home says that it is missing (#922). The terms have no such way. Nothing under onboarding is a screen to go back to.
46. The terms or the privacy notice not agreed to in the version in force, the last one the API read from the website, which it does every five minutes: 49. Otherwise: 52.
47. Does the person agree? Yes: 50. No: 48.
48. "Other options", a link under the button, opens a screen with "Log out", "Download my data" and "Delete my account", each as Settings has it, since Settings stands behind this step (#911). "Back", and Android's back button, lead to 49.
49. The welcome step, the fallback for the acceptance normally given before the bank: the screen of [Signing in](sign-in.md) step 6, "Accept terms of use" with the terms in one line, that accounts which break them may be removed, "Read the Terms of Use" and "Read the Privacy Notice" as links to the newest texts on the website, and over Agree and continue what it accepts, without the line about keeping the answers. Whoever had agreed before reads first which text changed: "We’ve updated our Terms of Use. Please read the new version and agree to continue." It comes when a new version came out since the person agreed, when a second person signs in on a phone that remembered the first one's acceptance, or when the acceptances given before the bank did not land.
50. The person chooses "Agree and continue".
51. The API records the terms and the privacy notice, each with the version in force, which it names itself, and the language they were shown in; a consent it has already is recorded once, and the records of earlier versions stay. The phone remembers that somebody agreed on it, so its next sign-in skips the terms before the bank. Whoever was asked nothing but this goes home, with no "Profile ready!". Answers from the phone that waited for the acceptances are saved now, as the bank login would have saved them; the screen waits fifteen seconds for them at most, and what is still on its way then lands behind the next one.
52. Is this a first walk: did this sign-in bring answers from the phone, or has nobody ever answered the ages on this account? Yes: 53. No, an account coming back to a step that opened again: part 4, from step 60.
53. "Identity verified": "You’re confirmed as an adult. At least age-wise.", and "Your answers are saved." when the phone's answers all landed; "Bank ID checked" and "Age 18 or older", each with a tick; "Your age is always on your card". Said once: an app closed here does not say it again.
54. The person chooses "Continue".
55. On a first walk the API answers whether this person may still use a friend's invitation code: only while their profile is not complete, they never had an account deleted, they have used no code, and they have agreed to the terms and the privacy notice in force. It also answers what a code earns, which `invitation_reward` sets.
56. Yes: 57. No, or the answer could not be read: 59, and Settings offers the code later while it may still be used.
57. "Did a friend invite you?" While `invitation_reward` gives the person typing a code a flower, a line says what the code earns them, and their friend when the friend earns too, once their profile is complete. Under it the field "Invitation code", showing the code's shape while it is empty, "Use the code" and "Skip". A code that came to the phone by a friend's link, or on an Android phone with the install, is already in the field, unless the person typed first ([Inviting a friend](invitations.md), steps 21 and 25).
58. The person types the code, or leaves the one already in the field, and chooses "Use the code": a code that works says "Invitation code accepted." with "Continue", and one that does not is said in words. Or they choose "Skip". Either way the code is done with for this walk: see [Inviting a friend](invitations.md).
59. On to part 4, from step 60.

## Part 4: after the bank: the photos going up, anything still open, and Profile ready

```mermaid
flowchart TB
  accTitle: Onboarding, part 4: after the bank, the photos going up, anything still open, and Profile ready
  accDescr: The photos picked before the bank are uploaded through the API in the order they were put in, each with its caption, behind whatever the person reads. A photo the API did not take is offered again. What the person answered before the bank is not asked again, saved or not. Any other question still open is asked and stored at once, and one that does not save can be left without an answer. A walk that asked something besides the terms and left nothing missing ends on Profile ready, then home. With something missing home opens at once and says what.
  subgraph person["The person"]
    s64["Chooses Try again, or Continue"]
    s67["Answers and chooses Continue; once it did not save, Continue without this too"]
    s71["Adds photos and chooses Continue; once one did not go up, Continue without this too"]
    s75["Answers three or more, chooses Continue; once it did not save, Continue without this too"]
    s78["Chooses Continue"]
    s80(["Leaves the app midway"])
  end
  subgraph app["The app"]
    s60["Sends the photos from the phone up, one after another, each with its caption"]
    s62{"All up when the walk gets here?"}
    s65{"A question open that the person has not answered or passed?"}
    s63["Saving your photos: which one is going, or how many could not be saved"]
    s66["Asks it under its question, with no number"]
    s69{"Two photos that count, or photos dealt with already?"}
    s70["The photos screen: Two photos of you"]
    s73{"Three questions answered, or passed?"}
    s74["Questions: a few of the whole list at a time"]
    s76{"Nothing missing, and did this walk ask something besides the terms?"}
    s77["Profile ready!"]
    s79(["Home, which says what is missing: see People on Kumpa"])
    s81(["Opened again: home for whoever came through, else the first thing still open"])
  end
  subgraph api["The API"]
    s61["Takes each photo through its pipeline and the automatic check, and keeps its caption"]
    s68["Stores the answer"]
    s72["Counts the photos the check has not refused"]
  end
  s60 --> s61
  s61 --> s62
  s62 -->|"no"| s63
  s62 -->|"yes"| s65
  s63 --> s64
  s64 -->|"Try again"| s60
  s64 -->|"Continue"| s65
  s65 -->|"yes"| s66
  s65 -->|"no"| s69
  s66 --> s67
  s67 --> s68
  s68 --> s65
  s69 -->|"no"| s70
  s69 -->|"yes"| s73
  s70 --> s71
  s71 --> s72
  s72 --> s69
  s73 -->|"no"| s74
  s73 -->|"yes"| s76
  s74 --> s75
  s75 --> s68
  s76 -->|"yes"| s77
  s76 -->|"no"| s79
  s77 --> s78
  s78 --> s79
  s80 --> s81
```

### Steps

60. The photos the sign-in brought from the phone start going up as soon as the terms and the privacy notice are the account's, one after another in the order the person put them in, which is the card's, behind whatever the person is reading in part 3. Only an account that lacks photos takes them, as with every other answer; for one that has its photos, the files are removed at the save and nothing is sent, also where onboarding never opens because nothing is missing. A recording goes up beside them, for an account that has none, waited for by nothing and said nowhere ([The voice answer](voice.md), step 11). They are one person's: once the session that brought them is over, no more of them goes up, and their files are left on the phone, which may hold the next person's by then (#880).
61. The API takes each through its pipeline and the automatic check, as every photo ([Photos](photos.md)): nothing reaches the bucket by another way. A caption picked with a photo is saved right after it; one that does not save holds nothing up and is not said, and the photos screen offers it as for any photo.
62. When the walk gets here, are all of them up? Yes: their files are removed from the phone, and 65. No, some are still going or the API did not take one: 63.
63. "Saving your photos": while they go, "Photo 2 of 4", said as it changes. When some did not go up, "One photo couldn’t be saved." or how many, with "Try again" and "Continue".
64. "Try again" sends those once more: 60. "Continue" removes their files and goes on: 65. No photos screen follows: home says that photos are missing, and the profile takes new ones.
65. Is one of the questions of part 1 still open, and is it to be asked? What the person answered before the bank is not, saved or not (#922). An answer that did not get through is kept in the app's memory and sent again by itself, after three seconds, then fifteen, a minute, and every five minutes, whatever screen is open, until it is saved, the person logs out or the app is closed; each try fills only what the account still lacks. One the API refuses for good, such as a postal code it no longer has, is dropped. Nor is a question asked that the person went on without. One is asked when the person signed in with no answers on the phone, the app was closed before the answers were saved, a wording of the sensitive-answers consent changed, the consent was withdrawn, or the home's place is one the list no longer knows. The name, the gender, the height, the home, the education level, the languages, whom one seeks, the ages or what one is here for, in that order: 66. None: 69.
66. Onboarding asks it in part 1's words, under its question and with no step number. After a non-binary gender the label is offered once. On whom one seeks the switch stays on once turned on; when the app carries an older wording of the consent than the API, the card says "This text has a newer version than the one built into this app. Update the app to continue." and "Update the app" in place of the switch, with "Continue without this" and "Other options" (step 48) under it; after a new wording, the choice starts from the answer stored before. The ages start a few years either side of the person's own age, which the bank has now given, inside the bounds, and are asked only while no window is stored. The home is asked with what the card shows of it, as in step 11, and one "Continue" stores both. A phone with an older postal list can still offer a code the API no longer has: "We can't find that code. Choose the nearest area from the list.", and nothing is kept.
67. The person answers as before the bank and chooses "Continue", which stores the answer at once. If it does not save, the screen says so and "Continue without this" stands under Continue: on to the next question, with what was typed here gone. A profile that cannot be read shows why, over "Try again" and the same way on.
68. The name, the height, the education, the languages, what one is here for and the answered questions are saved on the profile; the gender is stored as declared, nothing from the bank informing it, and onboarding asks it only while none is stored, so the wait of `change_cadence_days` between two changes of gender never applies here (a later change is the profile's: see [Profile](profile.md)). The API records the sensitive-answers consent as soon as its switch is turned on, and stores whom the person seeks, a filter that holds both ways, only while the consent of the current wording stands, read under the same lock a withdrawal takes: without it, "This field needs your explicit consent first.", nothing is stored, and the switch can be turned on again. The age window is a filter that holds both ways. For the home the API keeps a place of at least `home_min_inhabitants` people: the postal area if it has that many, else its municipality, else the nearest municipality that has them; the digits of an area too small to keep are looked up and gone. Whether the card shows the area is stored with it. Then 65.
69. Does the person have two photos the check has not refused? One waiting for the check or for a moderator counts, a refused one does not, nor does one the person hides. Yes: 73. No, but photos were picked before the bank, or the phone could not open them there (step 28), or the person went on without them after it: 73 too, and home says what is missing. No, and none of these: 70.
70. The photos step is the photos screen itself: "Two photos of you", "A photo that shows your face helps people notice your profile.", the grid of photos, "Add a photo" and "Continue". Once the photos could not be read or one did not go up, "Continue without this" stands under it too, while two do not count. A photo the check refused is no such failure: another takes its place.
71. The person adds photos from the phone, several at once if they like, as on the photos screen of the profile (see [Photos](photos.md)), and chooses "Continue", which opens once enough photos count.
72. Continue reads the photos and the open steps again. A photo refused meanwhile keeps the step, and its tile says why: 69. The card and matching wait for the photos' approval.
73. Has the person answered three questions, before the bank or since, or gone on without them? Yes: 76. No, as when the profile is from before they were asked: 74.
74. "Questions", in step 30's words and with the same few at a time, under its question and with no number.
75. The person answers three to six and chooses "Continue", which opens at three: 68.
76. Nothing is left to ask. Is something still missing? Then 79 at once, with no "Profile ready!", and the phone remembers that this person came through, for as long as they are signed in (step 43). Nothing missing, and this walk asked something besides the terms and the privacy notice: 77. Nothing missing, and the person came here with nothing open, or only agreed to a new version: 79.
77. "Profile ready!", "Nicely done. That was the hard part.", the person's own first photo in a circle, and "Continue", the one way on. It promises nothing about who will see the profile or when, which home's matching card says. With reduce motion on it stands as it ends.
78. The person chooses "Continue".
79. Home, with nothing between: see [People on Kumpa](people-on-kuutti.md). With something missing its matching card says what, over "Your profile", where all of it can be given ([Profile](profile.md)). Until then the card is shown to nobody and the person is shown nobody. The questions that can wait and the rest of the profile are in the profile: see [Profile](profile.md).
80. The person closes the app, or leaves it, midway.
81. When they open it again, home asks where onboarding stands (step 41) and opens for whoever came through before (step 43). For anybody else onboarding opens at the first thing still open; nothing saved is asked again. Each answer after the bank was stored with its Continue, the sensitive-answers consent with its switch, the home with its tap, each photo as it went up. What lived only in the app's memory is gone: answers from before the bank that were not saved yet, which are asked here, or listed on home for whoever had come through; photos from the phone that were not up yet, whose files the app removes as it opens, so the photos screen asks for them; a choice not yet continued; "Identity verified" and a friend's code, which are a first walk's alone (Settings offers the code while it may still be used); and the label's offer after non-binary.

## Open

- How many photos close the photos step (steps 28 and 69). The code asks for two that the check has not refused ([profile.ts](../../packages/schema/src/profile.ts), read in [onboarding.ts](../../apps/api/src/identity/onboarding.ts) and in [PhotosScreen.tsx](../../apps/mobile/src/features/media/PhotosScreen.tsx)), the step's title is "Two photos of you", [ADR-009](../adr/009-profile-and-card.md) §4 has said two since 2026-10-05 (#56), and ADR-010's History of 2026-11-04 speaks of two. [ADR-010](../adr/010-onboarding-and-consents.md) §10 still says three photos, and so do the spec's scenario in [onboarding.feature](../../features/identity/onboarding.feature) and the opening comment of the Maestro flow [onboarding.yaml](../../apps/mobile/e2e/flows/onboarding.yaml); the scenario and the flow add three and pass either way. The register notes it under [Found on the way](../decisions.md#found-on-the-way).

## Where it lives

- Screens: [onboarding.tsx](../../apps/mobile/app/onboarding.tsx); in the identity feature [OnboardingScreen.tsx](../../apps/mobile/src/features/identity/onboarding/OnboardingScreen.tsx) (the steps and their order), [ProfileReady.tsx](../../apps/mobile/src/features/identity/onboarding/ProfileReady.tsx) (Profile ready!), [useOnboarding.ts](../../apps/mobile/src/features/identity/onboarding/useOnboarding.ts), [useOnboardingGate.ts](../../apps/mobile/src/features/identity/onboarding/useOnboardingGate.ts) (home sends an unfinished account here), [let-in.ts](../../apps/mobile/src/features/identity/onboarding/let-in.ts) (the mark that somebody came through with something missing), [client.ts](../../apps/mobile/src/features/identity/onboarding/client.ts), the welcome step's [TermsOfUse.tsx](../../apps/mobile/src/features/identity/TermsOfUse.tsx) and [agreements.ts](../../apps/mobile/src/features/identity/agreements.ts); the screens before the bank in [Walk.tsx](../../apps/mobile/src/features/identity/walk/Walk.tsx), their order in [steps.ts](../../apps/mobile/src/features/identity/walk/steps.ts), the consent's card [SensitiveConsent.tsx](../../apps/mobile/src/features/identity/SensitiveConsent.tsx), the answers and the photos held by [held-answers.ts](../../apps/mobile/src/features/identity/held-answers.ts) and saved after the bank by [save-held.ts](../../apps/mobile/src/features/identity/onboarding/save-held.ts); a question's [FieldEditor.tsx](../../apps/mobile/src/features/profile/FieldEditor.tsx), the ages' [AgeWindowPicker.tsx](../../apps/mobile/src/features/profile/seek/AgeWindowPicker.tsx) and the photos picked before the bank in [PickedPhotos.tsx](../../apps/mobile/src/features/media/PickedPhotos.tsx); the questions' [PromptsEditor.tsx](../../apps/mobile/src/features/profile/PromptsEditor.tsx), their order in [prompt-deck.ts](../../apps/mobile/src/features/profile/prompt-deck.ts); the code step's [InvitationStep.tsx](../../apps/mobile/src/features/rewards/InvitationStep.tsx) and [RedeemInvitation.tsx](../../apps/mobile/src/features/rewards/RedeemInvitation.tsx); the home's [PlaceEditor.tsx](../../apps/mobile/src/features/profile/PlaceEditor.tsx); the photos step [PhotosScreen.tsx](../../apps/mobile/src/features/media/PhotosScreen.tsx)
- API: `GET /onboarding`, `PUT /account/gender` and `POST /consents` in the identity slice's [onboarding-routes.ts](../../apps/api/src/identity/onboarding-routes.ts), with [onboarding.ts](../../apps/api/src/identity/onboarding.ts) (the open steps, activation); `PUT /preferences` in the matching slice's [routes.ts](../../apps/api/src/matching/routes.ts), with [preferences.ts](../../apps/api/src/matching/preferences.ts) (whom one seeks with its consent, the ages); `PUT /account/home` in the pond slice's [routes.ts](../../apps/api/src/pond/routes.ts), with [home.ts](../../apps/api/src/pond/home.ts) and the contract's [places.ts](../../packages/schema/src/places.ts), which the phone reads too (the place kept, the town); `PUT /profile` in the profile slice's [routes.ts](../../apps/api/src/profile/routes.ts); `GET /invitations` and `POST /invitations/redeem` in the rewards slice's [routes.ts](../../apps/api/src/rewards/routes.ts) with [invitations.ts](../../apps/api/src/rewards/invitations.ts); the steps, activation's six and the age bounds in [packages/schema/src/onboarding.ts](../../packages/schema/src/onboarding.ts), the photos, the answers and the questions a card needs in [packages/schema/src/profile.ts](../../packages/schema/src/profile.ts); what a typed text may not carry in [packages/schema/src/plain-text.ts](../../packages/schema/src/plain-text.ts)
- Spec: [onboarding.feature](../../features/identity/onboarding.feature), [preferences.feature](../../features/matching/preferences.feature), [home.feature](../../features/pond/home.feature)
- Maestro: [onboarding.yaml](../../apps/mobile/e2e/flows/onboarding.yaml) (the whole walk, the questions before the bank in three languages, closed and resumed), [age-window-bounds.yaml](../../apps/mobile/e2e/flows/age-window-bounds.yaml), [identity-label-on-card.yaml](../../apps/mobile/e2e/flows/identity-label-on-card.yaml), [terms-asked-again.yaml](../../apps/mobile/e2e/flows/terms-asked-again.yaml), [sensitive-answers-withdrawal.yaml](../../apps/mobile/e2e/flows/sensitive-answers-withdrawal.yaml); the shared step [welcome-step.yaml](../../apps/mobile/e2e/common/welcome-step.yaml)
- ADRs: [ADR-010](../adr/010-onboarding-and-consents.md) §4 (a consent bound to its version), §6 (activation), §10 (the field sheet's steps), §13 (whom one seeks saved on its own), §15 (the consents before the bank, the welcome step as the fallback), §16 (whom one seeks refused without the consent), §22 (the questions before the bank held on the phone, their save, the words a one-time offer), §23 (everything before the bank, thirty days, the photos), §24 (the order in four parts, what cannot be passed); [ADR-090](../adr/090-a-photo-is-checked-before-the-bank.md) (a photo checked before the bank); [ADR-019](../adr/019-profile-fields-and-roles.md) §1 (the label) and §4 (the sensitive-answers consent); [ADR-060](../adr/060-no-waiting-at-the-pond.md) §9 (no wait on whom one seeks, gender's stays); [ADR-061](../adr/061-one-home-no-ponds.md) §1 to §4 (the home, the place kept, what the card shows, the list of places); [ADR-044](../adr/044-invitations.md) §6 and §12 and [ADR-074](../adr/074-the-links-the-app-takes.md) §4 (a friend's code, and one that came by a link); [ADR-009](../adr/009-profile-and-card.md) §3 and §4 (the questions, and what a card needs)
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
- 2026-12-28 (#891 and the designers' notes): the walk stands in four parts, "About you 1 of 6", "Looking for 1 of 4", "More about you 1 of 7" and "Photos and words 1 of 3", oneself first, then the people one looks for, the photos and the questions last. The height, the education level, a language and three answered questions join what a card is not shown without, so none of them can be passed; the relationship structure still can. The height is a wheel in centimetres, "How tall are you?"; what the card shows of the home is asked with the postal code, before the bank; the questions are a hundred, ten at a time, three to six to answer; the ready lines, the choice of a main photo and every search go; long lists show ten and "Show more"; the hobbies stand in seven groups; "Continue" is the width of the screen and says how many are answered only where a screen asks several questions. The offer is made before the bank alone, "Tell a little more?".
- 2026-12-28 (#802, #891): a way to reach the person is said under the field while it is typed, no longer after "Continue", which waits until it is gone; "Add a question" stands over the answers, the newest of them first; and "Identity verified" confirms an adult "At least age-wise."
- 2026-12-28 (#861): a photo picked before the bank can have its caption there, under the picture in the same frame, held with it and saved right after it goes up.
- 2026-12-28 (#898, #900): photos picked before the bank stay on the phone until they are up, though onboarding opens before the sign-in is through; and on Android too the answers held before the bank are in no backup of the phone.
- 2026-12-29 (the designers' "Let them hear you"): "Photos and words" has a fourth screen, a question answered aloud, between the questions and the few words, for whoever took the offer.
- 2026-12-29 (#911): when the terms or the privacy notice change, the version before counts for up to thirty days more, so an app that cannot be updated yet is not stopped at "Update the app to continue".
- 2026-12-29 (#911): the terms and the privacy notice are the newest on the website whatever the app's age, so a new version asks everybody to agree once and nobody to update; whoever does not agree can log out, take their data or delete the account from there; and agreeing again leads home without "Profile ready!".
- 2026-12-29 (#861): the smoking question says that people who filter by smoking may not see whoever skips it.
- 2026-12-29 (#922): an answer that does not save after the bank keeps nobody out: the phone keeps it and tries again by itself, a question that fails to save can be passed with "Continue without this", so can photos the phone cannot open, and home opens and says what is missing. Before, each was asked again until it saved.
- 2026-12-31 (#960): the sensitive-answers consent lists the three answers with what the profile shows of each, says that others can filter by religion, and everybody is asked again; "Show on my card" starts unticked for a religion and the parties; the height is always on the card; the relationship structure has four answers; and a university abroad can be named.
- 2026-12-31 (#959): a photo picked before the bank can be cut and turned, and its three buttons are icons on the picture; the lines on a face, on dragging and on the count go. Once the privacy notice names it, each photo is checked by the API as it is picked and one that cannot be used says so at once; until then the check is off.
