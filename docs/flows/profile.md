# The profile, the card and What you seek

<!-- draws
apps/mobile/app/profile/
apps/mobile/src/features/profile/ProfileScreen.tsx
apps/mobile/src/features/profile/ProfileButton.tsx
apps/mobile/src/features/profile/sections.ts
apps/mobile/src/features/profile/progress.ts
apps/mobile/src/features/profile/SectionScreen.tsx
apps/mobile/src/features/profile/FieldEditor.tsx
apps/mobile/src/features/profile/options.tsx
apps/mobile/src/features/profile/keys.ts
apps/mobile/src/features/profile/PromptsEditor.tsx
apps/mobile/src/lib/question-deck.ts
apps/mobile/src/features/profile/photos-waiting.ts
apps/mobile/src/features/profile/useSaveOnLeave.ts
apps/mobile/src/features/profile/PlaceScreen.tsx
apps/mobile/src/features/profile/gender/GenderScreen.tsx
apps/mobile/src/features/profile/CardPreviewScreen.tsx
apps/mobile/src/features/profile/ProfileCardView.tsx
apps/mobile/src/components/InSight.tsx
apps/mobile/src/features/profile/later/LaterFieldScreen.tsx
apps/mobile/src/features/profile/seek/SeekScreen.tsx
apps/mobile/src/features/profile/DealBreakerRows.tsx
apps/mobile/src/features/profile/DealBreakerFieldScreen.tsx
apps/api/src/profile/service.ts
apps/api/src/profile/card.ts
apps/api/src/pond/home.ts
apps/api/src/matching/deal-breakers.ts
apps/api/src/matching/pool.ts
packages/schema/src/profile-fields.ts
packages/schema/src/schools.ts
packages/schema/src/deal-breakers.ts
apps/api/src/profile/completeness.ts
packages/schema/src/plain-text.ts
apps/api/src/matching/preferences.ts
apps/mobile/src/features/profile/PlaceEditor.tsx
apps/mobile/src/features/profile/seek/useSeeking.ts
apps/mobile/src/features/profile/seek/SeekWhomScreen.tsx
apps/mobile/src/features/profile/seek/SeekAgesScreen.tsx
apps/mobile/src/features/profile/lacks.ts
apps/mobile/src/features/identity/GiveSensitiveConsent.tsx
-->

After onboarding, a person keeps their profile: they change its answers section by section, keep an answer off their card, set their home and their gender, look at their card as others will see it, answer the optional questions one at a time when they have a moment, and in What you seek change whom they seek, the ages, what they are here for and the deal-breakers that keep out people whose answers they cannot live with. The photos have their own flow, [Photos](photos.md), and the optional e-mail after the questions has [E-mail](email.md).

## Part 1: the profile and a section

```mermaid
flowchart TB
  accTitle: The profile and a section
  accDescr: The person opens their profile, a list in two parts, about themself and then whom they look for, in onboarding's order, with how far each row is filled. A section is its own screen with no Save button, where an answer can also be kept off the card. Going back saves what changed, and a refusal brings the section back with the reason and asks before leaving without saving.
  subgraph person["The person"]
    s1(["Opens Your profile from home"])
    s5{"What does the person open?"}
    s7["Answers or changes, and may keep an answer off the card"]
    s8["Goes back: the arrow, the swipe or the back key"]
    s14{"Keep editing or leave?"}
  end
  subgraph app["The app"]
    s2["Asks for the profile, the photos and the gender"]
    s4["Shows Your profile in two parts: what the card still needs, a row for each page of onboarding, and the later questions"]
    s6["Shows the section's questions, each with a line on how to answer it, and no Save button"]
    s9{"Anything changed?"}
    s10["Sends the changes as the section goes, over the profile as stored"]
    s13["Opens the section again with the draft and asks Leave without saving?, with the reason"]
    s15(["Photos: the photos flow"])
    s16(["Home or Gender: part 2"])
    s17(["See your card: part 3"])
    s18(["Fill in the rest when you have a moment: part 4"])
    s19(["What you seek: part 5"])
  end
  subgraph api["The API"]
    s3["Answers the profile and what the card still needs"]
    s11{"A contact detail in a text, a sensitive answer without its consent, or too few questions left?"}
    s12["Saves the profile, a hidden answer still an answer, and answers what the card still needs"]
  end
  s1 --> s2
  s2 --> s3
  s3 --> s4
  s4 --> s5
  s5 -->|"a section"| s6
  s5 -->|"Photos"| s15
  s5 -->|"Home or Gender"| s16
  s5 -->|"the eye"| s17
  s5 -->|"Fill in the rest"| s18
  s5 -->|"What you seek"| s19
  s6 --> s7
  s7 --> s8
  s8 --> s9
  s9 -->|"no"| s2
  s9 -->|"yes"| s10
  s10 --> s11
  s11 -->|"no"| s12
  s12 --> s2
  s11 -->|"yes"| s13
  s13 --> s14
  s14 -->|"keep editing"| s7
  s14 -->|"leave"| s2
```

### Steps

