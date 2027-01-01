# The demo storyboard

The first ten minutes of Kuutti, shown with the demo personas (#144, ADR-014, ADR-018). The story runs in the simulator against the mock bank and, from scene 4 on, on the staging phone against Telia's test banks; only the sign-in differs, and scene 5, the queue, has somebody else on each (#379, #560; the scene says why). The refusals and the deletion (scene 7 and the end of 8) run locally only, and the sign-up (scenes 1 to 3) locally as Sofia or on staging as Aino Virtanen, Nordea's `DEMOUSER2`, the one newcomer of the bed (the maintainer, 20/12/2026): every other test user of the bed that works is a member with a profile (#560, the maintainer, 21/11/2026), so nobody who signs in on staging is banned or gone. `runbook.md` says how to prepare either. What a screen says is quoted from the catalogue as of 09/10/2026, and in the sign-up (scenes 1 to 3) as of 01/01/2027, in English; the app follows the phone's language.

The personas and their banks: `services/mock-idp/README.md`. Locally every persona is a button on the mock bank's page; on staging each persona of scenes 4 to 6 and 8 is a test user of a bank (`docs/vendors/telia.md` 1.4), and the stories were written by the job of ADR-018.

## Scene 1: Sofia answers and signs in (4 min)

Locally. Sofia Heino is a newcomer: Kumpa has never seen her. On staging the scene is Aino's (Nordea, `DEMOUSER2`), new again after every night's reset: once somebody has walked it, that user ID is their account until then.

1. Open the app. The first screen says what Kumpa is and why it asks for a bank ID, with "Get started" and "I already have an account", and no legal text (ADR-010 §22). Tap "Get started".
2. What onboarding waits for, one thing a screen, twelve screens counted in three parts, and nothing sent anywhere: the answers wait in the phone's keychain for thirty days. Under every question stands one line on how to fill it in. "About you 1 of 8" to "8 of 8": the name on the card, never the bank's (type "Sofia"); the gender, self-declared (choose Woman; only Non-binary brings one more screen, the gender in more detail); the height on a wheel; "Where do you live?", five digits, and then what the card shows, the town or, where her area is large enough to keep, the area (the names come from a list on the phone, so a half-typed home never reaches the server; what is kept is a place of at least three thousand people, ADR-061); the education, off the card until she turns it on; the languages; kids, two questions, and smoking, each with "Prefer not to say" but the one on wanting kids.
3. A screen with a picture, "Nice to meet you", then "Looking for 1 of 2" and "2 of 2". Whom she looks for: one to three, and under it the switch "I agree to Kuutti ry processing these sensitive answers" (the article 9 consent, ADR-019 §4); choose men. What she is here for: long-term, casual, open to either, or a dance partner.
4. "Now the fun part", then "Photos and words 1 of 2" and "2 of 2". "Your photos": Add a photo, and from the camera roll two or more of the five pictures the runbook put there (Aino's, since the release has none of Sofia yet: her card shows Aino's face). They stay on the phone for now. "Questions": three of a hundred, ten in sight at a time, each answered in a sentence or two. Then "That's your profile".
5. "Accept terms of use": the terms in one line and the two texts as links, then "Agree and continue". "Identification": why the bank, that it is not a payment, and that Kumpa keeps neither her name nor her identity code from the bank. Tap "Sign in with your bank".
6. The bank chooser opens, on an iPhone in Safari's sheet inside the app and on Android in the phone's browser (ADR-080): the mock bank's page, tap **Sofia Heino**. (On staging the browser shows Telia's chooser: Nordea, `DEMOUSER2`, for the newcomer; every other test user there is a member, scene 4.)
7. The bank sends the browser back; the app receives its one-time code, says Signing you in…, records the terms, saves the answers through the account's own routes, and sends the photos up behind the next screens. Say what happened: the code was parsed, the age checked, the HMAC derived, the code discarded; nothing of the bank's name for her is kept (rule 1 and 3), and the answers left the phone only now.

## Scene 2: After the bank (2 min)

Everything matching waits for is answered now; the rest nobody has to answer (ADR-010 §28).

