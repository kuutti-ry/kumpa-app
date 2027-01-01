# Onboarding

<!-- draws
apps/mobile/app/onboarding.tsx
apps/mobile/src/features/identity/walk/
apps/mobile/src/features/identity/after/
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
packages/schema/src/schools.ts
packages/schema/src/plain-text.ts
packages/schema/src/places.ts
-->

What a person is asked on their way into Kumpa. Before the bank comes what everybody has to answer: about themselves the name for their card, their gender, height, home, education, languages, kids and smoking; then whom they look for and what they are here for; then two photos and three answered questions. All of it is held on the phone, and the bank login saves it into the new account. After the bank the app says that the identity is verified, takes a friend's code, and asks a new account twelve more screens of questions, each of which can be skipped, while the photos go up. Everyone with a new account goes through it, and a person whose terms changed, or who took back the consent for whom they seek, comes back to the part that is open again.

## Part 1: before the bank, about you

```mermaid
flowchart TB
  accTitle: Onboarding, part 1: before the bank, about you
  accDescr: The first counted part of the walk before any login, About you, 1 to 8 of 8. It asks the name for the card, the gender, the height, the home with what the card shows of it, the education level with the schools, the languages, having and wanting kids, and smoking with other nicotine. Somebody non-binary is asked for the gender in more detail as well, on a screen of its own which is the only one with Skip, and has nine. Each screen's answers stay on the phone, sent nowhere, until the bank login saves them. Then part 2, whom one looks for.
  subgraph person["The person"]
    s2["Types the name for the card, chooses Continue"]
    s5["Chooses Woman, Man or Non-binary, then Continue"]
    s8["Picks all the words that fit and Continue, or Skip"]
    s10["Turns the wheel to their height, chooses Continue"]
    s12["Types the postal code, taps their area, chooses the town or the area for the card, then Continue"]
    s14["Picks a level, and schools and guilds if they like, chooses Continue"]
    s16["Picks one language or more, chooses Continue"]
    s18["Answers both, chooses Continue"]
    s20["Answers the first, the second if they like, chooses Continue"]
  end
  subgraph app["The app"]
    s1["What should we call you?, About you 1 of 8"]
    s3["Holds each screen's answers on this phone alone, sent nowhere"]
    s4["How do you describe yourself?, 2 of 8"]
    s6{"Non-binary?"}
    s7["Would you like to describe your gender in more detail?, 3 of 9"]
    s9["How tall are you?, 3 of 8: a wheel in centimetres"]
    s11["Where do you live?, 4 of 8: a postal code field, the areas it matches, what the card shows"]
    s13["Education, 5 of 8: the level, then the schools that go with it and their guilds"]
    s15["Which languages do you speak?, 6 of 8"]
    s17["Kids, 7 of 8: having them, and wanting them"]
    s19["Smoking and nicotine, 8 of 8"]
    s21(["Part 2: whom you look for, the photos and the questions"])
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

1. The person chose "Get started" on the first screen of [Signing in](sign-in.md) (steps 2 and 3), and nobody has signed in yet. "What should we call you?", and under it "Write your first name or a nickname."; "Name on your card" stands over the field, which is never filled in from the bank; "Always on your card". Every question in onboarding has such a line, which says how to fill in the answer; where a screen asks several questions each has its own. Over each screen stands its place in the part of the walk it is in, here "About you 1 of 8", over a row of dots of which the one the person is on is drawn wide, with a button, "Back", beside it to the question before, and from the first one to the first screen. What was changed on a screen and not continued from is gone with Back. The way on is always "Continue", over the width of the screen; a screen that needs several answers says over it how many are given. Everything asked before the bank has to be answered, but for what steps 7, 13, 19 and 29 name.
2. The person types a name and chooses "Continue", which opens once the field has something in it. An e-mail address, a link, a phone number or a social media handle in the name is refused in words under the field as soon as it is typed, as in every text typed on these screens, and "Continue" waits until it is gone: after the bank there is no screen left to say it on.
3. Each screen's answers are held as its button leaves it, with the screen to go on from, in this phone's keychain or keystore alone: readable while the phone is unlocked, never on another phone or in a backup, and never sent, logged or reported before the bank login saves them. They are kept for thirty days after the last answer, each answer moving the thirty days on. They also go when a store's reviewer turns the phone to the test environment, or back ([Signing in](sign-in.md), steps 43 and 47). The sensitive-answers consent is never kept there: the app holds it in memory, for whoever is at the phone.
4. "How do you describe yourself?": "Pick the one that fits you best." Woman, Man or Non-binary, each with a circle before it, since one answer stands; "Always on your card". "About you 2 of 8".
5. The person chooses one and "Continue".
6. Non-binary: 7. Otherwise: 9.
7. "Would you like to describe your gender in more detail?": "Pick all that fit, or skip this." Nine rows the width of the screen, each with a box, since several can stand: words such as Agender and Genderfluid, "Something else", which no card says, and "Just non-binary", which stands alone and clears the rest. "Show on my card", ticked, over the button. It is a step of its own, "About you 3 of 9", so that the part has nine for this person and every later number is one higher.
8. The person picks the words and "Continue", which opens once one is picked, or chooses "Skip", which holds none. A gender changed away from non-binary drops the words held with it.
9. "How tall are you?": "In centimetres, without shoes." A wheel of whole centimetres, the one it stands at between two lines and its neighbours paler above and below, starting at an everyday height; "Always on your card" over the button. With "Show under photos" on in Settings' photo descriptions, or a screen reader running, the number stands between a minus and a plus in the wheel's place. "About you 3 of 8".
10. The person turns the wheel and chooses "Continue", which takes the height it stands at.
11. "Where do you live?": "Type your postal code, then pick what others see: your town or your area." A field, "Postal code", showing "For example 00530" while it is empty, which never opens the keyboard by itself, and under it the areas whose codes start with the digits typed, from the phone's own list, each with its code and its name. Digits that no code starts with are said at once, "We can't find that code. Choose the nearest area from the list.", with the nearest areas to choose from. Once an area is chosen the same screen says what the card will show, "On your card:" and the town, and where the kept place has an area of its own, "What should your card show?" with the town, chosen, and the area. The town is the kept place's own municipality when it has at least `home_town_min_inhabitants` people, else the nearest one that has; the phone works it out from the table it carries, at the numbers the rules began with. "About you 4 of 8".
12. The person types the postal code, taps their area, may choose the area in the town's place, and chooses "Continue", which holds the five digits and that choice.
13. "Education". First "Education level", starred, with "Needed before your card can be shown" in words over the button: "Pick the highest one you have finished or are studying for.", five levels with a circle before each. Its "Show on my card" starts unticked, so a card says the level only for whoever ticks it; the other answers of this part start ticked. Once a level is given, "School": "Add every school you study at or have studied at.", with a box before each. The schools that give the level come first, and the rest stand under "Other schools", closed: after upper secondary or vocational school the vocational schools first, with "Another vocational school" last; after a bachelor's or a master's degree the universities and the universities of applied sciences, the ones with the most students first and "University abroad" the tenth; after a doctorate the universities that give one. A list shows ten, and "Show more" brings the next. Comprehensive school asks for no school, and takes back one picked before it. "University abroad" has a field under it, "Name of the university abroad": "Write its full name, for example University of Tartu." A school with guilds brings "Guild or student association": "Pick every one you belong to, now or before." "About you 5 of 8".
14. The person picks a level and "Continue", which opens once one is picked; the schools and the guilds nobody has to answer. The name of a school abroad that carries a way to reach the person is refused as in step 2.
15. "Which languages do you speak?": "Pick every language you could hold a conversation in." A box before each, the ones most spoken in Finland first, and "Show more" for the next. "About you 6 of 8".
16. The person picks one or more and "Continue", which opens with the first.
17. "Kids", two questions. "Kids": "Pick the one that is true for you now." No kids, kids who live with the person, kids who do not, or "Prefer not to say". "Kids in the future": "Pick what you think today. You can change it later." Somebody who has kids reads "Want more" and "No more". "1 of 2 answered" over the button counts them. "Prefer not to say" is an answer here, and its place for "Show on my card" says what it does: "“Prefer not to say” isn’t on your card. In other people’s filters it counts as having kids." "About you 7 of 8".
18. The person answers both and chooses "Continue", which opens once both are given.
19. "Smoking and nicotine", two questions. "Smoking": "Pick the one closest to you. Vapes, snus and pouches come next.", six answers with a circle, "Prefer not to say" last, which counts as smoking in other people's filters and says so in the same way. "Other nicotine": "Pick everything you use." Vaping, Snus, Nicotine pouches, or "None of these", which stands alone. "About you 8 of 8".
20. The person answers the first and chooses "Continue", which opens once it is given; the second nobody has to answer.
21. On to part 2, from step 22.

## Part 2: before the bank, whom you look for, the photos and the questions

```mermaid
flowchart TB
  accTitle: Onboarding, part 2: before the bank, whom you look for, the photos and the questions
  accDescr: A screen with a picture stands before each of the two parts and after the last, asks nothing and has no number. Looking for, 1 and 2 of 2, asks whom one seeks, with the sensitive-answers consent on the same screen, and what one is here for. Photos and words, 1 and 2 of 2, asks for at least two photos, each cut, turned and given a caption if the person likes, kept on the phone alone and, where the check before the bank is on, looked at by the API at once; then for three to six answered questions of a long list, shown a few at a time. Then the terms and the bank, in Signing in. Everything held is removed thirty days after the last answer.
  subgraph person["The person"]
    s24["Chooses whom, turns on I agree to Kuutti ry processing these sensitive answers, chooses Continue"]
    s26["Chooses what they are here for, then Continue"]
    s29["Adds photos from the phone, may cut, turn or caption each or drag them into another order, chooses Continue"]
    s32["Picks questions and answers them, three to six, chooses Continue"]
    s35(["Leaves the app midway"])
  end
  subgraph app["The app"]
    s22["Nice to meet you: a picture, and what comes next"]
    s23["Who are you looking for?, Looking for 1 of 2. The Sensitive answers card follows."]
    s25["What are you here for?, 2 of 2"]
    s27["Now the fun part: a picture, and what comes next"]
    s28["Your photos, Photos and words 1 of 2"]
    s30["Makes each picked photo smaller, asks the API whether it can be used where that check is on, and keeps it as a file of its own on this phone, its caption with the answers; the API keeps nothing"]
    s31["Questions, 2 of 2: a few of the whole list at a time, in an order this phone drew"]
    s33["That’s your profile: a picture, and what comes next"]
    s34(["Accept terms of use, then the bank: see Signing in"])
    s36{"Opened again within thirty days of the last answer?"}
    s37(["The first screen offers Continue where you left off and Start over: see Signing in"])
    s38(["Answers and photos removed; the first screen offers Get started"])
  end
  s22 --> s23
  s23 --> s24
  s24 --> s25
  s25 --> s26
  s26 --> s27
  s27 --> s28
  s28 --> s29
  s29 --> s30
  s30 --> s31
  s31 --> s32
  s32 --> s33
  s33 --> s34
  s35 --> s36
  s36 -->|"yes"| s37
  s36 -->|"no"| s38
