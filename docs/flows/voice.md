# The voice answer

<!-- draws
apps/mobile/app/profile/voice.tsx
apps/mobile/src/features/identity/after/
apps/mobile/src/features/media/voice/
apps/mobile/src/features/profile/VoiceScreen.tsx
apps/mobile/src/lib/question-deck.ts
apps/api/src/media/voice.ts
apps/api/src/media/voice-file.ts
apps/api/src/media/voice-check.ts
apps/api/src/media/voice-words.ts
apps/api/src/media/voice-repo.ts
apps/api/src/media/voice-routes.ts
apps/api/src/media/voice-admin-routes.ts
apps/admin/src/features/media/VoiceQueue.tsx
apps/admin/src/features/media/Listen.tsx
packages/schema/src/voice.ts
packages/i18n/src/voice.ts
-->

One question answered aloud, in up to thirty seconds: how a person records it, among onboarding's extra questions or from their profile, who listens to it before anybody else can, and how others hear it on the card. Nobody has to record one.

## Part 1: recording it

```mermaid
flowchart TB
  accTitle: The voice answer, part 1: recording it
  accDescr: The person picks one of the questions, records up to thirty seconds and listens to it before it goes anywhere. Among onboarding's extra questions, which come after the bank, it goes up on Continue, and without one the button says Skip; from the profile it goes up on Save. One the API does not take stays on the screen to be sent again. The API keeps the sound alone, in the place of any earlier recording, and hands it to the check of part 2. Until then only its owner hears it.
  subgraph person["The person"]
    s1(["Reaches Let them hear you among the extra questions, or opens Voice answer on the profile"])
    s3["Picks a question, or asks for others"]
    s4["Taps to record, and taps again to stop"]
    s8["Listens to it; keeps it, or records again"]
    s9["Continue in onboarding, or Save on the profile"]
  end
  subgraph app["The app"]
    s2["Shows six questions and the recorder"]
    s5{"May it use the microphone?"}
    s6["Says so, with the way to the phone's settings"]
    s7["Records on the phone, and stops by itself at thirty seconds"]
    s10["Sends the recording and its question to the API"]
    s12["Says why not, and keeps the recording on the screen"]
  end
  subgraph api["The API"]
    s11{"Did it arrive, and is it a recording it can use?"}
    s13["Keeps the sound alone, in the place of an earlier one"]
    s14(["Part 2: somebody listens first"])
  end
  s1 --> s2
  s2 --> s3
  s3 --> s4
  s4 --> s5
  s5 -->|"no"| s6
  s6 --> s4
  s5 -->|"yes"| s7
  s7 --> s8
  s8 --> s9
  s9 --> s10
  s10 --> s11
  s11 -->|"no"| s12
  s12 -->|"tries again"| s9
  s11 -->|"yes"| s13
  s13 --> s14
```

### Steps

1. In onboarding the page is one of the extra questions a new account is asked after the bank ([Onboarding](onboarding.md), step 80), whose button says "Skip" until there is a recording, and goes on. On the profile it is the row "Voice answer" under "Questions", which says the question answered, or "Not recorded"; its page says whether the recording is in review, on the card or not accepted, and by itself when the machine's check ends (step 23).
2. "Let them hear you": "Pick a question and answer it out loud, up to 30 seconds." Six questions, each a row with a circle, since one is answered; the button with two arrows in a circle in the corner, "Show other questions" to a screen reader, as the written questions have it, brings six others in their place, in an order this phone draws once and keeps. The designers' seven come before the rest. A question answered in writing is not among them. Under them the recorder: a round button, the time and what to do next.
3. The person picks one, and the page moves so that the recorder is in view. Until then the recorder says "Pick a question first" and does nothing. Picking another later keeps a recording already made.
4. The person taps the button, and taps it again to stop.
5. The first time, the phone asks for the microphone; the app never asks before this press. No: 6. Yes: 7.
6. "Kumpa can’t use the microphone. Allow it in the phone’s settings and try again.", with a button that opens the settings. A microphone another app holds says so too, and the press can be made again.
7. The time runs, and a tap stops it. It also stops at thirty seconds, when the app leaves the screen, and when a call takes the microphone; what was said until then is the recording. One shorter than a second is not kept: "That was too short. Try again."
8. The same place now plays the recording, and "Record again" throws it away for another.
9. "Continue" in onboarding, or "Save" on the profile, sends it. "Back", on the page in onboarding, drops it. Leaving the profile's page with one that is not saved is asked about first.
10. The recording and its question go to the API together, and the screen waits for the answer, in onboarding too: the recording is on this page alone, and one that failed behind the next question would be lost.
11. Can the API use it: a sound it can read, neither too short nor too long? No, or no answer came: 12. Yes: 13. A recording that an older app took before the bank, and held on the phone as it held the photos, is sent here by itself after the sign-in, and again until it is up, with nothing said of it (Onboarding, step 60); until then the profile says "Not recorded".
12. The screen says why, and the recording stays on it: sent again with the same button (9), or in onboarding left with "Continue without this".
13. The API copies the sound into a file of its own and lets the sent one go, so nothing a phone wrote beside the sound is kept. A new recording takes the place of the old one at once, which nobody hears any more, and whatever a like or a report named of the old one is gone.
14. The profile says "Saved. Others can hear it once it’s approved."; onboarding shows the next question. On to part 2.