1. "Identity verified": the bank ID was checked, she is an adult, her answers are saved, and her age is always on her card. "Continue".
2. "What age range?", "Extra questions 1 of 12": the app knows her age now and suggests five years either way. Change one end and "Continue". Until then the account has the whole range, 18 to 99, which every one starts with.
3. Eleven more, each with one button, a white "Skip" that turns into "Continue" once something is answered: relationship structure, hobbies, religion, work, drinking and drugs, parties, exercise, star sign, pets, a question answered aloud, and "Anything we missed?". The most useful come first, so whoever stops has given those. Answer one, "Hobbies" for instance, and skip the rest. Close the app on one of them if there is time: it opens on the same screen.
4. "Saving your photos", only if they are still on their way: each goes through the pipeline, resized, EXIF stripped, three variants, a blurhash, the check. Locally the check queues everything, so her photos wait for a moderator.
5. "Profile ready!", then home. Having a home is what puts her in the pond, of which there is one, the whole country; there is no pond step.

The account is active once the matching answers and the two consents are there (ADR-010 §6), which for her is right after the bank; what she skipped waits in her profile.

## Scene 3: Home (1 min)

The home screen: "Kumpa", what there is to do, and the counter's card last (#581).

- Where Sofia stands, on a card with no word above its sentence. With her photos pending: "Matching opens for finished profiles. Yours still lacks something." Once her photos are approved: "Matching is open for you.", since the demo commands open the pond; once an admin has closed it, "Your profile is finished. Matching has not opened yet." (ADR-060).
- Her own photo at the top right: "Your profile". The profile list holds every answer under onboarding's own four headings (#239, #912): "Photos" and the sections, each with a check mark once done or how far it is filled, then "What you seek", which holds whom she seeks, the ages, what she is here for and "Deal-breakers" (up to seven: distance, which everybody can set, and the others only on what she answered herself, #149, ADR-061 §7) and, while a question is unanswered, "Fill in the rest when you have a moment" (the optional fields, one per screen, "Skip" on each until it is answered, #148, #975). The eye at the top opens her card.
- Last, "People on Kumpa": "n people have completed their profiles and are looking for:", a number that moves in tens, and right under it the bar in three colours with its percentages in words, which the population's fifty fill (population.md; ADR-013).

In "Your profile", show "Fill in the rest when you have a moment" for one field and skip it; open "What you seek" and show the deal-breakers' rows: a field she has not answered, "Relationship structure" or "Religion", says "Share yours first", and pressing it opens that question.

## Scene 4: Sanna's card (1 min)

Sign out (Settings, "Log out") and sign in as Sanna Korhonen (locally her button; on staging Nordea `DEMOUSER4`). Her story is complete: a profile, five approved photos, matching open.