```

### Steps

22. "Nice to meet you": "Next, who you’d like to meet." A screen between two parts: a picture, a title, a line and "Continue". It asks nothing and has no number, and Back from the screen after it goes past it, to the last question. The pictures are the designer's to draw; until then a dashed frame says what each will be about. A screen reader hears the title and the line, not the picture.
23. "Who are you looking for?": "Choose who you want to meet. You can pick more than one." Women, Men, Non-binary people, or Anyone, each with a box before it, since several can stand. Below, the "Sensitive answers" card (in English when the app is in Swedish): its summary, which lists the three answers, each in bold with an open or a crossed eye and what the profile shows of it ("Never shown on your profile" for whom one seeks, "You choose if they’re shown" for the parties and "You choose if it’s shown" for the religion), and says that whom one seeks is used for matching and for statistics shown in the app in which no person can be identified; that the parties and the religion are used for matching whether or not they are shown, that other people can filter by them and so can the person, and that a hidden one still counts and may be guessed from that; and that taking the consent back erases the answers and the person's own filters by party and religion. Then its version as a link to the full text; in Finnish the line that the English text counts; and the switch "I agree to Kuutti ry processing these sensitive answers". Under it, "Never shown to anyone. Only used for matching." "Looking for 1 of 2": these two screens ask about the people one looks for.
24. The person chooses one or more, turns the switch on, and chooses "Continue", which opens only with both. The app holds whom they seek on the phone, and the consent's version and the language it was read in in memory alone; nothing is recorded yet. Turning the switch off takes the consent back, and the switch goes off by itself when the app leaves the screen.
25. "What are you here for?": "Pick one. You will meet people looking for the same." "Something long-term", "Something casual", "Open to either" or "A dance partner", each a row the width of the screen with its circle, and "Show on my card", ticked, over the button. Open to either covers long-term and casual; a dance partner meets dance partners only. "Looking for 2 of 2".
26. The person chooses one and "Continue", which opens once one is chosen.
27. "Now the fun part": "Your photos, and a few questions to answer in your own words." A screen as in step 22.
28. "Your photos": "Add 2 to 6 photos of you. Start with one that shows your face clearly.", with the numbers the code holds; "Photos and words 1 of 2". A place for each photo there is room for: the ones picked so far, each with three small buttons on the picture (a cross that removes it, one that cuts and turns it, a pencil for its caption, with a tick once it has one), then empty places that a tap fills as "Add a photo" does, three in a row; "Always on your card". Where photos are checked before the bank, "Each photo you add is sent to us to be checked. We don’t keep it." stands over them. The card shows them in this order. Of a picked picture the phone keeps the resized copy alone: the picker's own full-size one goes as soon as that is made.
29. The person adds photos from the phone's library, several at once if they like, may cut one to the card's shape and turn it, with no filter to choose, give one a caption, a line from the list of the photos screen or none ([Photos](photos.md), step 45), drag one to another place (a screen reader has "move earlier" and "move later" as actions of the photo), its caption with it, or remove one, and chooses "Continue", which opens once there are two. A phone that refuses the library says so: "Kumpa could not open your photos. Allow access in the phone's settings and try again." From then on, and once a picked photo could not be used or kept, "Continue without this" stands under the button while there are fewer than two: the walk goes on, and home says later that photos are missing.
30. Each picked photo is made smaller on the phone, which drops where and when it was taken, and kept as a file of the app's own until it is uploaded: nothing is uploaded before the bank. Where the check before the bank is on ([ADR-090](../adr/090-a-photo-is-checked-before-the-bank.md); off until the privacy notice names it), the app first sends the smaller copy to the API, which looks at it as at an upload, answers and keeps nothing; "Checking the photo…" says so meanwhile, and "Continue" waits. One that cannot be used is on no list: it stands over the others with the reason, such as "Not accepted. A profile photo has to show you.", and can be removed or cut and tried again. Nobody can be asked to look at it there, and it does not open "Continue without this". A photo that is cut is checked anew. A check that cannot be made lets the photo through, and after the bank every photo is checked in full. Its caption is held with the answers. The app keeps as many as its code holds. They go with the answers: after thirty days, with Start over, and once they are up.
31. "Questions": "Pick 3 to 6 questions and answer each in a sentence or two.", with the numbers the code holds; "On your card"; "Photos and words 2 of 2". A few of the questions stand as rows, in an order this phone draws once and keeps, which is told to nobody; the button in the corner, "Show other questions", brings the next ones in their place, and none comes back before all have been shown.
32. The person taps a question, which stands with a field for its answer, showing "Your answer" while empty, and "Change question" beside it, or "Remove" once there are more than three; "Add a question", which stands over the answers while there are fewer than six, shows the rows again; the newest question stands first under it and those before it go down, while the card keeps the order they were picked in. "3 of 3 answered" stands over "Continue", which opens at three. A question left without an answer is not held; an answer that carries a way to reach the person is refused as in step 2.
33. "That’s your profile": "Next, the terms and your bank ID. Everyone here has done the same." A screen as in step 22.
34. "Accept terms of use", then the bank: [Signing in](sign-in.md), step 6. Back from the terms leads to the questions. When the app was left since step 24, the consent for sensitive answers stands under the terms again, switch off: one a bank attempt carries is for that login alone. Nothing of all this is on an account until the bank login saves it, right after the exchange (Signing in, step 17): what the account already has is kept, and what did not save is kept in the app's memory and tried again by itself, asked of nobody twice (step 65).
35. The person leaves the app, or closes it, before the bank.
36. Opened again within thirty days of the last answer: 37. Later: 38.
37. The first screen offers "Continue where you left off", which opens the walk on the screen it stood on, or at the first one before it that waits for an answer and has none, and goes straight to the terms only for a walk that was walked to its end with everything the app needs still held, the two photos (unless the person went on without them, step 29) and the three answers among it; and "Start over", which removes the answers, the photos and the acceptances and opens the first question. A walk begun in an older app goes on at the first answer this one waits for and that one did not ask, such as the kids. What that app asked before the bank and this one asks after it (the ages, a religion, the parties, a recording, a few words) is asked by no screen here, stays held, and is saved with the rest.
38. The answers and the photos' files are removed as they are read, and the first screen offers "Get started" as on the first day.

## Part 3: after the bank: arriving, the terms, Identity verified and a friend's code

```mermaid
flowchart TB
  accTitle: Onboarding, part 3: after the bank, arriving, the terms, Identity verified and a friend's code
  accDescr: After the bank login has saved what the phone held, home asks the API which steps are open. Home opens when none is and no extra question is left to a new account, or for somebody who came through onboarding with something missing. Otherwise onboarding opens. The terms and the privacy notice are asked again when their acceptance is missing or a newer version is out, and whoever does not agree can log out, take their data or delete the account. Somebody who had begun the extra questions goes on with them, in part 5. On a first walk the app says that the identity is verified and offers a friend's invitation code, while the API says a code may still be used. Then part 4.
  subgraph person["The person"]
    s39(["Has just signed in with their bank, or opens home with something open"])
    s46{"Agrees?"}
    s49["Chooses Agree and continue"]
    s53["Chooses Continue"]
    s57["Types a code and chooses Use the code, or Skip"]
  end
  subgraph app["The app"]
    s40["Home asks where onboarding stands"]
    s42{"Anything open to ask this person?"}
    s43(["Home: see People on Kumpa"])
    s44["Opens onboarding at the first thing open"]
    s45{"Terms or privacy notice still to be agreed to?"}
    s48["The welcome step: Accept terms of use, and what changed for whoever agreed before"]
    s47["Other options: log out, a copy of the data, delete the account"]
    s51{"Where does the person stand?"}
    s52["Identity verified"]
    s55{"May still use a code?"}
    s56["Did a friend invite you?"]
    s58(["Part 4: the photos, and anything still open"])
    s59(["Part 5: the extra question they stood on"])
  end
  subgraph api["The API"]
    s41["Lists the open steps, and turns the account active once it has what matching needs"]
    s50["Records both for the versions the website has; the answers that waited for them are saved"]
    s54["Answers whether a friend's code may still be used, and what it earns"]
  end
  s39 --> s40
  s40 --> s41
  s41 --> s42
  s42 -->|"no"| s43
  s42 -->|"yes"| s44
  s44 --> s45
  s45 -->|"yes"| s48
  s45 -->|"no"| s51
  s48 --> s46
  s46 -->|"agrees"| s49
  s46 -->|"does not"| s47
  s47 -->|"Back"| s48
  s49 --> s50
  s50 --> s51
  s51 -->|"on a first walk"| s52
  s51 -->|"on an extra question"| s59
  s51 -->|"neither"| s58
  s52 --> s53
  s53 --> s54
  s54 --> s55
  s55 -->|"yes"| s56
  s55 -->|"no"| s58
  s56 --> s57
  s57 --> s58
