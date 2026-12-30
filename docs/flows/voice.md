# The voice answer

<!-- draws
apps/mobile/app/profile/voice.tsx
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

One question answered aloud, in up to thirty seconds: how a person records it, in onboarding or from their profile, who listens to it before anybody else can, and how others hear it on the card. Nobody has to record one.

## Part 1: recording it

```mermaid
flowchart TB
  accTitle: The voice answer, part 1: recording it
  accDescr: The person picks one of the questions, records up to thirty seconds and listens to it before it goes anywhere. In onboarding the recording stays on the phone until the bank login has made an account, then goes up by itself; from the profile it goes up on Save. The API keeps the sound alone, in the place of any earlier recording, and hands it to the check of part 2. Until then only its owner hears it.
  subgraph person["The person"]
    s1(["Reaches Let them hear you in onboarding, or opens Voice answer on the profile"])
    s3["Picks a question, or asks for others"]
    s4["Taps to record, and taps again to stop"]
    s8["Listens to it; keeps it, or records again"]
    s9["Continue in onboarding, or Save on the profile"]
  end
  subgraph app["The app"]
    s2["Shows seven questions and the recorder"]
    s5{"May it use the microphone?"}
    s6["Says so, with the way to the phone's settings"]
    s7["Records on the phone, and stops by itself at thirty seconds"]
    s10{"An account yet?"}
    s11["Holds it on this phone until the bank login, as the photos are"]
    s12["Sends the recording and its question to the API"]
  end
  subgraph api["The API"]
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
  s10 -->|"no"| s11
  s11 --> s12
  s10 -->|"yes"| s12
  s12 --> s13
  s13 --> s14
```

### Steps

1. In onboarding the page comes after the questions answered in writing ([Onboarding](onboarding.md), step 33), for whoever took the offer to tell more, with "Ask me later" at the top. On the profile it is the row "Voice answer" under "Questions", which says the question answered, or "Not recorded"; its page says whether the recording is in review, on the card or not accepted.
2. "Let them hear you": "Pick a question and record up to 30 seconds." Seven questions, each a row with a circle, since one is answered; "Show other questions" brings seven others in their place, in an order this phone draws once and keeps. The first seven are the designers'. A question answered in writing is not among them. Under them the recorder: a round button, the time and what to do next.
3. The person picks one, and the page moves so that the recorder is in view. Until then the recorder says "Pick a question first" and does nothing. Picking another later keeps a recording already made.
4. The person taps the button, and taps it again to stop.
5. The first time, the phone asks for the microphone; the app never asks before this press. No: 6. Yes: 7.
6. "Kumpa can’t use the microphone. Allow it in the phone’s settings and try again.", with a button that opens the settings. A microphone another app holds says so too, and the press can be made again.
7. The time runs, and a tap stops it. It also stops at thirty seconds, when the app leaves the screen, and when a call takes the microphone; what was said until then is the recording. One shorter than a second is not kept: "That was too short. Try again."
8. The same place now plays the recording, and "Record again" throws it away for another.
9. "Continue" goes on; "Save" on the profile sends it. Leaving the profile's page with one that is not saved is asked about first.
10. No account yet, in onboarding before the bank: 11. An account: 12.
11. The recording lies in a folder of the app's own, in no backup, for the same thirty days as the photos, and goes with them (Onboarding, step 39). Once the bank login has made an account and the terms are on it, it goes up behind whatever the person is reading. One that does not get through is tried again by itself while the app runs (Onboarding, step 65), and until it is up the profile says "Not recorded".
12. The recording and its question go to the API together. A refusal says why, and the recording stays on the screen to be sent again.
13. The API copies the sound into a file of its own and lets the sent one go, so nothing a phone wrote beside the sound is kept. A new recording takes the place of the old one at once, which nobody hears any more, and whatever a like or a report named of the old one is gone.
14. The app says "Saved. Others can hear it once it’s approved." On to part 2.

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
23. The profile's page says which it is, and a rejection says why in words from a list and never what was heard. The person may record again at any time, and "Remove" takes the recording off at once.

## Part 3: on the card

```mermaid
flowchart TB
  accTitle: The voice answer, part 3: on the card
  accDescr: On the card the approved recording stands among the person's own words with its question, a play button and its length. A press asks the API for a link, which it gives to somebody the card was shown to while no block stands between them. The other person may name the voice answer in a like, or point at it in a report.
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

24. The voice answer takes its turn between the photos, after the first question answered in writing and before the bio: the question, a play button and the length. What is said is written nowhere.
25. Nothing plays, and nothing is asked for, before the press.
26. Asked at each new link. No: 28. Yes: 27.
27. The link works for fifteen minutes. Who asked, for which recording and when is kept for a year, then the night deletes it.
28. The press can be made again.
29. The recording plays with the ringer off too, and stops as the person leaves the card or the app.
30. A tap on the voice answer marks it for the like or the flower ([People](queue.md), step 16), and its owner reads "Liked your voice answer". "Block or report" lets a report point at it ([Report and block](report-and-block.md)).

## Where it lives

- Screens: the walk's page in [Walk.tsx](../../apps/mobile/src/features/identity/walk/Walk.tsx), the profile's [profile/voice.tsx](../../apps/mobile/app/profile/voice.tsx) ([VoiceScreen.tsx](../../apps/mobile/src/features/profile/VoiceScreen.tsx)), the recorder and the player in [media/voice](../../apps/mobile/src/features/media/voice/VoiceRecorder.tsx), the card in [ProfileCardView.tsx](../../apps/mobile/src/features/profile/ProfileCardView.tsx)
- Panel: [VoiceQueue.tsx](../../apps/admin/src/features/media/VoiceQueue.tsx)
- API: `GET`, `PUT` and `DELETE /voice` and `GET /voice/{id}/url` in [voice-routes.ts](../../apps/api/src/media/voice-routes.ts); the panel's `/admin/voices` routes in [voice-admin-routes.ts](../../apps/api/src/media/voice-admin-routes.ts); the file in [voice-file.ts](../../apps/api/src/media/voice-file.ts), the check in [voice-check.ts](../../apps/api/src/media/voice-check.ts)
- Spec: [voice.feature](../../features/media/voice.feature)
- ADRs: [ADR-086](../adr/086-the-voice-answer.md), [ADR-077](../adr/077-the-anchored-like.md) (a like names a part), [ADR-010](../adr/010-onboarding-and-consents.md) §23 (what is held before the bank)
- Rules: the register's [Voice answer](../decisions.md#voice-answer) rows

## History

- 2026-12-29 (the designers' "Let them hear you"): the voice answer: recorded in onboarding or from the profile, checked by a machine and, where it is unsure, by a moderator, and heard on the card on a press.
- 2026-12-29 (#922): a recording that does not go up after the bank is tried again by itself, and no longer lost after the second try.