- Home: "Matching is open for you."
- "Your profile" → the eye, "See your card": the card as others see it (#150): the first photo, "Sanna, 49", "Woman", "Espoo", the town of the home she typed, one answered question, the other photos, the fields that are information (languages named in the reader's language, "Something long-term", the hobbies, "171 cm"), nothing that is a setting or a soft preference, and no distance, which only a card of the queue has.

## Scene 5: People (3 min)

Locally, sign out and sign in as Iida Mattila (her button). She and the four women of her queue exist at the mock bank only, so nobody signs in as any of them on staging (ADR-018 §1). On staging, sign in as any member: Sanna (Nordea `DEMOUSER4`), Noa (`DEMOUSER3`), Onni (`DEMOUSER1`), Tapio (OP), Ilona (Aktia), or Kerttu (Säästöpankki) once she has accepted the terms again. With the cast written (`population.md`), a fish comes first (Jere's for Sanna), then the likes waiting, then the rest, nearest first, and each has chats to open. Two people on two phones can also meet: Tapio is Sanna's card, Ilona's and Kerttu's, as they are his. The steps below are Iida's, and go the same with other names. Her story is complete: a profile, three approved photos (release v3 of the pictures), and a day opened for her, which the stories give her. The four women of her queue, Henna, Katja, Minna and Riikka, have stories too, and Henna liked Iida the day before the reset (#379).

Her queue holds from the reset for as long as nobody looks. An entry never displayed is nothing, so on a later day the same four come again, Henna first while her like waits, for two weeks from the day it was given (ADR-062 §2). A card looked at and left on an earlier day reads as a skip and comes back labelled "Seen before", and a decision holds for its clock, a pass thirty days and a like ninety (ADR-062 §3, §6). So the reset for this scene follows any rehearsal, and the morning's checks sign in as Iida and decide nothing (`runbook.md`).

1. Home: "Matching is open for you." and under it "See people". The screen is People: one card at a time, as far as she likes (ADR-062 §1).
2. The first card is Henna's, labelled "Liked you": a like waits first in the queue, and never unlabelled (ADR-037). Under the name her town and "Near you": a distance is said in words on a card, never kilometres, and it stays what it was when her entry was written, whoever moves (ADR-061 §5). Pass, Later and Like are three round buttons at the bottom, never a swipe: Pass at the left with a cross, Like at the right with a heart, each with its word, and Later between them, with a bookmark, moves on, keeps the person on her Later list and costs nobody anything (ADR-062 §3). On her card there is no star: a star would only answer her like.
3. Like: "It's a match", and "Go to the conversation" opens it, empty but for the composer (ADR-038). Back returns to the queue.
4. The next card says "Matches your filters". Show the silver star on the first photo, "Shoot a star": a like with a mark, first in the other person's queue, one a calendar week (ADR-039). Pass, then Undo in the header: the card comes back with a check on Pass and "You passed on this person. You can change that until midnight." (ADR-034 §5). Like.
5. The third card: "Block or report" beside the name, the same dialog as anywhere (ADR-030 §11). Report and block, a reason, a few words, Send report; Done, and the card is gone.
6. The last card, then "That's everybody for now.", the short pool's offers if there are any, and one button, "What you seek", the same words for everybody (ADR-062 §11). No count, no countdown, and nothing says to come back tomorrow.

Katja, Minna and Riikka come nearest first (ADR-061 §6): each lives in a band of her own from Iida's home, Close, Around and Far, so the soft matches and the day's hash have nothing left to decide among them (`packages/db/src/seed/histories.ts`, and a test holds it to the list). Once a release carries faces for the population's pool (v2 has none), a population with faces written before the reset may put women of it whom Iida's pool takes in among them, and into her queue on later days too. A match and a report are final: `pnpm demo:reset` gives Iida her day anew.

## Scene 6: The moderation queue (2 min)

Noa Salmi's story uploaded two faces and four more pictures for the check (#142): no face, several people, text, and one whose EXIF carried a location (which the pipeline stripped, so it is a face like any other). On staging the check decides all of them itself (ADR-006 §2, #206, #253): the landscape, the page of text and the group picture are rejected with the reason in words, the faces and the EXIF one approved, and the queue stays empty, which is the point. Locally, where the check queues everything, the queue holds all but her first face: show the queue there.

1. The admin panel (the runbook says where; locally for this scene): sign in as the moderator through the bank.
2. The queue lists Noa's pictures: what the check saw (labels, faces), the picture, "Approve" and "Reject" with a reason from the list (no person, several people, text with contact details, and so on). Reject the one without a face as "no person".
3. In the app, as Noa (locally her button; on staging Nordea `DEMOUSER3`): "Your profile" → "Photos" shows the rejection with its reason in her language; on staging her three pictures say the same kind of thing without anybody having looked ("A profile photo has to show you", "A profile photo shows you alone"). On staging her card shows her faces and the EXIF one, and her profile is complete; locally her card shows the one approved face and the home card says her profile still lacks something (one of two).

## Scene 7: Refusals (1 min)

Locally. Two logins the product refuses, by the code that refuses anybody (TD-7).

- Marjatta Lund (her button): she deleted her account in her story. The sign-in says "You deleted your account recently. The earliest day for a new one: …" with the day thirty days after her story was written, as d.M.yyyy (#150).
- Reijo Salonen (his button): banned. "This person may not use Kumpa."

## Scene 8: The person's data (1 min)

As Sofia again (on staging, any member, for the export alone): Settings → the account card.

- "Your Kumpa data": the export, everything held about her, as JSON (ADR-007): the account, her home in words, never a code, the profile, the preferences and deal-breakers, every consent ever given, the photos with short-lived links.
- "Delete your account?" → "Delete everything": the erasure path. She is signed out; a sign-in within thirty days is refused with the date, as Marjatta's was. Locally only: on staging a deleted member is refused until the night's reset, and whoever signs in as them meanwhile, a store's reviewer included, is refused too.

Then `pnpm demo:reset` (locally) or the reset in the container (staging): everybody back to where they begin, the stories told anew.

## What is deliberately not shown

No swipes, no scores, no streaks, no list of "people who liked you" (a like shows as a labelled card in the queue, nothing more), no feed that does not end, no count of cards or of likes received (CLAUDE.md, Product constraints).