## Part 2: somebody listens first

```mermaid
flowchart TB
  accTitle: The voice answer, part 2: somebody listens first
  accDescr: A machine turns the recording into words and approves what it is sure of. What it is unsure of, or could not check, waits for a moderator, who hears it and approves it or rejects it for a reason. One nobody listened to in time is rejected by the night as not reviewed. The owner reads the outcome on their profile.
  subgraph api["The API"]
    s15["Has the words in it recognised, and keeps none of them"]
    s16{"Heard clearly, and nothing to listen for?"}
    s17["Approves it"]
  end
  subgraph admin["The admin panel"]
    s18{{"Voice answers: waits for a moderator, oldest first"}}
  end
  subgraph moderator["A moderator"]
    s19["Listens to it"]
    s20{"Fine for the card?"}
    s21["Rejects it, with a reason"]
  end
  subgraph night["The night's jobs"]
    s22["Rejects it as not reviewed"]
  end
  subgraph person["The person"]
    s23(["Reads On your card, or why it was not accepted, and may record again"])
  end
  s15 --> s16
  s16 -->|"yes"| s17
  s16 -->|"no, or the check could not run"| s18
  s18 --> s19
  s18 -->|"nobody within photo_queue_reject_days"| s22
  s19 --> s20
  s20 -->|"yes"| s17
  s20 -->|"no"| s21
  s17 --> s23
  s21 --> s23
  s22 --> s23
```

### Steps

15. After the upload, while the person goes on, a service of AWS's turns the recording into words, in Finnish, Swedish or English. The API reads them and keeps none: not in the database, not in a log line. A person who has recorded more than `voice_checks_per_day` times that day goes straight to 18.
16. The whole recording was listened to and words were heard; the service is at least `voice_check_word_confidence` sure of the passage it understood worst and `voice_check_language_confidence` of the language; no stretch without a word is longer than `voice_check_quiet_seconds`; nothing sounds like a way to reach the person (a number said aloud, an address spelled out) and no word is on a short list. All of it: 17. Anything else, a service that is away among it: 18. The machine never refuses a recording.
17. Approved: others may hear it (part 3).
18. "Voice answers" on the panel, each with its question, its length, when it was recorded, the way to the person's page and "Why it waits for a person". Nothing plays by itself.
19. The moderator chooses "Listen", which is written to the audit log. "Approve" opens once the recording has begun to play.
20. Yes: 17. No: 21. Either is written to the audit log.
21. "Reject…" asks for a reason, chosen on purpose: contact details, hateful or degrading, sexual content, a threat, not the person's own voice, nothing to hear, or other. An approved recording is taken down the same way from the person's page or from a report ([Moderation](moderation.md), steps 25 and 83).
22. The night rejects what waited longer than `photo_queue_reject_days`, as it does photos.
23. The profile's page says which it is, and a rejection says why in words from a list and never what was heard. While the machine is still listening, the open page asks again every few seconds for about a minute, so that somebody who has just saved a recording sees "On your card" come by itself; one that goes on to a moderator stays in review. The person may record again at any time, and "Remove" takes the recording off at once.

