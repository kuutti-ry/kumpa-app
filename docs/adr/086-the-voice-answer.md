# ADR-086: The voice answer: one question answered aloud

- Status: accepted 2026-12-29 (#910, the maintainer's word "Accept ADR-086" in chat, with the thresholds, the ten checks a day and the list of words kept as they are; built as written here on his four answers of that day, quoted in the Decision: a machine listens first and a person where it is unsure; the hundred written questions and three of its own; nothing but the question and the player beside it; among the answers on the card, where a like can name it; the points left under "Open, the maintainer's" are his to confirm or change), amended 2027-01-01 (§1 and §2: asked after the bank, as the last but one of the questions that can be skipped, ADR-010 §28, #958; §2: on the card right after the key facts, before the bio, and §3: the owner's screen asks again while the machine listens, #975; the profile's row has a check mark once it is approved, #977; see History)
- Date: 2026-12-29
- Follows: TD-8 (what others see is checked first), TD-6 (what a verified stranger may learn before a match), TD-7 (what erasure removes), TD-4 (one vendor), TD-5 (the audit log), TD-17 (the panel is English), CLAUDE.md rules 4, 6 and 7, ADR-005 (the media bucket and signed links), ADR-006 (the photo check and its queue), ADR-008 (the log of links), ADR-009 (the profile), ADR-082 (installed builds). It amends ADR-007 (§1 and §3: what erasure deletes and the export carries), ADR-010 (§23: everything before the bank, which left the recording out until now), ADR-025 (§3: the panel's headers), ADR-030 (§13: what a report may point at), ADR-067 (§2: what the edge leaves uncounted) and ADR-077 (§1: what a like may name). It builds the designers' wireframe of December 2026, "Let them hear you"

## Context

The designers' wireframe of the onboarding has a page the app was built without: "Let them hear you", a question picked from a list and answered aloud in up to thirty seconds. ADR-010 §23 left it out on purpose, since a recording is a new kind of upload that others hear, and nothing here could check one. On 2026-12-29 the maintainer asked for it to be built as the designers drew it, and settled the four things the drawing leaves open.

A voice says more than a line of text: an accent, an age, a mood, sometimes a name in the background. It can also carry what a photo cannot, a phone number or a threat, and nobody can skim it. So it is optional, it is heard only by somebody who presses for it, and somebody or something has listened to it before that.

## Decision

1. **One question, answered once.** A person may have one voice answer. The questions are the hundred of the written answers (#891) and three of the voice's own: "A word in my dialect", "The song stuck in my head", "My worst joke" (the maintainer: "All hundred plus three"). Six stand on the page at a time (seven until 2027-01-01), the seven the designers draw before the rest, and a button brings six others in an order the phone keeps for itself, as the written ones have it. A question answered in writing is not offered here. It is asked after the bank, the last but one of the twelve screens that can each be skipped (ADR-010 §28, amended 2027-01-01); until then it stood before the bank, after the three written questions, for whoever had taken the offer to tell more. The profile has a row for it afterwards. It is no part of completeness: nobody's card waits for it.

2. **The file is the API's own (rule 4).** Nothing goes from the phone to the bucket.
   - The phone records plain samples, 16 kHz, one channel, 16 bits, at most thirty seconds and at least one, and nothing before the press. The microphone is asked for at that press. Recording ends at the second press, at thirty seconds, when the app leaves the screen, or when a call takes the microphone.
   - Rule 4 asks for an upload to be stripped, re-encoded and its original discarded. For sound that reads so: the API takes a WAV of exactly that format, copies its samples and nothing else under a header it writes itself, and lets the file that came go. A recorder's name, a date or a place written beside the sound is not copied. A WAV of plain samples has no decoder to run on the server and so none to attack, which a compressed format would.
   - The object is `media/<SHA-256>/voice.wav`, in the photos' bucket, under the photos' prefix, distribution and signed links. Thirty seconds are 960 kB, under the API's limit for a body.
   - A new recording takes the place of the old one, with an id of its own. What named the old one, a like or a report, names nothing of the new one.
   - A recording goes up when Continue leaves its screen; Skip and Back send nothing. One made before the bank, in a version of the app from before 2027-01-01, lies in the app's own cache, as the photos do, under the same thirty days and the same removals, and goes up by itself once the account holds the terms.
   - On the card it has a place among the answers: right after the key facts and before the bio (amended 2027-01-01, #975; after the first written one until then) (the maintainer: "Among the answers, can be liked"). It shows the question, a play button and the time, and no words of what is said (the maintainer: "Nothing, as drawn"). The link is asked for at the press and never before, and nothing plays by itself.

3. **A machine listens first, and a person where it is unsure** (the maintainer: "Machine first, person if unsure").
   - Amazon Transcribe, in the photos' region and account, turns the recording into text over its stream. Nothing is put in a bucket for it, no job is made and no transcript is stored there. The organisation's opt-out covers it, so AWS may not keep the sound to improve its services (ADR-006 §1).
   - The API reads the words in memory. A recording is approved at once when words were heard, Transcribe is sure enough of them and of the language, no long stretch goes without one, and they hold neither a way to be reached (the written rule's own test, digits said aloud, an address spelled out) nor a word of a short list (slurs, sex named outright, threats). Anything else waits for a moderator, who is told which of these it was.
   - Sure enough is asked of the passage of five words Transcribe was least sure of, not of an average, which would hide a part nobody understood behind a clear beginning; and a stretch without words may be music, a noise or a language Transcribe does not know.
   - The machine refuses nothing. A check that cannot run is one that is unsure, and so is one that was cut off: Transcribe's stream ends without a word when the connection goes, so what was heard counts only once every sample has gone and the last words are finished ones.
   - The words go nowhere: no column, no log line, no answer of the API carries them, and an error of the service is logged by its name alone, since its message may quote what it was sent. The log says how many doubts a check had and not which, which would say what kind of thing a person said.
   - The check runs after the upload's answer, since it takes as long as the recording. Until it ends only the owner hears the recording, and the profile's page of it asks again how it stands, every two seconds and thirty times at most (amended 2027-01-01, #975). One a restart cut short is looked at again by the night.
   - A person's eleventh recording of a day goes to a moderator without the machine, since every check is paid for by the second.
   - The thresholds are `matching_config`'s: `voice_check_word_confidence` 60, `voice_check_language_confidence` 50, `voice_check_quiet_seconds` 5, `voice_checks_per_day` 10. The switch is the photos' own, `moderation`: without it every recording waits for a person, as on a developer's computer.

4. **The panel.** A queue of its own, "Voice answers", with the photos' rules: oldest first, the reason chosen on purpose, every decision and every listen an audit row (`voice.listen`, `voice.approve`, `voice.reject`). Approve waits until the recording has begun to play. An approved one is taken down from the person's page or a report. One nobody listened to within `photo_queue_reject_days` is rejected by the night as not reviewed. The panel's CSP gains `media-src` for the API's origin alone.

5. **Who hears it, and what is kept.**
   - The owner hears it in any state. Another person hears an approved one, whose owner is active, on a card they were shown, with no block between the two: a photo's rule. Every refusal is the same 404.
   - A link lasts fifteen minutes and is logged with who asked, which recording and when (`voice_access`), so that a leak has a person behind it. The log is kept a year, as the photos' is, and then the night deletes it.
   - Erasure deletes the row, the file and the person's own lines of the log. The export carries the recording as a file, its question and state in words, and the person's lines of the log.

6. **Likes and reports.** A like may name the voice answer as it names a photo (ADR-077): the person liked reads "Liked your voice answer". Installed builds refuse a kind they do not know, so it travels under keys of its own (`likedYourVoice`, `voiceAnchors`) beside the ones they read (ADR-082). A report from a card may point at it, and the moderator opens that recording from the report.

## Consequences

- `expo-audio` is a native module, so the fingerprint of both platforms moves: a build from before gets no more updates over the air, and the page is seen first in the next store build. The microphone permission is new in both stores' forms.
- The privacy notice has to say that Kuutti holds a recording, that a machine turns it into text to check it, and which service does. That is the maintainer's wording, on the website first, with a new version of the notice (ADR-010 §4). Since 2026-12-29 the notice of `2026-12-3` says it, and the terms of `2026-12-1` cover recordings, which they did not.
- A recording is about ten times the size it would be compressed. At five thousand people it is under 5 GB.
- The instance role may call one more action, `transcribe:StartStreamTranscription`. Staging's boundary names that call and no other of Transcribe's (ADR-083 §5); production's lets it through as it is. Transcribe is paid for by the second of speech, a few cents a minute at most, and a recording is half a minute.
- Somebody who is deaf or hard of hearing learns that there is a recording and what was asked, and not what was said. The maintainer chose this on 2026-12-29 over a written line beside it. The question is always in words, and nothing of the match depends on the recording.

## Left out

- A daily limit on listening. Somebody who works through cards is already seen by the photos' own limits, since every card opens with them; a limit is due if the log shows recordings alone being gathered.
- A word to a person whose recording from before the bank did not go up after two tries. The profile lists it as not recorded.
- A waveform, which the designers do not draw.
- Recordings for the demo's invented people.

## Open, the maintainer's

1. (Accepting this record: answered on 2026-12-29, see History.)
2. (The two confidence lines, the five seconds without a word, the ten checks a day and the list of words in `apps/api/src/media/voice-words.ts`: kept as they are, 2026-12-29. They were an agent's proposals, made without hearing a real queue, and people's own recordings are the time to look at them again, #905.)
3. The audio lines of both stores' privacy forms (#905). (The privacy notice and the terms: answered on 2026-12-29, see Consequences.)
4. The Finnish and the Swedish of the new texts, for a native speaker, as #891's.
5. A recording a moderator took down can be sent again, and the machine, which found it clear the first time, approves it again. A photo has the same (ADR-006 §2). Sending such a person's next recording to a moderator would need the rejection to outlive the recording, also once its owner has removed it.

## Alternatives considered

**Every recording to a person.** No new service and no new line in the notice, but each waits for a volunteer, and the photos' queue already does. The maintainer chose the machine first.

**Transcribe's batch jobs.** They read from a bucket and leave a transcript to be deleted, and take minutes for a short file. The stream keeps nothing.

**AAC from the phone.** A tenth of the size. The server would need a decoder, which reads a stranger's file, and an encoder to make its own copy, as rule 4 asks. Neither is worth it for a megabyte.

**The words beside the player**, written by the person or by the machine. The first asks for the answer twice; the second shows a machine's mistakes under a person's name. The maintainer chose the drawing as it is.

## History

- 2026-12-29: written and built.
- 2026-12-29 (#910, the maintainer's word in chat): the privacy notice and the terms name recordings, on the site first (`kuutti-ry/kumpa-app-site`, its pull request 114); Open 3 keeps the stores' forms alone.
- 2026-12-29 (#910): the check tried on staging with nine recordings of a computer's voices, through `PUT /voice` and Transcribe's stream. Clear Finnish, Swedish and English, Finnish as it is spoken and an English answer of two seconds were approved; loud noise, a phone number in Finnish, an Instagram name in Swedish and silence waited for a person, each with one doubt. An answer came about a second after the recording's own length, and no check failed. Not shown by it: people's own speech, and a phone's microphone.
- 2026-12-29 (#910): accepted on the maintainer's word of this day in chat, "Accept ADR-086", with today's limits kept: his answer to the agent's question whether he accepts it with the 60 % and the 50 %, the five seconds, the ten checks a day and the list of words. No point changes.
- 2027-01-01 (#958, the maintainer's onboarding sheet): §1 and §2 amended. The question is asked after the bank, third, behind the ages and the relationship structure, since it is worth much to whoever reads the card and nobody has to answer it. The account exists by then, so the recording goes to the API with Continue, and the phone drops its file once the questions after the bank are through. An account that has an answer already, recorded before the bank in an older version of the app, is not asked again. What the check does, who hears it and where it stands on the card did not change.
- 2027-01-01 (#973): §1: six questions stand on the page at a time in place of seven, so that the recorder under them is in sight on an average phone. The designers' seven still come before the rest.
- 2027-01-01 (#973, the maintainer's words in chat that day, after walking the app: "voice is the screen before the bio (the last one)"): §1 amended. In onboarding the question comes last but one, after the pets and before the few words about oneself, where it was third.
- 2027-01-01 (#975, the maintainer's word of that day): §2 and §3 amended. §2: the voice answer and the bio, which nobody has to give and which say the most, come first of the person's own words on a card, right after the key facts (ADR-009 §7). §3: whoever has just saved a recording sees "On your card" come by itself: while the recording is being checked its page reads it again every two seconds, thirty times at most, which covers a recording of thirty seconds and the check's own time. It stops at any other state, one that goes on to a moderator among them; a read that fails is passed over; and on an iPhone, which has no live regions, "On your card" or why it was not accepted is said aloud, though never over an open recorder, which would hear it. The two seconds and the thirty times are the agent's. Nothing changes in the API.
- 2027-01-01 (#977, the maintainer's word of that day): the profile's row for the voice answer has a check mark once the recording is approved, as the other rows have once they are filled. Until then it had none, since nobody has to give one. While it is checked, waits for a moderator or was not accepted, it has no mark, and the row's page says which.