```

### Steps

39. The person has just signed in with their bank, which saved what they answered before it (see [Signing in](sign-in.md), step 17), or home has come to the front while something is open: a new account has not been through the extra questions of part 5, a new version of the terms or the privacy notice came out on the website, the wording of the sensitive-answers consent changed, the person turned off "Store my sensitive answers" in Settings, which takes whom they seek with it, or the place kept as their home is one the list of places no longer knows.
40. Home asks the API where onboarding stands, every time it comes to the front. Until the answer is there it says "Loading…" and shows nothing that needs a finished account; an answer it cannot read keeps it closed, says why, and offers Try again.
41. The API lists the steps still open, in the order the app asks them, and the person's age from the bank's year and month of birth. On the first read that finds them all, for a newcomer this one, it turns the account active: the gender, whom one seeks with its consent, the home, and the terms and the privacy notice in force. The ages count too and are never open: every account is made with the whole range, from the lowest to the highest age Kumpa allows. The API waits for neither the kids nor smoking: the phone alone adds them, for a new account (step 65). Nothing on the screen changes as the account turns active, and home still sends the person back while anything is open; matching opens for a person only once nothing is open, their photos are approved and an admin has opened it: see [People on Kumpa](people-on-kuutti.md).
42. Nothing open: 43. Something open: 44. For a new account that is not through the extra questions something always is, whatever the API's list says. Somebody who came through onboarding with something missing (steps 78 and 88) goes to 43 as well, for as long as they are signed in on this phone, unless what is open is the terms or the privacy notice: without those home does not open. Once nothing is missing the phone forgets it, so that a step which opens again later is asked as of anybody. If the API cannot be reached at all, home cannot say anything and offers Try again, as in step 40.
43. Home: see [People on Kumpa](people-on-kuutti.md). It says what the profile still lacks, with the way there, and reads it again when an answer that was waiting on the phone has been saved.
44. The app opens onboarding at the first thing open, each screen under its question as its one heading. What is still missing is not numbered; the extra questions are. After every answer it asks the API again and shows what is next; a step already answered is passed over, so a walk left midway goes on where it stopped (steps 92 to 95). A step the API does not take says why in its own words where it has them, else "Something did not load. Try again.", and from then on "Continue without this" stands under Continue: the person goes on to the next step without the answer, and home says that it is missing (#922). The terms have no such way. Nothing under onboarding is a screen to go back to.
45. The terms or the privacy notice not agreed to in the version in force, the last one the API read from the website, which it does every five minutes: 48. Otherwise: 51.
46. Does the person agree? Yes: 49. No: 47.
47. "Other options", a link under the button, opens a screen with "Log out", "Download my data" and "Delete my account", each as Settings has it, since Settings stands behind this step (#911). "Back", and Android's back button, lead to 48.
48. The welcome step, the fallback for the acceptance normally given before the bank: the screen of [Signing in](sign-in.md) step 6, "Accept terms of use" with the terms in one line, that accounts which break them may be removed, "Read the Terms of Use" and "Read the Privacy Notice" as links to the newest texts on the website, and over Agree and continue what it accepts, without the line about keeping the answers. Whoever had agreed before reads first which text changed: "We’ve updated our Terms of Use. Please read the new version and agree to continue." It comes when a new version came out since the person agreed, when a second person signs in on a phone that remembered the first one's acceptance, or when the acceptances given before the bank did not land.
49. The person chooses "Agree and continue".
50. The API records the terms and the privacy notice, each with the version in force, which it names itself, and the language they were shown in; a consent it has already is recorded once, and the records of earlier versions stay. The phone remembers that somebody agreed on it, so its next sign-in skips the terms before the bank. Whoever was asked nothing but this goes home, with no "Profile ready!". Answers from the phone that waited for the acceptances are saved now, as the bank login would have saved them; the screen waits fifteen seconds for them at most, and what is still on its way then lands behind the next one.
51. A first walk: this sign-in brought answers from the phone, or made the account and the extra questions have not begun, or the account has never been active and this phone knows nothing of how it came to be: 52. Stood on one of the extra questions when the app was closed: 59, before anything that is missing. Neither, as an account coming back to a step that opened again: part 4, from step 60.
52. "Identity verified": "You’re confirmed as an adult. At least age-wise.", and "Your answers are saved." when the phone's answers all landed; "Bank ID checked" and "Age 18 or older", each with a tick; "Your age is always on your card".
53. The person chooses "Continue".
54. On a first walk the API answers whether this person may still use a friend's invitation code: only while their profile is not complete, they never had an account deleted, they have used no code, and they have agreed to the terms and the privacy notice in force. It also answers what a code earns, which `invitation_reward` sets.
55. Yes: 56. No, or the answer could not be read: 58, and Settings offers the code later while it may still be used.
56. "Did a friend invite you?" While `invitation_reward` gives the person typing a code a flower, a line says what the code earns them, and their friend when the friend earns too, once their profile is complete. Under it the field "Invitation code", showing the code's shape while it is empty, "Use the code" and "Skip". A code that came to the phone by a friend's link, or on an Android phone with the install, is already in the field, unless the person typed first ([Inviting a friend](invitations.md), steps 21 and 25).
57. The person types the code, or leaves the one already in the field, and chooses "Use the code": a code that works says "Invitation code accepted." with "Continue", and one that does not is said in words. Or they choose "Skip". Either way the code is done with for this walk: see [Inviting a friend](invitations.md).
58. On to part 4, from step 60.
59. On to part 5, at the screen they stood on (step 94).

## Part 4: after the bank: photos that did not go up, and anything still open

```mermaid
flowchart TB
  accTitle: Onboarding, part 4: after the bank, photos that did not go up, and anything still open
  accDescr: The photos picked before the bank are uploaded through the API in the order they were put in, each with its caption, behind whatever the person reads. A photo the API did not take is offered again. What the person answered before the bank is not asked again, saved or not. Any other question still open is asked in the order of the walk before the bank and stored at once, then the photos and the questions in one's own words, and one that does not save can be left without an answer. For somebody who answered everything before the bank this part shows nothing. Then part 5.
  subgraph person["The person"]
    s64["Chooses Try again, or Continue"]
    s67["Answers and chooses Continue; once it did not save, Continue without this too"]
    s71["Adds photos and chooses Continue; once one did not go up, Continue without this too"]
    s75["Answers three or more, chooses Continue; once it did not save, Continue without this too"]
  end
  subgraph app["The app"]
    s60["Sends the photos from the phone up, one after another, each with its caption"]
    s62{"A photo that did not go up, or one to wait for?"}
    s63["Saving your photos: which one is going, or how many could not be saved"]
    s65{"A question open that the person has not answered or passed?"}
    s66["Asks it under its question, with no number"]
    s69{"Two photos that count, or photos dealt with already?"}
    s70["The photos screen: Your photos"]
    s73{"Three questions answered, or passed?"}
    s74["Questions: a few of the whole list at a time"]
    s76(["Part 5: the extra questions, and Profile ready"])
  end
  subgraph api["The API"]
    s61["Takes each photo through its pipeline and the automatic check, and keeps its caption"]
    s68["Stores the answer"]
    s72["Counts the photos the check has not refused"]
  end
  s60 --> s61
  s61 --> s62
  s62 -->|"yes"| s63
  s62 -->|"no"| s65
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
```

### Steps

60. The photos the sign-in brought from the phone start going up as soon as the terms and the privacy notice are the account's, one after another in the order the person put them in, which is the card's, behind whatever the person is reading in part 3. Only an account that lacks photos takes them, as with every other answer; for one that has its photos, the files are removed at the save and nothing is sent, also where onboarding never opens because nothing is missing. They are one person's: once the session that brought them is over, no more of them goes up, and their files are left on the phone, which may hold the next person's by then (#880). A recording held by an app from before the voice answer moved behind the bank goes up beside them, for an account that has none, waited for by nothing and said nowhere.
61. The API takes each through its pipeline and the automatic check, as every photo ([Photos](photos.md)): nothing reaches the bucket by another way. A caption picked with a photo is saved right after it; one that does not save holds nothing up and is not said, and the photos screen offers it as for any photo. Once all are up their files are removed from the phone.
62. Has the API not taken one of them? Yes: 63. Are some still going? For a new account the extra questions come meanwhile, and the photos are asked about again after them (step 86): 65. For anybody else there is nothing to do but wait: 63. All up, or none to send: 65.
63. "Saving your photos": while they go, "Photo 2 of 4", said as it changes. When some did not go up, "One photo couldn’t be saved." or how many, with "Try again" and "Continue".
64. "Try again" sends those once more: 60. "Continue" removes their files and goes on: 65. No photos screen follows: home says that photos are missing, and the profile takes new ones.
65. Is one of the questions of parts 1 and 2 still open, and is it to be asked? What the person answered before the bank is not, saved or not (#922). An answer that did not get through is kept in the app's memory and sent again by itself, after three seconds, then fifteen, a minute, and every five minutes, whatever screen is open, until it is saved, the person logs out or the app is closed; each try fills only what the account still lacks. One the API refuses for good, such as a postal code it no longer has, is dropped. Nor is a question asked that the person went on without, nor anything of somebody who came through before (step 42). One is asked when the person signed in with no answers on the phone, the app was closed before the answers were saved, a wording of the sensitive-answers consent changed, the consent was withdrawn, or the home's place is one the list no longer knows. The name, the gender, the height, the home, the education level, the languages, the kids and smoking (these two of a new account alone), whom one seeks or what one is here for, in that order: 66. None: 69.
66. Onboarding asks it in the words of parts 1 and 2, the line under it included, and with no step number. After a non-binary gender the gender in more detail is offered once, with "Skip". On whom one seeks the switch stays on once turned on; when the app carries an older wording of the consent than the API, the card says "This text has a newer version than the one built into this app. Update the app to continue." and "Update the app" in place of the switch, with "Continue without this" and "Other options" (step 47) under it; after a new wording, the choice starts from the answer stored before. The home is asked with what the card shows of it, as in step 11, and one "Continue" stores both. A phone with an older postal list can still offer a code the API no longer has: "We can't find that code. Choose the nearest area from the list.", and nothing is kept.
67. The person answers as before the bank and chooses "Continue", which stores the answer at once. If it does not save, the screen says so and "Continue without this" stands under Continue: on to the next question, with what was typed here gone. A profile that cannot be read shows why, over "Try again" and the same way on, which then passes all of its questions at once.
68. The name, the height, the education with the schools, the languages, the kids, smoking, what one is here for and the answered questions are saved on the profile; the gender is stored as declared, nothing from the bank informing it, and onboarding asks it only while none is stored, so the wait of `change_cadence_days` between two changes of gender never applies here (a later change is the profile's: see [Profile](profile.md)). The API records the sensitive-answers consent as soon as its switch is turned on, and stores whom the person seeks, a filter that holds both ways, only while the consent of the current wording stands, read under the same lock a withdrawal takes: without it, "This field needs your explicit consent first.", nothing is stored, and the switch can be turned on again. For the home the API keeps a place of at least `home_min_inhabitants` people: the postal area if it has that many, else its municipality, else the nearest municipality that has them; the digits of an area too small to keep are looked up and gone. Whether the card shows the area is stored with it. Then 65.
69. Does the person have two photos the check has not refused? One waiting for the check or for a moderator counts, a refused one does not, nor does one the person hides. Yes: 73. No, but photos were picked before the bank, or the phone could not open them there (step 29), or the person went on without them after it: 73 too, and home says what is missing. No, and none of these: 70.
70. The photos step is the photos screen itself: "Your photos", the line of step 28, the grid of photos, "Add a photo" and "Continue". Once the photos could not be read or one did not go up, "Continue without this" stands under it too, while two do not count. A photo the check refused is no such failure: another takes its place.
71. The person adds photos from the phone, several at once if they like, as on the photos screen of the profile (see [Photos](photos.md)), and chooses "Continue", which opens once enough photos count.
72. Continue reads the photos and the open steps again. A photo refused meanwhile keeps the step, and its tile says why: 69. The card and matching wait for the photos' approval.
73. Has the person answered three questions, before the bank or since, or gone on without them? Yes: 76. No, as when the profile is from before they were asked: 74.
74. "Questions", in step 31's words and with the same few at a time, under its question and with no number.
75. The person answers three to six and chooses "Continue", which opens at three: 68.
76. Nothing that a card needs is left to ask. On to part 5, from step 77.

## Part 5: the extra questions, the photos still going up, and Profile ready

```mermaid
flowchart TB
  accTitle: Onboarding, part 5: the extra questions, the photos still going up, and Profile ready
  accDescr: A new account is asked twelve screens nobody has to answer, the ages first, each with Skip and each saved by its own Continue. An answer that does not save can be left. Anybody else passes them by. Photos still going up, or not taken, are shown next. A walk that asked something besides the terms and left nothing missing ends on Profile ready, then home; with something missing home opens at once and says what. An app closed on one of the twelve opens on the same one again.
  subgraph person["The person"]
    s79["Moves either end of the range and Continue, or Skip, which keeps the whole range"]
    s81["Answers what they like and Continue, or Skip"]
    s90["Chooses Continue"]
    s92(["Leaves the app midway"])
  end
  subgraph app["The app"]
    s77{"A new account that is not through them?"}
    s78["What age range?, Extra questions 1 of 12, a few years either side of the person's own age"]
    s80["The next one: relationship structure, voice answer, hobbies, religion, work, drinking and drugs, parties, exercise, star sign, pets, a few words"]
    s83{"Saved?"}
    s84["Says why, with Continue without this under Continue"]
    s85{"Another one left?"}
    s86{"Photos still going up, or not taken?"}
    s87["Saving your photos, as in step 63"]
    s88{"Nothing missing, and did this walk ask something besides the terms?"}
    s89["Profile ready!"]
    s91(["Home, which says what is missing: see People on Kumpa"])
    s93{"Stood on one of the twelve?"}
    s94(["Opened again: the same screen, with what was saved before it"])
    s95(["Opened again: home for whoever came through, else the first thing still open"])
  end
  subgraph api["The API"]
    s82["Saves that screen's answers"]
  end
  s77 -->|"yes"| s78
  s77 -->|"no"| s86
  s78 --> s79
  s79 -->|"Continue"| s82
  s79 -->|"Skip"| s85
  s80 --> s81
  s81 -->|"Continue"| s82
  s81 -->|"Skip"| s85
  s82 --> s83
  s83 -->|"yes"| s85
  s83 -->|"no"| s84
  s84 --> s85
  s85 -->|"yes"| s80
  s85 -->|"no"| s86
  s86 -->|"yes"| s87
  s86 -->|"no"| s88
  s87 --> s88
  s88 -->|"yes"| s89
  s88 -->|"no"| s91
  s89 --> s90
  s90 --> s91
  s92 --> s93
  s93 -->|"yes"| s94
  s93 -->|"no"| s95