1. The person opens "Your profile" from their own photo at the top right of home and of the other main screens, or from the button on home while something is missing.
2. The app asks the API for the profile, for the photos to count the approved ones, and for the gender. It asks again whenever the list is back in front, so what it shows follows what was saved.
3. The API answers the profile as saved and what it still lacks before the card can be shown to anybody: a name, the gender, the height, the home, the education level, a language, whom the person seeks, what they are here for, their age window, enough approved photos in sight and enough answered questions. The kids and smoking are no part of it, though onboarding asks everybody for them, nor is a bio.
4. The app shows "Your profile". At the top, only while something is missing, "Before your card can be shown" says what; once the photos sent will be enough when their check is over, their line reads "Your photos are in review". Then rows across the whole width in two parts, a row for each page of onboarding. "About you": "Name", "Gender" with the answer, "Height", "Home" with the town or area the card shows, "Education", "Languages", "Kids", "Smoking and nicotine", "Photos", "Questions", "Interests", "Religion", "Work", "Drinking and drugs", "Politics", "Exercise", "Star sign", "Pets", "Voice answer" with the question answered or "Not recorded" ([The voice answer](voice.md)), and "About me". Then "Looking for": "What you seek" and "Relationship structure". Each has a check mark once done or says how far it is filled, "Voice answer" the mark alone, once the recording is approved. Last, only while a later question is unanswered, "Fill in the rest when you have a moment". "Name", "Gender", "Height", "Home", "Education", "Languages", "Kids", "Smoking and nicotine", "What you seek", "Photos" and "Questions" are starred as what onboarding waits for, with the footnote "Required", which a screen reader hears on each starred row. Nothing is edited on the list itself.
5. The person chooses what to open. A section, which is any row not named here: 6. "Photos": 15. "Voice answer": [its own flow](voice.md). "Home" or "Gender": 16. The eye at the top, "See your card": 17. "Fill in the rest when you have a moment": 18. "What you seek": 19.
6. The app shows the section's questions, each in a box of its own under its name and a line that says how to answer it ("Pick what you use."), never why Kumpa asks, and no Save button. Where the section's title is the question, the line stands under the title. A section that asks one thing has no star, since its row had it; in "Education" the education level is starred, in "Kids" both questions and in "Smoking and nicotine" smoking, with the footnote; a starred answer changes and does not clear. The words that say a non-binary gender in more detail are no section's: "Gender" has them (part 2). What one is here for is a section of its own, opened from What you seek (part 5). A party or a religion carries no note on its consent: Settings is the one place for it. "Show on my card" stands under an answer a card can carry, ticked at first, and unticked for a religion, the parties and the education level until the person ticks it; the height has no box and says "Always on your card".
7. The person answers or changes. A choice is a button, and tapped again it is taken back, but the last answer of a field a card needs, which changes and never clears ("Keep at least one." where several stand). A question with one answer has a circle before each choice, and one with several a box, and takes as many as apply, where an answer such as "None of them" or "None of these" stands alone and clears the others. "Height" is a wheel of centimetres, or a minus and a plus with "Show under photos" on in Settings' photo descriptions or a screen reader running. The name, the job title, a hobby and the name of a school abroad are short texts; the bio is the person's own words, with no ready line to pick. No list has a search: a long one shows its first options, the most common ones first where that is known, and "Show more" brings the next until it ends; what is chosen stays in sight.

   "Questions" says "Pick 3 to 6 questions and answer each in a sentence or two." and how many are answered. Each answer stands under its question, the newest question first; the card keeps the order they were picked in. While no more are picked than a card needs, "Change question" under it puts another question over the same words; past that, "Remove" takes the question away. "Add a question", over the answers until the most are picked, opens a few of the questions as rows, in the order this phone drew ([Onboarding](onboarding.md#part-2-before-the-bank-whom-you-look-for-the-photos-and-the-questions), step 31), and "Show other questions" in the corner brings the next ones in their place, until all have been shown.

   "Education" asks the level, then the school as onboarding does ([Onboarding](onboarding.md#part-1-before-the-bank-about-you), step 13): the schools that give the level and no others, no school after comprehensive school, a level taking back a school given before that it does not offer, and the guilds of a school that has them under its name, the University of Helsinki's under their faculties, which open one at a time, each guild by its own name in every language, with the name its members say after it in brackets where its register gives one ("Nuoret Designerit Ry (NuDe)"), and "Another guild" last. A school tapped again takes its guilds with it, and "University abroad" the name typed under it, which the card shows in place of those words. A school given before the level asked for one stays, to be taken back. Neither a school nor a guild is ever counted as missing.

   The interests, ten at most, stand in groups, all closed at first, one open at a time, a closed one saying what is chosen in it, with "Something else" under them. That one opens a field, "Your own interest", and the card shows what is typed in place of "Something else", and nothing of it while the field is empty.

   "Kids" and "Smoking and nicotine" have two questions each, and "Prefer not to say" is among the answers to "Kids" and to "Smoking". It has "Show on my card" as every other answer does, and a card says it after its question, "Kids: Prefer not to say". In other people's filters it counts as having kids, or as smoking. In "Work", "Work status" takes as many as hold of "Student", "At work", "Entrepreneur", "On parental leave", "Between jobs" and "Retired", and "Field of study or work" is one list for both.

   Under an answer a card carries stands "Show on my card", a box: unticked, it keeps the answer off the card, "Hidden from your card.", or "Hidden from your card. Still used for matching." where matching reads it; ticked again, it puts it back ("Back on your card."). "Drinking" and "Views on drug use" say "Never on your card. Only used for matching."
8. The person goes back: the arrow "Back to your profile", the edge swipe or Android's back key. Leaving is never held up.
9. The app checks whether anything in the section changed. No: 2. Yes: 10.
10. The app sends the section's changes once, as the screen goes, put over the profile as it is stored, so two sections edited one after the other each keep their own change.
11. The API checks the save. A text the person typed for the card (the name, the bio, the job title, a hobby, the name of a school abroad, an answer to a question) is refused when it carries an e-mail address, a link, a phone number or a social media handle, which come after a match; the app has said so under the field since it was typed. A party or a religion is refused without the sensitive-answers consent, which is given at the seek step of onboarding and withdrawn only in Settings. A profile with enough answered questions for a card is not saved with fewer. Refused: 13. Otherwise: 12.
12. The API saves the profile and answers it with what the card still needs; the list reads it again (2). A hidden answer is still an answer: the pool and both people's deal-breakers read it as before, and only the card leaves it out.
13. The app opens the section again with the draft as the person left it and asks "Leave without saving?", with the reason: "Remove any e-mail addresses, links, phone numbers or social media handles from your profile. You can share contact details after you match.", "This field needs your explicit consent first.", "Your profile needs at least three answers. Change a question instead of removing it.", or for anything else "We couldn’t save your changes. Check your answers and try again." Nothing was stored.
14. The person chooses. "Keep editing": the section with the draft (7). "Leave without saving": the change is dropped, and the list shows what is stored (2).
15. "Photos" opens the photos screen: [Photos](photos.md).
16. "Home" or "Gender" opens its screen: part 2.
17. The eye, "See your card", opens the card: part 3.
18. "Fill in the rest when you have a moment" opens the later questions: part 4.
19. "What you seek" opens whom the person seeks, the ages, what they are here for and the deal-breakers: part 5.

## Part 2: home and gender

```mermaid
flowchart TB
  accTitle: Home and gender
  accDescr: Home shows what the card says of the person's home and takes a new postal code, saved at once. Gender shows the three genders, and for non-binary the words that say it in more detail, and saves on leaving; a change of gender is possible again only after a waiting time, a change of the words at any time.
  subgraph person["The person"]
    s20(["Opens Home from the profile"])
    s22{"Chooses the town or the area, or types a postal code?"}
    s27(["Opens Gender from the profile"])
    s29["Chooses another gender, or words for non-binary, and goes back"]
  end
  subgraph app["The app"]
    s21["Shows what the card says of the home, the town or the area to choose, and the postal code"]
    s24["Says: We can't find that code. Choose the nearest area from the list."]
    s28["Shows the three genders, the answer chosen, the words for non-binary and, while the waiting time runs, the next change's date"]
    s32["Brings the screen back and asks Leave without saving?, with the date"]
    s33(["Back to your profile"])
  end
  subgraph api["The API"]
    s23{"A code the list knows?"}
    s25["Saves the new home at once, the card starting from the town again"]
    s26["Saves which of the two the card shows"]
    s30{"The words alone, or past the waiting time since the last change?"}
    s31["Saves the gender; a change away from non-binary takes the words"]
  end
  s20 --> s21
  s21 --> s22
  s22 -->|"a postal code"| s23
  s22 -->|"the town or the area"| s26
  s23 -->|"no"| s24
  s24 --> s22
  s23 -->|"yes"| s25
  s25 --> s21
  s26 --> s21
  s27 --> s28
  s28 --> s29
  s29 --> s30
  s30 -->|"no"| s32
  s30 -->|"yes"| s31
  s31 --> s33
  s32 -->|"keep editing"| s28
  s32 -->|"leave"| s33
```

### Steps

20. The person opens "Home" from the profile; its row says the town or area the card shows.
21. The app says "Others see your town or area by name. Your postal code stays private." Where the person's home keeps an area apart from its town, it asks "What should your card show?", with the town and the area to choose; otherwise it says "On your card: {place}". Under it stands "Postal code", with the areas whose codes start with the digits typed, each a button.
22. The person chooses the town or the area: 26. Or types a new postal code and taps its area: 23. A home can change as often as the person likes.
23. Does the list know the code? The app's list says so as the digits are typed, and the API asks again of the area tapped. No: 24. Yes: 25.
24. The app says "We can't find that code. Choose the nearest area from the list." Then 22.
25. The API saves the new home at once, "Saved." being heard, and the card starts from the town again. Kuutti keeps a place large enough by `home_min_inhabitants`, the postal area or a municipality, and never the digits, which go with the save. How far two people live is said in words on a card in [People](queue.md), and a distance deal-breaker reads it (part 6). Then 21.
26. The API saves which of the two the card shows. Then 21.
27. The person opens "Gender" from the profile; its row says the answer.
28. The app says "Pick the one that fits you best." and "Your gender appears on your card. After you change it, you’ll need to wait before changing it again." and shows the three genders with the answer chosen. While the waiting time since the last change runs (`change_cadence_days`), it says "You changed this recently. Next change possible: {date}.", and another gender stays unchosen. While non-binary is chosen, it asks "Would you like to describe your gender in more detail?" ("Pick any that fit, or none."), moving down to it when non-binary has just been chosen, with onboarding's words, the ones given chosen, to change or to take back whatever the waiting time says, and "Show on my card" under them; a change away from non-binary says "Changing your gender also clears the identities you picked."
29. The person chooses another gender, or words for non-binary, as many as fit, and goes back; the screen saves on leaving.
30. Is it the words alone, which wait for nothing, or is the waiting time past since the last change of gender? The API asks again, for a change made on another phone meanwhile. No: 32. Yes: 31.
31. The API saves the gender, which reaches everybody who can see the person; a change away from non-binary deletes the words in the same save. Then 33.
32. The app brings the screen back and asks "Leave without saving?", with the date of the next change. "Keep editing": 28. "Leave without saving": 33.
33. The app goes back to "Your profile", which reads it again (part 1, step 2).

## Part 3: the card as others see it

```mermaid
flowchart TB
  accTitle: The card as others see it
  accDescr: From the eye on the profile, the person sees their own card, built the way People builds it, with nothing recorded. What it still lacks stands above it. The card is one scroll, nothing tapped through and only the hobbies past five opened: the name, one line and the first photo with the key answers, then the voice answer and the bio, then the answered questions and the rest of the answers in turn under headings of the card's own, Beliefs last, with the further photos at even distances between them. A photo is asked for once it comes into sight.
  subgraph person["The person"]
    s34(["Taps the eye, See your card"])
    s41{"Scrolls down the card, or goes back?"}
    s44(["Goes back to the profile"])
  end
  subgraph app["The app"]
    s35["Asks for the person's own card"]
    s37{"Complete?"}
    s38["Lists Before your card can be shown, and what is missing"]
    s39["Says: This is what others see."]
    s40["Shows the card's top: the name and age, one line, the first photo, the key answers"]
    s42["Shows what the scroll brings: the voice answer and the bio, then the answered questions and the card's own headings in turn, the further photos evenly between them"]
    s43["Asks for a photo once it comes into sight, its blurhash until then"]
  end
  subgraph api["The API"]
    s36["Builds the card the way People builds it, recording nothing"]
  end
  s34 --> s35
  s35 --> s36
  s36 --> s37
  s37 -->|"no"| s38
  s37 -->|"yes"| s39
  s38 --> s40
  s39 --> s40
  s40 --> s41
  s41 -->|"down"| s42
  s42 --> s43
  s43 --> s41
  s41 -->|"back"| s44
```

### Steps

34. The person taps the eye at the top of "Your profile", "See your card".
35. The app asks the API for the person's own card.
36. The API builds the card the way People builds it for somebody else, and records nothing: the approved photos in sight, in the person's order, the name, the age in whole years from the bank's year and month of birth, the gender with the words that say it in more detail, when some were given, the town or area of the home, the bio, the answers to questions, and the answers a card carries, less those the person hides. A soft answer or a setting never reaches a card, nor does "Something else" with nothing typed beside it, and "Field of study or work" stays off it for a person who chose "Hide me from people in my field". Before the first save there is no card, only what it lacks.
37. Is the profile complete? No: 38. Yes: 39.
38. Above the card, the app lists "Before your card can be shown" and what is missing, in the words of the profile's own list (step 4). Then 40.
39. The app says "This is what others see." (40)
40. The app shows the card from its top, as People shows it: the name with the age; one line with the home, to which a card in People adds how far the person lives, the height, heard as "Height: 168 cm", and the gender, the words that say it in more detail after it. Where one of those words says by itself that somebody is non-binary, as "Agender", "Genderfluid", "Genderqueer" and "Bigender" do, the words stand in the place of "Non-binary"; with only the others it stays before them. Then the first photo, its caption, where it has one, under the picture in the same frame, as with every photo; and the key answers as chips, what one is here for, the relationship structure, the kids, the kids in the future, smoking and the languages, each in the person's own words after its icon. A photo the API will not show is said under the card, never left as a silent gap. On somebody else's card, a hobby or a language both people gave is outlined and in bold, heard as shared; the person's own preview has nobody to compare with.
41. The person chooses. Down the card: 42. Back, "Back to your profile": 44.
42. The scroll brings the rest of the same card, with nothing to tap through: first the voice answer once it is through, a question with a play button and the length, and the bio; with neither, the first answer to a question. Then the answers to questions and the rest of the answers, as chips under headings of the card's own, in turn and spread evenly over each other. "Work and education": the work status, the field, the job title, the education level where the person shows it, the school and the guild. "Interests", the typed one in the person's own words: five of them, on somebody else's card those both people have first, and "+15 more", which shows the others in place. "Lifestyle": other nicotine ("No other nicotine" for none), exercise and pets. "Beliefs", always the last: the parties, the religion and the star sign. The further photos stand between all of these at even distances, so that no stretch of the card is photos alone or answers alone. A heading with nothing under it is left out. On somebody else's card a school or a guild both people named is outlined and in bold like a shared hobby; "Another guild", "Another vocational school", a school abroad and a typed hobby never are, since two people who gave them may share nothing. Then 43.
43. A photo is asked for only when it first comes into sight on the screen, its blurhash standing in until then, and it stays once shown; a screen reader hears each photo with its place, "Photo 2 of 5", either way. Then 41.
44. The person goes back to the profile.

## Part 4: the later questions

```mermaid
flowchart TB
  accTitle: The later questions
  accDescr: The optional questions come one per screen in a fixed order, only those still unanswered. One button goes on: Skip, which writes nothing, until something is answered, and then Continue, which saves the answer. After the last comes the optional e-mail. Opened for one answer from a deal-breaker, the question goes back there. The arrow leaves the questions, asking first when an answer is not saved.
  subgraph person["The person"]
    s45(["Taps Fill in the rest when you have a moment, or a deal-breaker opens one question"])
    s48["Answers: one choice, as many as apply, a number or a short text"]
    s49{"Skip, or Continue once something is answered?"}
    s59["Taps the arrow, Back to your profile"]
    s62{"Keep editing?"}
  end
  subgraph app["The app"]
    s46["Opens the first unanswered question, or the one the deal-breaker names"]
    s47["Shows When you have a moment: a dot for each question, filled where it is answered, and one question with what goes with it"]
    s50["Writes nothing"]
    s51["Sends the profile with the answer"]
    s53["Says why on the question's screen"]
    s55{"Opened for one answer?"}
    s56(["Back to where it was opened: part 5 or 6"])
    s57{"An unanswered question after this one?"}
    s58(["A way to stay in touch, and Done: see E-mail"])
    s60{"An answer not saved?"}
    s61["Asks Leave without saving?"]
    s63(["Back to your profile"])
  end
  subgraph api["The API"]
    s52{"A contact detail in a typed text, or a sensitive answer without its consent?"}
    s54["Saves the profile"]
  end
  s45 --> s46
  s46 --> s47
  s47 --> s48
  s48 --> s49
  s49 -->|"Skip"| s50
  s50 --> s55
  s49 -->|"Continue"| s51
  s51 --> s52
  s52 -->|"yes"| s53
  s53 --> s48
  s52 -->|"no"| s54
  s54 --> s55
  s55 -->|"yes"| s56
  s55 -->|"no"| s57
  s57 -->|"yes"| s47
  s57 -->|"no"| s58
  s47 -->|"any time"| s59
  s59 --> s60
  s60 -->|"no"| s63
  s60 -->|"yes"| s61
  s61 --> s62
  s62 -->|"keep editing"| s48
  s62 -->|"leave without saving"| s63
```

### Steps

45. The person taps "Fill in the rest when you have a moment" on the profile, there only while a later question is unanswered, as for whoever skipped some after the bank; or a deal-breaker opens its field's question for one answer (part 5, step 73; part 6, step 78).
46. The app opens the first question of the fixed order that is still unanswered, or the one the deal-breaker names. The order is the profile's, what everybody is asked first and what nobody has to answer after it: "Height", "Education", "Languages", "Kids", "Kids in the future", "Smoking", "Interests", "Religion", "Work status", "Field of study or work", "Drinking", "Views on drug use", "Parties you could vote for", "Exercise", "Star sign", "Pets".
47. The app shows "When you have a moment", a dot for each question, filled where it is answered and heard as "… of … answered", and the question with its line on how to answer and what goes with it: "Other nicotine" with "Smoking"; the field under "Something else" with "Interests"; "Hide me from people in my field" and "Job title" with "Field of study or work"; and with "Education" the school that goes with the level, a name for a school abroad, and the guild of a school that has guilds, which the count never waits for. Where one of "Smoking" and "Other nicotine" is answered, only the other is asked; opened for one answer, both are. Once there are kids, the answers of "Kids in the future" read "Want more", "No more" and "Haven't decided yet"; the answer stored is the same. "Prefer not to say" counts as answered. "Religion" has "Non-religious" among its answers. "Parties you could vote for" and "Religion" carry no note on their consent: Settings is the one place for it. The person answers (48), or leaves by the arrow at any question (59).
48. The person answers: one choice; as many choices as apply, ten of the interests at most, where "None of them" or "None of these" stands alone and clears the others; the height on its wheel, or between a minus and a plus as in part 1; or a short text, where a way to reach the person is said as it is typed and holds "Continue". A long list shows more on "Show more", and the hobbies stand in their groups, as in part 1. An answer a card carries has "Show on my card", as in part 1.
49. One button stands under the question, the same as after the bank. While nothing is answered it is "Skip": 50. Once something is, "Continue": 51. An answer already given is passed over only by taking it away, or by the arrow (59).
50. The app writes nothing, and the question's dot stays open. Then 55.
51. The app sends the profile with the answer; "Saving…" is heard.
52. The API checks the save as in step 11: a contact detail in a typed text that the app let through, or a party or a religion without the sensitive-answers consent. Refused: 53. Otherwise: 54.
53. The app says why on the question's screen, in the words of step 13, and stays on it (48).
54. The API saves the profile. A field answered now can carry a deal-breaker (part 6), and a deal-breaker paused for want of this answer filters again (part 7); "Prefer not to say" does neither.
55. Was the question opened for one answer, from a deal-breaker? Yes: 56. No: 57.
56. Skipped or saved, the question goes back to where it was opened, What you seek (part 5) or the deal-breaker's screen (part 6), which reads the answer again.
57. Is there an unanswered question after this one? Yes: 47. No: 58.
58. After the last question comes the optional e-mail, under "When you have a moment": "A way to stay in touch" ([E-mail](email.md)), and "Done", which offers the app lock once while that offer is due ([The app lock](app-lock.md)) and otherwise goes home.
59. At any question the person may tap the arrow, "Back to your profile", or for one answer "Back to your deal-breakers".
60. Is an answer not saved? No: 63. Yes: 61.
61. The app asks "Leave without saving?" The iOS swipe is off meanwhile, and a link from outside the app waits for the same answer.
62. The person chooses. "Keep editing": the question (48). "Leave without saving": the answer is dropped (63).
63. The app leaves the questions for "Your profile" in one step, wherever they were opened from; a question opened for one answer goes back to where it was opened.

## Part 5: What you seek

```mermaid
flowchart TB
  accTitle: What you seek
  accDescr: What you seek lists whom the person seeks, the ages and what they are here for, each with its answer, then the deal-breakers in two groups, those in use and those one can add. Each row opens a screen of its own that saves on leaving. Whom one seeks stands without an answer for a person who has given none, or whose consent for it is gone, and its screen asks for the consent too.
  subgraph person["The person"]
    s64(["Opens What you seek, from home, People, the profile or the end of People"])
    s69{"Which row?"}
  end
  subgraph app["The app"]
    s65["Asks for whom the person seeks, the ages, what they are here for and the deal-breakers"]
    s66{"Whom one seeks answered, with the current consent?"}
    s67["Shows whom one seeks without an answer; its screen asks for the consent too"]
    s68["Shows What you seek: whom, the ages and what one is here for with their answers, then Deal-breakers in two groups, in use and You can add"]
    s70["Opens whom, the ages or what one is here for: a screen that saves on leaving"]
    s72{"No answer of the person's own on the row's field, and no deal-breaker set?"}
    s73(["Opens that field's question for one answer: part 4, or its section"])
    s74(["Opens the deal-breaker's own screen: part 6"])
  end
  subgraph api["The API"]
    s71["Saves it: a filter both ways from the next read of People"]
  end
  s64 --> s65
  s65 --> s66
  s66 -->|"no"| s67
  s67 --> s68
  s66 -->|"yes"| s68
  s68 --> s69
  s69 -->|"whom, the ages or what one is here for"| s70
  s70 --> s71
  s71 --> s68
  s69 -->|"a deal-breaker"| s72
  s72 -->|"yes"| s73
  s72 -->|"no"| s74
```

### Steps

64. The person opens "What you seek" with the button just left of their own photo on home and People, two sliders with its words for a screen reader, or from the profile, or from the end of People ([People](queue.md), part 5).
65. The app asks the API for whom the person seeks, the ages, what they are here for and the deal-breakers, and asks again whenever a screen hands back.
66. Has the person answered whom they seek, with the sensitive-answers consent of the current wording? Yes: 68. No, as for somebody whose answer did not save after the bank ([Onboarding](onboarding.md), step 65), who withdrew the consent in Settings or on another phone, or who met a new wording: 67.
67. "Who are you looking for?" stands with no answer, and where the consent is missing its screen (70) has the "Sensitive answers" card of onboarding under the choices, with the same switch, recorded as it is turned on; an app whose wording of it is older than the API's has "Update the app" there instead. Then 68.
68. The app shows "What you seek": "Your choices affect who you see and who sees you. They won’t change your existing conversations." Then "Who are you looking for?", "What age range?" and "What are you here for?", each with its answer and starred as required. Then "Deal-breakers", with how many are in use of `deal_breakers_max` and an (i), "About deal-breakers", whose dialog says "Choose up to `deal_breakers_max` from the questions you’ve answered. Deal-breakers work both ways. Your filters apply to others and theirs apply to you."; and a row per deal-breaker in two groups, "Relationship structure", "Kids", "Kids in the future", "Smoking", "Languages", "Views on drug use", "Height", "Parties", "Religion" and "Distance", in this order in each. First those in use, each with a sign of its own and the answers it accepts (the first few, then how many more), or a pause and "Paused until you answer it yourself."; with none, "None yet". Then, under "You can add", the others with their own icons and a plus, "Share yours first" on one whose question the person has not answered; once `deal_breakers_max` are in use, "You’ve reached your limit of `deal_breakers_max`." stands over them.
69. The person chooses a row. Whom, the ages or what one is here for: 70. A deal-breaker: 72.
70. Each opens a screen of its own that saves on leaving, as a section does (part 1, steps 8 to 14): "Who are you looking for?" with the genders, at least one ("Keep at least one."), as often as the person likes; "What age range?", "Set the youngest and the oldest you want to meet.", on one track with two ends, or with "Youngest" and "Oldest" between a minus and a plus each, as the height in part 1; and "What are you here for?", "Pick one. You will meet people looking for the same.", one answer that can change and never clears. Whom one seeks is refused without the sensitive-answers consent of the current wording: the screen comes back with the choice and says "This field needs your explicit consent first." The ages stand as they are stored, the whole range for whoever has never set them: every account has some from its first sign-in. With nothing changed, nothing is saved.
71. The API saves it. Like every filter, it works both ways from the next read of People (part 7). Then 68.
72. Does the row's field lack an answer of the person's own, with no deal-breaker set on it? "Prefer not to say" is no answer here. "Distance" never lacks one, since everybody has a home. Yes: 73. No: 74.
73. The row says "Share yours first" and opens that field's own question for one answer (part 4), or for "Relationship structure" the section that holds it; either comes back here.
74. The row opens the deal-breaker's own screen: part 6.

## Part 6: a deal-breaker's screen

```mermaid
flowchart TB
  accTitle: A deal-breaker's screen
  accDescr: A deal-breaker has a screen of its own, which says first whether it is one now, then has Everyone and the answers of others that are fine, saved on leaving. It needs the person's own answer on its field, and a new one past deal_breakers_max is refused on the screen. A refused save brings the screen back with the reason.
  subgraph person["The person"]
    s79["Chooses Everyone, or the answers of others that are fine"]
    s83["Goes back: the arrow or the back key"]
  end
  subgraph app["The app"]
    s75["Says whether it is a deal-breaker now, then Fine with me: Everyone first, then the field's answers"]
    s76{"An answer of the person's own on the field, or Distance?"}
    s77["Explains that the person must answer the question first and offers Answer it"]
    s78(["Opens the question or its section for one answer, and back here"])
    s80{"A new deal-breaker while deal_breakers_max are in use?"}
    s81["Shows the limit of deal_breakers_max and leaves the answer unselected"]
    s82["With an answer chosen, the switch for people who haven’t answered; none for Distance"]
    s84{"Anything changed?"}
    s87["Brings the screen back and asks Leave without saving?, with the reason"]
    s88(["Back to What you seek, the row saying what it holds"])
  end
  subgraph api["The API"]
    s85{"Within deal_breakers_max, each field once, each on a field the person answered?"}
    s86["Saves the set, the other deal-breakers as they stood"]
  end
  s75 --> s76
  s76 -->|"no"| s77
  s76 -->|"yes"| s79
  s77 -->|"Answer it"| s78
  s77 -->|"Everyone, to take it off"| s79
  s79 --> s80
  s80 -->|"yes"| s81
  s81 --> s79
  s80 -->|"no"| s82
  s82 --> s83
  s83 --> s84
  s84 -->|"no"| s88
  s84 -->|"yes"| s85
  s85 -->|"no"| s87
  s85 -->|"yes"| s86
  s86 --> s88
  s87 -->|"Keep editing"| s79
  s87 -->|"Leave without saving"| s88
```

### Steps

75. The deal-breaker's screen, titled by its name on the list, saves on leaving as What you seek's other screens do. At its top a tag says "This is a deal-breaker" or "Not a deal-breaker", each with a sign and an edge of its own, and changes with the answers under it; while the person's own answer is missing there is no tag, and the lines of 77 say how it stands. Under "Fine with me" stand "Everyone" first, which is having none, then the field's answers as somebody else's: whole-width rows for a short list, and for the languages, the religions and the parties pills, with "Show more" for the next. "Something else" and "Prefer not to say" are never among them: they say nothing two people could agree on.
76. Does the person have an answer of their own on the field, one that says something? "Prefer not to say" does not, and "Distance" needs none. Yes: 79. No: 77.
77. Without the person's own answer a deal-breaker filters nothing. One already set says "Paused until you answer it yourself.", its answers drawn read-only; with none set, the screen says "Share your own answer before using it as a filter." Either has "Answer it": 78. "Everyone" still takes a paused one off: 79.
78. "Answer it" opens the field's own question for one answer (part 4), or the section that holds it, and comes back here, where the answers can now be chosen.
79. The person chooses "Everyone", or the answers of others that are fine: as many as apply, or one for "Height" ("Taller than me", "My height or taller", "My height or shorter" or "Shorter than me", against the person's own height) and for "Distance" ("Near you", "Close to you" or "Around you", each taking the bands up to it and saying how far it reaches, such as "under 5 km", beside a line that grows with it; "Everyone" is the whole country, with no line). The kilometres are the config's, read with the filters; a card says the words alone. Taking back the last answer returns to "Everyone", and "Back to Everyone." is heard, so a deal-breaker never stands empty.
80. Is it a new deal-breaker, on a field with none stored, while `deal_breakers_max` are in use already? Yes: 81. No: 82. A person past a number the panel lowered may still change or remove what they hold.
81. The app says "You’ve reached your limit of `deal_breakers_max`." and the answer stays unchosen (79).
82. With an answer chosen, "Also show people who haven’t answered this" shows, switched on for a new deal-breaker: on, it lets through people who left the field unanswered, and off, it leaves them out. On "Kids" and "Smoking" it reads "Also show people who haven’t answered or prefer not to say" and starts off, since no answer there counts as having kids or as smoking. "Distance" has nobody who did not answer, and no switch.
83. The person goes back: the arrow "Back", or Android's back key.
84. Did anything change? No: 88. Yes: 85.
85. The API checks the whole set: at most `deal_breakers_max`, only a new field past it being refused; each field once; only answers the field has, one relation for the height and the bands up to one for the distance; and each on a field the person answered themselves, or a paused one sent back as it stood. One on a religion or the parties, new or changed, also needs the sensitive-answers consent of the current wording, since it says something of who sets it; one that stands is kept while a new wording waits. Refused: 87. Otherwise: 86.
86. The API saves the set, the person's other deal-breakers as they stood; a relaxation of the field in People today stays until midnight. It works from the next read of People (part 7). Then 88.
87. The app brings the screen back and asks "Leave without saving?", with the reason: "Share your own answer before using it as a filter." for a field the person no longer answers, "This field needs your explicit consent first." for a religion or the parties without the consent, otherwise "That didn’t work. Try again." "Keep editing": 79. "Leave without saving": 88.
88. Back on What you seek, the row stands in its group and says what it holds.

## Part 7: what fits, on every read

```mermaid
flowchart TB
  accTitle: What fits, on every read
  accDescr: A deal-breaker whose holder takes their own answer back, or changes it to Prefer not to say, is paused, kept and filtering nothing, until they answer again. Every read of People and every like asks both people's filters, and a filter of either that refuses the other's answer keeps the two apart.
  subgraph person["The person"]
    s89(["Takes back their own answer on a deal-breaker's field, or prefers not to say"])
    s92["Answers the field again"]
  end
  subgraph app["The app"]
    s91["Says on its row: Paused until you answer it yourself."]
  end
  subgraph api["The API"]
    s90["Saves the profile: the deal-breaker stays stored and reads as paused"]
    s93["Saves the profile: the pause lifts"]
    s94{{"Waits for the next read of People, or a like"}}
    s95{"Does a filter of either, not paused, refuse the other's answer?"}
    s96(["Out of each other's queue, and a like on the card refused"])
    s97(["In each other's queue, as far as the filters go"])
  end
  s89 --> s90
  s90 --> s91
  s91 --> s92
  s92 --> s93
  s93 --> s94
  s90 -->|"meanwhile"| s94
  s94 --> s95
  s95 -->|"yes"| s96
  s95 -->|"no"| s97
```

### Steps

89. The person takes back their own answer on a field that carries one of their deal-breakers, or changes it to "Prefer not to say", in its section (part 1) or its question (part 4).
90. The API saves the profile. The deal-breaker is not deleted: it stays stored and reads as paused, so it filters nothing while the person's own answer is missing (94). Then 91.
91. On What you seek, its row says "Paused until you answer it yourself.", and its screen draws what stands read-only, with "Answer it" (part 6).
92. The person answers the field again.
93. The API saves the profile, and the deal-breaker is no longer paused.
94. Nothing waits for the night: both people's filters are asked on every read of People, on every like and on every read of the Later list. A change of whom one seeks, the ages, what one is here for, a deal-breaker or the home works on the next read, narrowing and widening at once; a paused deal-breaker, meanwhile, filters nothing.
95. For the two people, the API asks each deal-breaker of both, not paused, against the other's own answer, a hidden one included: an answer passes when the holder accepts it (for the languages and the parties, any one in common; for the height, against the holder's own; for the distance, the band between the two homes), and no answer, or "Prefer not to say", passes only while the holder's switch for those who haven't answered is on. The words for a gender and other nicotine are never asked: nothing in matching reads them. Whom each seeks, the age windows and what each is here for are asked both ways too. Refused by either: 96. Otherwise: 97.
96. Neither is a card in the other's queue, whichever of the two holds the filter. A card already in today's log that no longer fits is left out while it does not fit, and a like on it is refused as a card no longer available; a pass or Later still works, so a like can always be taken back.
97. As far as the filters go, the two stay in each other's pool; a block and "Hide me from people in my field" still hold on their own. A queue that runs short can offer to relax a deal-breaker for that day alone: [People](queue.md), part 5.

## Open

- **The bank's mark on the card's age.** [ADR-009](../adr/009-profile-and-card.md) §6 has the card builder mark the age as verified by the bank, "the only verified thing on the card", and the card's contract still carries the mark ([card.ts](../../apps/api/src/profile/card.ts), [profile.ts](../../packages/schema/src/profile.ts)); the card the app draws says nothing of it, since every account is bank-verified ([ProfileCardView.tsx](../../apps/mobile/src/features/profile/ProfileCardView.tsx)). The register notes it under [Found on the way](../decisions.md#found-on-the-way). Steps 36 and 40 draw the age and neither way of the mark.

## Where it lives

- Screens: [profile/index.tsx](../../apps/mobile/app/profile/index.tsx), [profile/section/[id].tsx](../../apps/mobile/app/profile/section/%5Bid%5D.tsx), [profile/place.tsx](../../apps/mobile/app/profile/place.tsx), [profile/gender.tsx](../../apps/mobile/app/profile/gender.tsx), [profile/card.tsx](../../apps/mobile/app/profile/card.tsx), [profile/later/[field].tsx](../../apps/mobile/app/profile/later/%5Bfield%5D.tsx), [profile/seek/index.tsx](../../apps/mobile/app/profile/seek/index.tsx), [profile/seek/whom.tsx](../../apps/mobile/app/profile/seek/whom.tsx), [profile/seek/ages.tsx](../../apps/mobile/app/profile/seek/ages.tsx), [profile/deal-breakers/[field].tsx](../../apps/mobile/app/profile/deal-breakers/%5Bfield%5D.tsx)
- App: the profile slice ([README](../../apps/mobile/src/features/profile/README.md)), [ProfileScreen.tsx](../../apps/mobile/src/features/profile/ProfileScreen.tsx), [ProfileButton.tsx](../../apps/mobile/src/features/profile/ProfileButton.tsx) (the person's own photo on the main screens, the way here), [SeekButton.tsx](../../apps/mobile/src/features/profile/SeekButton.tsx) (the way to What you seek beside it), [sections.ts](../../apps/mobile/src/features/profile/sections.ts), [SectionScreen.tsx](../../apps/mobile/src/features/profile/SectionScreen.tsx), [FieldEditor.tsx](../../apps/mobile/src/features/profile/FieldEditor.tsx), [BioEditor.tsx](../../apps/mobile/src/features/profile/BioEditor.tsx), [PromptsEditor.tsx](../../apps/mobile/src/features/profile/PromptsEditor.tsx), [NeededNote.tsx](../../apps/mobile/src/features/profile/NeededNote.tsx), [Caption.tsx](../../apps/mobile/src/features/profile/Caption.tsx) and [keys.ts](../../apps/mobile/src/features/profile/keys.ts) (each question's line and name), [useProfile.ts](../../apps/mobile/src/features/profile/useProfile.ts), [useSaveOnLeave.ts](../../apps/mobile/src/features/profile/useSaveOnLeave.ts), [errorText.ts](../../apps/mobile/src/features/profile/errorText.ts), [ConfirmLeave.tsx](../../apps/mobile/src/features/profile/ConfirmLeave.tsx), [PlaceScreen.tsx](../../apps/mobile/src/features/profile/PlaceScreen.tsx), [PlaceEditor.tsx](../../apps/mobile/src/features/profile/PlaceEditor.tsx), [GenderScreen.tsx](../../apps/mobile/src/features/profile/gender/GenderScreen.tsx), [CardPreviewScreen.tsx](../../apps/mobile/src/features/profile/CardPreviewScreen.tsx), [ProfileCardView.tsx](../../apps/mobile/src/features/profile/ProfileCardView.tsx), [LaterFieldScreen.tsx](../../apps/mobile/src/features/profile/later/LaterFieldScreen.tsx), [SeekScreen.tsx](../../apps/mobile/src/features/profile/seek/SeekScreen.tsx), [SeekWhomScreen.tsx](../../apps/mobile/src/features/profile/seek/SeekWhomScreen.tsx), [SeekAgesScreen.tsx](../../apps/mobile/src/features/profile/seek/SeekAgesScreen.tsx), [useSeeking.ts](../../apps/mobile/src/features/profile/seek/useSeeking.ts), [lacks.ts](../../apps/mobile/src/features/profile/lacks.ts) (what is missing), the identity slice's [GiveSensitiveConsent.tsx](../../apps/mobile/src/features/identity/GiveSensitiveConsent.tsx) on whom one seeks, [DealBreakerRows.tsx](../../apps/mobile/src/features/profile/DealBreakerRows.tsx), [DealBreakerFieldScreen.tsx](../../apps/mobile/src/features/profile/DealBreakerFieldScreen.tsx)
- API: `GET` and `PUT /profile` and `GET /profile/card` in the profile slice, [routes.ts](../../apps/api/src/profile/routes.ts), [service.ts](../../apps/api/src/profile/service.ts), [plain-text.ts](../../packages/schema/src/plain-text.ts) (contact details, the rule the phone reads too), [completeness.ts](../../apps/api/src/profile/completeness.ts), [card.ts](../../apps/api/src/profile/card.ts); `PUT /account/home` in the pond slice, [routes.ts](../../apps/api/src/pond/routes.ts), [home.ts](../../apps/api/src/pond/home.ts); `GET /onboarding` and `PUT /account/gender` in the identity slice, [onboarding-routes.ts](../../apps/api/src/identity/onboarding-routes.ts), [onboarding.ts](../../apps/api/src/identity/onboarding.ts); `GET` and `PUT /preferences` and `GET` and `PUT /preferences/deal-breakers` in the matching slice, [routes.ts](../../apps/api/src/matching/routes.ts), [preferences.ts](../../apps/api/src/matching/preferences.ts), [deal-breakers.ts](../../apps/api/src/matching/deal-breakers.ts), [pool.ts](../../apps/api/src/matching/pool.ts); whether two fit now in the jobs' [queue-builder.ts](../../apps/api/src/jobs/queue-builder.ts)
- Registry and numbers: [profile-fields.ts](../../packages/schema/src/profile-fields.ts) (the fields, their roles, the pages and their parts, what starts off the card, the later order and companions, the deal-breaker fields), [schools.ts](../../packages/schema/src/schools.ts) (the schools of each level), [deal-breakers.ts](../../packages/schema/src/deal-breakers.ts); `deal_breakers_max`, `change_cadence_days` and `home_min_inhabitants` in `matching_config` ([seed.ts](../../packages/db/src/seed.ts))
- Spec: [preferences.feature](../../features/matching/preferences.feature), [filters.feature](../../features/matching/filters.feature), [home.feature](../../features/pond/home.feature)
- Maestro: [card.yaml](../../apps/mobile/e2e/flows/card.yaml), [profile-sections.yaml](../../apps/mobile/e2e/flows/profile-sections.yaml), [profile-contact-details.yaml](../../apps/mobile/e2e/flows/profile-contact-details.yaml), [photos-gate-and-hidden-field.yaml](../../apps/mobile/e2e/flows/photos-gate-and-hidden-field.yaml), [identity-label-on-card.yaml](../../apps/mobile/e2e/flows/identity-label-on-card.yaml), [place-change.yaml](../../apps/mobile/e2e/flows/place-change.yaml), [gender-change.yaml](../../apps/mobile/e2e/flows/gender-change.yaml), [later-fields-ask-later.yaml](../../apps/mobile/e2e/flows/later-fields-ask-later.yaml), [later-multi-choice-cap.yaml](../../apps/mobile/e2e/flows/later-multi-choice-cap.yaml), [later-answer-on-card.yaml](../../apps/mobile/e2e/flows/later-answer-on-card.yaml), [later-question-asks-before-leaving.yaml](../../apps/mobile/e2e/flows/later-question-asks-before-leaving.yaml), [politics-none-alone.yaml](../../apps/mobile/e2e/flows/politics-none-alone.yaml), [kids-labels.yaml](../../apps/mobile/e2e/flows/kids-labels.yaml), [what-you-seek.yaml](../../apps/mobile/e2e/flows/what-you-seek.yaml), [age-window-bounds.yaml](../../apps/mobile/e2e/flows/age-window-bounds.yaml), [deal-breakers-accepted.yaml](../../apps/mobile/e2e/flows/deal-breakers-accepted.yaml), [deal-breakers-own-answer.yaml](../../apps/mobile/e2e/flows/deal-breakers-own-answer.yaml), [deal-breaker-paused.yaml](../../apps/mobile/e2e/flows/deal-breaker-paused.yaml), [deal-breaker-height.yaml](../../apps/mobile/e2e/flows/deal-breaker-height.yaml), [deal-breaker-distance.yaml](../../apps/mobile/e2e/flows/deal-breaker-distance.yaml)
- ADRs: [ADR-009](../adr/009-profile-and-card.md) (the registry, the plain-text rule, completeness, the card, the deal-breakers), [ADR-019](../adr/019-profile-fields-and-roles.md) (the fields and their roles, a hidden answer, the sensitive-answers consent), [ADR-061](../adr/061-one-home-no-ponds.md) (the home, the distance deal-breaker), [ADR-060](../adr/060-no-waiting-at-the-pond.md) §9 (the gender's waiting time), [ADR-062](../adr/062-one-queue.md) §8 (every filter on the next read), [ADR-042](../adr/042-the-short-pool.md) §8 (who did not answer), [ADR-010](../adr/010-onboarding-and-consents.md) (whom one seeks, the ages and the consent, first asked in onboarding)
- Rules: the register's [Profile](../decisions.md#profile) and [Filters](../decisions.md#filters) rows.

## History

- 2026-09-26 (#47, PR #65): the profile screen, saved with a Save button, refusing contact details in the name, the bio and the prompts, saying what the card still needs, and opening the card as others see it.
- 2026-10-08 (#145, PR #153): the fields of the field sheet with their roles; the card shows the information fields and never a soft answer or a setting, and a party or a religion needs the sensitive-answers consent.
- 2026-10-09 (#148, PR #156): the later questions, one per screen, with "Ask me later", which writes nothing, and "Save and continue"; the last leads to the optional e-mail.
- 2026-10-09 (#149, PR #157): the deal-breakers, up to `deal_breakers_max`, only on a field the person answered themselves and paused while that answer is missing; reached from the profile and after the last question.
- 2026-10-09 (#150, PR #159): the card's shape: the gender with the identity label, the information fields under their labels, "Field" left off for a person who hides from their field.
- 2026-10-10 (#148, PR #169): "Fill in the rest" opens on the first unanswered question; the identity label shows on the profile only once given; leaving the profile with unsaved edits asks first.
- 2026-10-10 (#204, PR #207): one sensitive-answers consent, given at the seek step and withdrawn in Settings; the profile and the later questions lose their own consent switch.
- 2026-10-10 (#178, PR #209): "Field" and "Work" take several answers, up to three each.
- 2026-10-11 (#227, PR #229): the profile becomes a list of sections, each its own screen with no Save button, saved on going back.
- 2026-10-11 (#238, PR #240): going back from a section is never held: the save goes as the section goes, and a refusal brings the section back with the draft and the reason.
- 2026-10-13 (#239, PR #268): the list marks how far each part is filled and holds the photos and the deal-breakers; what the card still needs and "Fill in the rest" show only while there is something; the eye opens the card, which leads with the name and the age; "None of them" stands alone; "Answer it" on relationship structure opens its section; no consent note on the questions.
- 2026-10-13 (#239, PR #269): "Smoking" takes vaping, and "Other nicotine" is asked with it.
- 2026-10-13 (#239, PR #271): a ready line counts as a bio, and a question with several answers takes as many as apply.
- 2026-10-14 (#285, PR #286): the later questions and the deal-breakers get a back arrow, and leaving either with a change not saved asks first.
- 2026-10-17 (#250, PR #339): a section's save sends only its own changes over the profile as stored, so two sections edited one after the other keep both.
- 2026-10-19 (#87, PR #373): the deal-breakers take effect in the pool, from both sides, and a paused one filters nothing.
- 2026-10-21 (#149, PR #398): a paused deal-breaker sent back as it stands is kept, so the screen saves while one is paused.
- 2026-10-21 (#99, PR #401): a new deal-breaker lets through people who did not answer its field until the person switches "Also people who did not answer" off.
- 2026-10-22 (#418, PR #422): "Done" after the last question offers the app lock once before going home.
- 2026-10-29 (#513, PR #517): the card's photos come one at a time, tapped through on either half.
- 2026-10-30 (#509, PR #538): "Non-religious" joins the answers of "Religion".
- 2026-10-31 (#515, PR #544): an answer can be kept off the card with "Hide", and still counts for matching where matching reads it.
- 2026-10-31 (#508, PR #546): a deal-breaker on height, one relation to the person's own height.
- 2026-11-01 (#514, PR #556): Home on the profile: one postal code, the card showing a town or, by choice, the area's name; and a deal-breaker on distance.
- 2026-11-01 (#542, PR #561): What you seek, from the profile: whom, the ages, what one is here for and the deal-breakers in one list, each screen saved on leaving; and, for #552, Gender gets a row and a screen of its own.
- 2026-11-03 (#502, PR #578): whom one seeks, the ages, the intent, the deal-breakers and the home work both ways on the next read of People, no longer from the next night.
- 2026-11-03 (#551, PR #583): each deal-breaker is a row of What you seek with a screen of its own, Everyone first, saved on leaving.
- 2026-11-05 (#581, PR #598): the profile's rows run the whole width, with less explained; the deal-breakers' own list and the e-mail screen's way to it go; Your card says what it lacks above the card.
- 2026-11-07 (#616, PR #641): what a card needs is starred where it is edited; a later question asks only the half still open; a deal-breaker on the languages never takes "Another language".
- 2026-11-08 (#644, PR #647): the card in two depths, a short card and the whole card in place, its answers as chips, a shared one filled and in bold.
- 2026-11-15 (#677, PR #682): "University" and "Guild or student association" join "Work and education" and the education's later question; both show on the whole card, a shared one filled and in bold. A guild's name leaves out its school's before its own.
- 2026-11-18 (#681): the filters are asked on every read of the Later list, which took the star's place.
- 2026-11-19 (#681): a finished profile needs no words: a bio, a ready line or answered questions leave what the card still needs, and the line beside the bio and Questions goes; onboarding offers them once instead.
- 2026-11-26 (#752): the card is one scroll, its photos between the person's own words and the rest of the answers at its end, with no gallery to tap through and no whole card to open; a photo is asked for once it comes into sight.
- 2026-12-25 (#55): the deal-breaker settings explain when a filter needs the person's own answer and how to include people who skipped the question.
- 2026-12-26 (#863): "Work status" is a question of its own, with several answers; "Field" and "Work" are one question, "Field of study or work", with the search box; "Education" has five levels; "Smoking" takes "While drinking"; "University" has "Other" for the rest of Finland's schools and "University abroad", none of which has a guild.
- 2026-12-26 (#863): a question with one answer has a circle before each choice and one with several a box; "Show on my card", a ticked box under an answer, replaces "Hide"; the height and the ages are set on a track, or between a minus and a plus with photo descriptions shown or a screen reader running; the name, the postal code, the job title, the bio and a question's answer show an example while empty.
- 2026-12-27 (#802): the profile looks as the designers' wireframe draws it: each question in a box of its own under its name, with no icon before it, and "Add a question" lists the questions not picked yet on a screen of their own.
- 2026-12-28 (#891, the designers' notes): a card needs the height, the education level, a language and three answered questions too, each starred where it is answered; "Questions" shows a hundred questions a few at a time and holds a finished profile at three answers; the ready lines go; no list has a search, and a long one shows more on "Show more"; the hobbies stand in seven groups; the height is a wheel of centimetres behind its row; the main photo goes; and the profile and the card say when only the photos' check is left.
- 2026-12-28 (#802, #891): a way to reach the person is said under the field while it is typed; "Add a question" stands over the answers, the newest of them first.
- 2026-12-28 (#861): a photo's caption stands inside the photo's frame on the card, no longer under it.
- 2026-12-29 (the designers' "Let them hear you"): a row for the voice answer, and its place on the card between the first answered question and the bio.
- 2026-12-29 (#912): the list stands in onboarding's four parts and order, a row for each of its pages, what is mandatory starred, "Home", "Gender" and "What you seek" with a check mark too; the word for non-binary is changed on "Gender"; "Fill in the rest" asks in onboarding's order.
- 2026-12-29 (#861): the height's deal-breaker takes "My height or shorter"; a new one on smoking leaves out people who skipped the question until switched on, and the question says so to whoever has not answered it.
- 2026-12-29 (#922): whatever did not save after the bank can be given here: the list of what is missing names the gender, the home and what one is here for too, "Gender" opens with nothing chosen where there is no answer, the profile saves before it has a name, and "What you seek" asks for the ages, whom, and the consent whom needs, in place of sending the person to onboarding.
- 2026-12-31 (#960): "Distance" says beside each band how far it reaches, with a line that grows with it; the relationship structure has four answers, "Monogamous", "Open relationship", "Polyamorous" and "Still figuring it out", and whoever had answered non-monogamous is asked again; a deal-breaker on "Religion", with the sensitive-answers consent; a religion and the parties start off the card, and the height is always on it; the name of a university abroad; and the deal-breakers' switch reads "Also show people who haven’t answered this".
- 2027-01-01 (#958): every question has a line on how to answer it, and the lines on why Kumpa asks go. The list follows onboarding's new order: the kids and smoking under "About you", drinking, exercise and pets in rows of their own in place of "Lifestyle". The gender can be said in more detail in several words; the school follows the level of education, with vocational schools among them; a hobby the list lacks can be typed; the education level can go on the card and starts off it; "Prefer not to say" is an answer to the kids and to smoking, never on a card. Two new deal-breakers, "Vaping" and "Parties"; the one on the kids leaves out who has not answered, as smoking's does, until its switch is on.
- 2027-01-01 (#973): "Work status" takes "On parental leave" too.
- 2027-01-01 (#973): a card shows five hobbies, the shared ones first, and the rest on "+n more". "Drinking" is answered in how often: "Never", "Once a month or less", "A few times a month", "Once or twice a week", "Three or more times a week", and "Exercise" too: "Never", "Less than once a week", "Once a week", "Two or three times a week", "Four or more times a week". "Views on drug use" is answered "Not OK with me", "Not for me, but I don't mind" or "Fine with it", and is a deal-breaker too, off until one is set.
- 2027-01-01 (#973): "Hobbies" are "Interests", ten at most; one typed in always begins with a capital letter.
- 2027-01-01 (#975): vaping is no deal-breaker any more: "Vaping" leaves the list, and the ones that were set are gone. "Other nicotine" is asked and shown as before.
- 2027-01-01 (#975): the profile opens from the person's own photo at the top right of the main screens.
- 2027-01-01 (#975): the card says the height in the line under the name, and a non-binary person's own words in the place of "Non-binary" where one of them says it. The voice answer and the bio come right after the key answers, then the questions and the other answers in turn, "Beliefs" last, with the photos at even distances.
- 2027-01-01 (#975): the later questions have one button, "Skip" until something is answered and then "Continue"; "Ask me later" goes.
- 2027-01-01 (#975): the deal-breakers stand in two groups, those in use and "You can add", and each one's screen says at its top whether it is a deal-breaker now.
- 2027-01-01 (#977): the list has two parts, one long "About you" and then "Looking for"; "Voice answer" has a check mark once it is approved; What you seek opens from home and People too, left of the person's own photo; "Kids" and "Smoking and nicotine" are starred as the rest onboarding waits for, and the star means "Required"; and the line under a card's name starts with the home and how far it is, then the height, then the gender. How far somebody is reads "Near you", "Close to you", "Around you" or "Far from you", on a card and in "Distance".