## Part 3: on the card

```mermaid
flowchart TB
  accTitle: The voice answer, part 3: on the card
  accDescr: On the card the approved recording comes first of the person's own words, with its question, a play button and its length. A press asks the API for a link, which it gives to somebody the card was shown to while no block stands between them. The other person may name the voice answer in a like, or point at it in a report.
  subgraph other["The other person"]
    s24(["Scrolls to the voice answer on the card"])
    s25["Presses play"]
    s29["Listens; a second press pauses"]
    s30(["May like it, or report it"])
  end
  subgraph api["The API"]
    s26{"Shown this card, its owner here, and no block?"}
    s27["Gives a link for fifteen minutes, and notes who asked"]
  end
  subgraph app["The app"]
    s28(["Says This didn't play. Try again."])
  end
  s24 --> s25
  s25 --> s26
  s26 -->|"no"| s28
  s26 -->|"yes"| s27
  s27 --> s29
  s29 --> s30
```

### Steps

24. The voice answer comes first of the person's own words, right after the key answers and before the bio: the question, a play button and the length. What is said is written nowhere.
25. Nothing plays, and nothing is asked for, before the press.
26. Asked at each new link. No: 28. Yes: 27.
27. The link works for fifteen minutes. Who asked, for which recording and when is kept for a year, then the night deletes it.
28. The press can be made again.
29. The recording plays with the ringer off too, and stops as the person leaves the card or the app.
30. A tap on the voice answer marks it for the like or the star ([People](queue.md), step 16), and its owner reads "Liked your voice answer". "Block or report" lets a report point at it ([Report and block](report-and-block.md)).

## Where it lives

- Screens: the page among the extra questions in [After.tsx](../../apps/mobile/src/features/identity/after/After.tsx), the profile's [profile/voice.tsx](../../apps/mobile/app/profile/voice.tsx) ([VoiceScreen.tsx](../../apps/mobile/src/features/profile/VoiceScreen.tsx)), the recorder and the player in [media/voice](../../apps/mobile/src/features/media/voice/VoiceRecorder.tsx), the card in [ProfileCardView.tsx](../../apps/mobile/src/features/profile/ProfileCardView.tsx)
- Panel: [VoiceQueue.tsx](../../apps/admin/src/features/media/VoiceQueue.tsx)
- API: `GET`, `PUT` and `DELETE /voice` and `GET /voice/{id}/url` in [voice-routes.ts](../../apps/api/src/media/voice-routes.ts); the panel's `/admin/voices` routes in [voice-admin-routes.ts](../../apps/api/src/media/voice-admin-routes.ts); the file in [voice-file.ts](../../apps/api/src/media/voice-file.ts), the check in [voice-check.ts](../../apps/api/src/media/voice-check.ts)
- Spec: [voice.feature](../../features/media/voice.feature)
- ADRs: [ADR-086](../adr/086-the-voice-answer.md), [ADR-077](../adr/077-the-anchored-like.md) (a like names a part), [ADR-010](../adr/010-onboarding-and-consents.md) §28 (the extra questions after the bank)
- Rules: the register's [Voice answer](../decisions.md#voice-answer) rows

## History

- 2026-12-29 (the designers' "Let them hear you"): the voice answer: recorded in onboarding or from the profile, checked by a machine and, where it is unsure, by a moderator, and heard on the card on a press.
- 2026-12-29 (#922): a recording that does not go up after the bank is tried again by itself, and no longer lost after the second try.
- 2027-01-01 (#958): in onboarding the voice answer is recorded after the bank, as one of the extra questions, and goes up on Continue; nothing is recorded before there is an account. Other questions come with the written questions' button, two arrows in a circle, where words stood under the list.
- 2027-01-01 (#973): six questions at a time in place of seven, so that the recorder is in sight without scrolling on an average phone.
- 2027-01-01 (#975): on the card the voice answer and the bio come first of the person's own words, right after the key answers. The profile's page says by itself when the machine has approved a recording just saved.
- 2027-01-01 (#977): the profile's row "Voice answer" has a check mark once the recording is approved.