```

### Steps

77. Did the sign-in on this phone make the account, and has the person not been through the extra questions? Yes: 78. No, as for somebody who signs in to an account they had: 86. What such a person has not answered is in their profile ([Profile](profile.md)).
78. "What age range?": "Set the youngest and the oldest you want to meet." "Extra questions 1 of 12", with "Skip" at the top, as on all twelve, and no "Back" on this first one. One track with two ends between the lowest and the highest age Kumpa allows, the range in figures over it, set to a few years either side of the person's own age, which the bank has now given. With photo descriptions shown or a screen reader running, as in step 9, two pairs of buttons stand in the track's place, "Youngest" and "Oldest". "Never shown to anyone. Only used for matching." From here on home asks for nothing that was missing before: the app remembers that the person came through with it, and home says what it is. The photos go on going up behind these screens.
79. The person moves either end, the youngest never past the oldest, or leaves it as it stands, and chooses "Continue", which saves the range in sight; or chooses "Skip", which keeps the whole range the account was made with.
80. The other eleven, in an order that puts first what says most to others, so that somebody who stops midway has answered that. "Relationship structure": "Pick the kind of relationship you want." "Let them hear you": one question answered aloud ([The voice answer](voice.md), part 1). "Hobbies", in seven groups, all closed at first, one open at a time, with "Something else" under them, which opens a field, "Your own hobby". "Religion". "Work": "Work status", "Field of study or work" with the switch "Hide me from people in my field", and "Job title". "Drinking and drugs": "Drinking" and "Views on drug use", both "Never on your card. Only used for matching." "Parties you could vote for". "Exercise". "Star sign". "Pets". "Anything we missed?": a field for a few words about oneself, with its count. Each question has its line on how to answer, such as "Pick all that fit you now." Each answer a card can carry has "Show on my card", ticked, but for a religion and the parties, which start off the card. A screen of several questions says how many are answered, and that all are optional. A religion and the parties are asked only under the sensitive-answers consent, so without it there are ten; somebody whose voice answer came from an older app is not asked for it again.
81. The person answers and chooses "Continue", or "Skip", which leaves the account as it was and drops what was changed on the screen; "Continue" with nothing changed goes on too. "Back", and Android's back button, go to the screen before, with what was saved there, and drop this screen's changes as well; from the first screen Android's back button leaves the app. While a save is on its way, or the microphone is open, the three wait. A hobby, a job title or words that carry a way to reach the person are refused under the field as in step 2, and "Continue" waits.
82. Each "Continue" saves its own screen: the ages, a filter that holds both ways; the recording; or the profile's answers. New terms, or a status that cannot be read, do not interrupt the screens: they come after.
83. Saved: 85. An answer of the profile that takes longer than fifteen seconds counts as on its way: it lands behind the next screen, and one that fails there goes up with that screen's "Continue". The ages and the last screen's words have no later save that would take them, so after fifteen seconds they are 84, and a recording is waited for to its end. Refused, or no answer: 84.
84. The screen says why, and "Continue" tries again. "Continue without this" goes on as "Skip" does: 85. A profile that cannot be read says so, over "Try again" and the same button, which then ends all the screens that are left.
85. Yes: 80, and the phone remembers which screen it is. No: 86, and these screens do not come back.
86. Are photos from the phone still going up, or did the API not take one? Yes: 87. No: 88.
87. "Saving your photos", as in steps 63 and 64: it goes by itself once they are up, and a photo that was not taken can be sent again or left.
88. Is something still missing? Then 91 at once, with no "Profile ready!", and the phone remembers that this person came through, for as long as they are signed in (step 42). Nothing missing, and this walk asked something besides the terms and the privacy notice: 89. Nothing missing, and the person came here with nothing open, or only agreed to a new version: 91.
89. "Profile ready!", "Nicely done. That was the hard part.", the person's own first photo in a circle, and "Continue", the one way on. It promises nothing about who will see the profile or when, which home's matching card says. With reduce motion on it stands as it ends.
90. The person chooses "Continue".
91. Home, with nothing between: see [People on Kumpa](people-on-kuutti.md). With something missing its matching card says what, over "Your profile", where all of it can be given ([Profile](profile.md)). Until then the card is shown to nobody and the person is shown nobody. What was skipped and the rest of the profile are in the profile: see [Profile](profile.md).
92. The person closes the app, or leaves it, midway.
93. When they open it again, home asks where onboarding stands (step 40). Stood on one of the twelve: 94. Otherwise: 95.
94. The same screen stands again, after the terms if a new version came out meanwhile; what the screens before it saved is saved, and a choice not yet continued is gone. Nothing that was missing before is asked. The phone keeps which screen it is and nothing of an answer, for this sign-in alone: after a log-out the questions do not come back.
95. Home opens for whoever came through before (step 42). For anybody else onboarding opens at the first thing still open; nothing saved is asked again. Each answer after the bank was stored with its Continue, the sensitive-answers consent with its switch, each photo as it went up. What lived only in the app's memory is gone: answers from before the bank that were not saved yet, which are asked here, or listed on home for whoever had come through; photos from the phone that were not up yet, whose files the app removes as it opens, so the photos screen asks for them; a choice not yet continued; and the offer after non-binary. A new account that had not reached the extra questions reads "Identity verified" and is offered a friend's code again; for anybody else Settings offers the code while it may still be used.

## Open

- How many photos close the photos step (steps 28 and 69). The code asks for two that the check has not refused ([profile.ts](../../packages/schema/src/profile.ts), read in [onboarding.ts](../../apps/api/src/identity/onboarding.ts) and in [PhotosScreen.tsx](../../apps/mobile/src/features/media/PhotosScreen.tsx)), the step says "Add 2 to 6 photos of you.", and [ADR-009](../adr/009-profile-and-card.md) §4 and [ADR-010](../adr/010-onboarding-and-consents.md) §28 say two. ADR-010 §10 still says three, and a scenario in [onboarding.feature](../../features/identity/onboarding.feature) adds three and passes either way. The register notes it under [Found on the way](../decisions.md#found-on-the-way).

## Where it lives

- Screens: [onboarding.tsx](../../apps/mobile/app/onboarding.tsx); in the identity feature [OnboardingScreen.tsx](../../apps/mobile/src/features/identity/onboarding/OnboardingScreen.tsx) (the steps and their order), [ProfileReady.tsx](../../apps/mobile/src/features/identity/onboarding/ProfileReady.tsx) (Profile ready!), [useOnboarding.ts](../../apps/mobile/src/features/identity/onboarding/useOnboarding.ts), [useOnboardingGate.ts](../../apps/mobile/src/features/identity/onboarding/useOnboardingGate.ts) (home sends an unfinished account, or a new one not through the extra questions, here), [let-in.ts](../../apps/mobile/src/features/identity/onboarding/let-in.ts) (the mark that somebody came through with something missing), [client.ts](../../apps/mobile/src/features/identity/onboarding/client.ts), the welcome step's [TermsOfUse.tsx](../../apps/mobile/src/features/identity/TermsOfUse.tsx) and [agreements.ts](../../apps/mobile/src/features/identity/agreements.ts); the screens before the bank in [Walk.tsx](../../apps/mobile/src/features/identity/walk/Walk.tsx), their order in [walk/steps.ts](../../apps/mobile/src/features/identity/walk/steps.ts), the picture screens in [Between.tsx](../../apps/mobile/src/features/identity/walk/Between.tsx); the extra questions after it in [After.tsx](../../apps/mobile/src/features/identity/after/After.tsx), their order in [after/steps.ts](../../apps/mobile/src/features/identity/after/steps.ts), where a new account stands in them in [mark.ts](../../apps/mobile/src/features/identity/after/mark.ts); the consent's card [SensitiveConsent.tsx](../../apps/mobile/src/features/identity/SensitiveConsent.tsx), the answers and the photos held by [held-answers.ts](../../apps/mobile/src/features/identity/held-answers.ts) and saved after the bank by [save-held.ts](../../apps/mobile/src/features/identity/onboarding/save-held.ts); a question's [FieldEditor.tsx](../../apps/mobile/src/features/profile/FieldEditor.tsx), the ages' [AgeWindowPicker.tsx](../../apps/mobile/src/features/profile/seek/AgeWindowPicker.tsx) and the photos picked before the bank in [PickedPhotos.tsx](../../apps/mobile/src/features/media/PickedPhotos.tsx); the questions' [PromptsEditor.tsx](../../apps/mobile/src/features/profile/PromptsEditor.tsx), their order in [question-deck.ts](../../apps/mobile/src/lib/question-deck.ts); the code step's [InvitationStep.tsx](../../apps/mobile/src/features/rewards/InvitationStep.tsx) and [RedeemInvitation.tsx](../../apps/mobile/src/features/rewards/RedeemInvitation.tsx); the home's [PlaceEditor.tsx](../../apps/mobile/src/features/profile/PlaceEditor.tsx); the photos step [PhotosScreen.tsx](../../apps/mobile/src/features/media/PhotosScreen.tsx)
- API: `GET /onboarding`, `PUT /account/gender` and `POST /consents` in the identity slice's [onboarding-routes.ts](../../apps/api/src/identity/onboarding-routes.ts), with [onboarding.ts](../../apps/api/src/identity/onboarding.ts) (the open steps, activation) and [repo.ts](../../apps/api/src/identity/repo.ts) (the account written with its ages); `PUT /preferences` in the matching slice's [routes.ts](../../apps/api/src/matching/routes.ts), with [preferences.ts](../../apps/api/src/matching/preferences.ts) (whom one seeks with its consent, the ages); `PUT /account/home` in the pond slice's [routes.ts](../../apps/api/src/pond/routes.ts), with [home.ts](../../apps/api/src/pond/home.ts) and the contract's [places.ts](../../packages/schema/src/places.ts), which the phone reads too (the place kept, the town); `PUT /profile` in the profile slice's [routes.ts](../../apps/api/src/profile/routes.ts); `GET /invitations` and `POST /invitations/redeem` in the rewards slice's [routes.ts](../../apps/api/src/rewards/routes.ts) with [invitations.ts](../../apps/api/src/rewards/invitations.ts); the steps, activation's six and the age bounds in [packages/schema/src/onboarding.ts](../../packages/schema/src/onboarding.ts), the photos, the answers and the questions a card needs in [packages/schema/src/profile.ts](../../packages/schema/src/profile.ts); the parts and their pages in [packages/schema/src/profile-fields.ts](../../packages/schema/src/profile-fields.ts) and the schools of each level in [packages/schema/src/schools.ts](../../packages/schema/src/schools.ts); what a typed text may not carry in [packages/schema/src/plain-text.ts](../../packages/schema/src/plain-text.ts)
- Spec: [onboarding.feature](../../features/identity/onboarding.feature), [preferences.feature](../../features/matching/preferences.feature), [home.feature](../../features/pond/home.feature)
- Maestro: [onboarding.yaml](../../apps/mobile/e2e/flows/onboarding.yaml) (the whole walk, the questions before the bank in three languages, closed and resumed), [age-window-bounds.yaml](../../apps/mobile/e2e/flows/age-window-bounds.yaml), [identity-label-on-card.yaml](../../apps/mobile/e2e/flows/identity-label-on-card.yaml), [terms-asked-again.yaml](../../apps/mobile/e2e/flows/terms-asked-again.yaml), [sensitive-answers-withdrawal.yaml](../../apps/mobile/e2e/flows/sensitive-answers-withdrawal.yaml); the shared step [welcome-step.yaml](../../apps/mobile/e2e/common/welcome-step.yaml)
- ADRs: [ADR-010](../adr/010-onboarding-and-consents.md) §4 (a consent bound to its version), §6 (activation), §10 (the field sheet's steps), §13 (whom one seeks saved on its own), §15 (the consents before the bank, the welcome step as the fallback), §16 (whom one seeks refused without the consent), §22 (the questions before the bank held on the phone, their save, the words a one-time offer), §23 (everything before the bank, thirty days, the photos), §24 (the height, the education, a language and the questions needed), §26 (the newest terms, and the ways out), §27 (an answer that does not save keeps nobody out), §28 (what everybody is asked before the bank, the extra questions after it, the ages from the start); [ADR-090](../adr/090-a-photo-is-checked-before-the-bank.md) (a photo checked before the bank); [ADR-086](../adr/086-the-voice-answer.md) (the voice answer); [ADR-019](../adr/019-profile-fields-and-roles.md) §1 (the gender in more detail) and §4 (the sensitive-answers consent); [ADR-060](../adr/060-no-waiting-at-the-pond.md) §9 (no wait on whom one seeks, gender's stays); [ADR-061](../adr/061-one-home-no-ponds.md) §1 to §4 (the home, the place kept, what the card shows, the list of places); [ADR-044](../adr/044-invitations.md) §6 and §12 and [ADR-074](../adr/074-the-links-the-app-takes.md) §4 (a friend's code, and one that came by a link); [ADR-009](../adr/009-profile-and-card.md) §3 and §4 (the questions, and what a card needs)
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
- 2027-01-01 (#958): only what everybody has to answer is asked before the bank: about oneself in eight screens, with the kids and smoking now among them, the gender in more detail as a step of its own with several answers, and the schools that go with the level of education; whom one looks for in two, then two photos and three questions, with a picture between the parts. The offer to tell a little more goes. After the bank a new account is asked twelve screens, "Extra questions 1 of 12", the ages first, each with "Skip" and each saved as it is answered, while the photos go up; an app closed meanwhile opens on the same one. Every account is made with the whole age range. Each question has a line on how to answer it, the level of education starts off the card, "Prefer not to say" says what it does in other people's filters, and the sensitive-answers consent says that others can filter by the parties too, so everybody is asked again.
