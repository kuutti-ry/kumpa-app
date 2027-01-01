# Photos

<!-- draws
apps/mobile/app/photos/index.tsx
apps/mobile/app/photos/[id].tsx
apps/mobile/src/features/media/PhotosScreen.tsx
apps/mobile/src/features/media/usePhotos.ts
apps/mobile/src/features/media/pick.ts
apps/mobile/src/features/media/localCheck.ts
apps/mobile/src/features/media/useDragOrder.ts
apps/mobile/src/features/media/CaptionDialog.tsx
apps/mobile/src/features/media/tips.tsx
apps/mobile/src/features/media/PhotoZoomScreen.tsx
apps/mobile/src/features/settings/PhotoDescriptionChoices.tsx
apps/api/src/media/routes.ts
apps/api/src/media/photos.ts
apps/api/src/media/moderation.ts
apps/api/src/media/admin-routes.ts
apps/api/src/media/erasure.ts
apps/api/src/safety/photo-check.ts
apps/api/src/profile/completeness.ts
apps/admin/src/features/media/PhotoQueue.tsx
apps/admin/src/features/safety/TakeDown.tsx
-->

How a person adds photos to their profile, what the automatic check and the moderators do with each one before anyone else sees it, what an approved photo opens, and how a moderator takes one down later. Two people go through it: the owner of the photos, in the app, and a moderator, in the admin panel. Photos sent in a conversation are the chat's ([Chat](chat.md#part-2-a-photo)), and a newcomer's first photos are [Onboarding](onboarding.md#part-2-before-the-bank-whom-you-look-for-the-photos-and-the-questions)'s: picked before the bank, each with a caption if they like, kept on the phone, and sent up after it through the same pipeline as every photo here (part 1, from step 5), with the photos step, this screen under the step's own heading, for what is still missing ([part 4](onboarding.md#part-4-after-the-bank-photos-that-did-not-go-up-and-anything-still-open)).

## Part 1: adding a photo

```mermaid
flowchart TB
  accTitle: Photos, part 1: adding a photo
  accDescr: The person opens Your photos from the profile and, below the limit of max_photos, picks as many pictures from the phone's library as there is room for, cutting and turning one picked alone. The app sends a copy of each, in the order picked, one after another, without its camera and location data, and the API refuses what it cannot use or has no room for, or makes three sizes of a clean copy, keeps no original and hands the photo to the automatic check.
  subgraph person["The person"]
    s1(["Opens Your photos, the Photos row of Your profile"])
    s4["Chooses Add a photo and picks pictures from the phone's library, as many as there is room for; one picked alone is cut and turned first"]
  end
  subgraph app["The app"]
    s2{"Fewer photos than max_photos?"}
    s3(["Add a photo is unavailable, with the count beside it, until a photo is removed"])
    s5["The phone's own nudity check: not built yet, every picture passes, #184"]:::notbuilt
    s6["Saves a copy without the picture's camera and location data"]
    s7["Sends each in turn, saying Uploading… with the percent, and which of how many"]
    s9(["Says why in words, and nothing of the picture is kept"])
  end
  subgraph api["The API"]
    s8{"Can it use the picture, and is there room for it?"}
    s10["Makes three sizes of a clean copy and keeps no original"]
    s11["Keeps the photo, seen by its owner only, for the check: part 2"]
  end
  s1 --> s2
  s2 -->|"yes"| s4
  s2 -->|"no"| s3
  s4 --> s5
  s5 --> s6
  s6 --> s7
  s7 --> s8
  s8 -->|"no"| s9
  s8 -->|"yes"| s10
  s10 --> s11
  classDef notbuilt stroke-dasharray: 5 5
```

### Steps

1. The person opens "Your photos" from "Your profile", its "Photos" row, starred as "Required" ([Profile](profile.md#part-1-the-profile-and-a-section)). The screen says "Hold a photo and drag it to change the order. A new photo is checked before anyone else sees it." Below the limit the count of photos is not drawn: a screen reader hears it each time it changes, the one word that a photo landed. The arrow at the top, "Back to your profile", and "Done" at the end both go back; the screen has no back gesture, which the drag would start. Onboarding's photos step is this screen with no arrow, a line of its own on how many photos to add and which to start with, and its Continue the way on; once the photos could not be read or one did not go up, "Continue without this" stands under it while two do not count ([Onboarding](onboarding.md), step 70).
2. Does the person have fewer photos than `max_photos`? Every photo counts, one not accepted too. Yes: 4. No: 3.
3. Above "Add a photo" stands how many photos there are, of at most `max_photos`, and the button is unavailable; removing a photo (step 59) makes room. The flow ends here.
4. The person chooses "Add a photo" and picks pictures from the phone's photo library, as many as `max_photos` still leaves room for, in the order they want them; the app offers no camera, and says nothing until the upload starts. Each picture goes through steps 5 to 11 in the order picked, one after another. A picture picked alone opens under "Crop and rotate" first: the frame has the card's shape, the picture is moved, enlarged and turned in it, and there is no filter. "Done" sends what stands in the frame, and what was cut away never leaves the phone; closing it adds nothing. Several picked together skip it. A picture that is among the person's photos already, as the phone remembers the files it sent, is not added again, and the app says "You’ve already added this photo.", or how many of those picked; one the check took out can be added again. A cancelled choice changes nothing; when the app may not open the photos, it says "Kumpa could not open your photos. Allow access in the phone's settings and try again." Each notice of this screen closes with "OK".
5. Not built yet (#184): the phone's own nudity check, which would refuse a nude picture before anything is sent, with "This photo cannot be used.", or, when several were picked, the others going on, once at the end, "One of the photos cannot be used." or "2 of the photos cannot be used.". Until the native build carries it, every picture passes.
6. The app saves a copy of the picture, no larger than the size it uploads, without the camera and location data the original carried, and deletes the copy the phone's picker made for it. The picture in the person's library is never touched.
7. The app sends the copy, saying "Uploading…" with the percent, or, when several were picked, "Uploading photo 1 of 3…" with the percent of that one. Each lands in the grid as its upload ends. If the person is signed out meanwhile, the photos still to go are not sent. Sent, refused or failed, the app then deletes its own copy.
8. Can the API use the picture, and is there room for it? It must be a JPEG, PNG or WebP it can read and not too large, the account must have fewer than `max_photos` photos, and the API must not be busy with too many photos at once. Yes: 10. No: 9.
9. The app says why in words, such as "The photo is too large. Choose a smaller picture.", "This file is not a photo Kumpa can use. Choose a JPEG, PNG or WebP picture.", "You already have the maximum number of photos. Remove one to add another." or "Many photos are being processed right now. Try again in a moment."; anything else, "That didn’t work. Try again." When several were picked, the rest are not sent, and those that landed before it stay. Nothing of the picture is kept: what a failure left in storage the API removes, and what even that misses the night sweeps (step 62). The flow ends here.
10. The API makes three sizes of a clean copy (a small one for the grid, the card's, and the full size), with none of the original's metadata, and keeps no original.
11. Has the person this very picture already, and not as one that was taken out? Then the API answers with the photo that is there, adds nothing, and the app says that it was there. Otherwise it keeps the photo last in the person's order, seen by its owner only, and hands it to the automatic check at once: part 2.

## Part 2: the automatic check

```mermaid
flowchart TB
  accTitle: Photos, part 2: the automatic check
  accDescr: The automatic check looks at the new photo and the API keeps what it saw as the automatic description. Under a closer look the lines are stricter. One face and nothing flagged is approved, and its tile says nothing more. A hard label past its reject line, no face or several faces is rejected with the reason in words, and a hard label leaves a note. Anything the check is unsure of goes to a moderator, In review. A check that does not answer leaves the photo In review for the night to look again.
  subgraph app["The app"]
    s14["The tile is dimmed under an hourglass and says In review"]
    s21(["The tile says nothing more: a photo that is through has no word, part 4"])
    s24(["The tile says Not accepted, and why in words: part 3"])
    s26(["The tile is dimmed under an hourglass and says In review: part 6"])
  end
  subgraph api["The API"]
    s12["The automatic check looks at the photo"]
    s13{"Did the check answer?"}
    s16["Keeps what the check saw as the automatic description"]
    s17{"Under a closer look?"}
    s18["Uses stricter lines: every hard group rejects from photo_closer_look_reject"]
    s19{"What is the check sure of?"}
    s20["Approves the photo"]
    s22["Rejects the photo, with a reason from a closed list"]
    s23["Leaves a note of its kind and time, when the usual lines were sure of a hard label"]
    s25["Queues the photo for a person"]
  end
  subgraph night["The night's jobs"]
    s15{{"Look again at every photo the check never answered"}}
  end
  s12 --> s13
  s13 -->|"no"| s14
  s14 --> s15
  s15 --> s12
  s13 -->|"yes"| s16
  s16 --> s17
  s17 -->|"yes"| s18
  s17 -->|"no"| s19
  s18 --> s19
  s19 -->|"one face, nothing flagged"| s20
  s20 --> s21
  s19 -->|"a hard label at its reject line, no face, or several faces"| s22
  s22 --> s23
  s23 --> s24
  s19 -->|"unsure"| s25
  s25 --> s26
```

### Steps

12. The automatic check (Amazon Rekognition) looks at the card-size copy: what it shows, the faces in it, and the settings and objects a description may name. The upload waits for its answer, so the app shows the outcome as soon as the upload ends.
13. Did the check answer? Yes: 16. No (it failed or could not be reached): 14.
14. The photo waits, seen by nobody else; its tile is dimmed under an hourglass and says "In review".
15. The night's jobs give every photo the check never answered one more look, from its stored card size: back to 12. Nothing ever becomes visible by waiting.
16. The API keeps the automatic description of what the check saw: how many people, indoors or outdoors, the setting, a smile, glasses or sunglasses, a beard or a moustache, an activity or an object, each only from `photo_description_confidence_min`, and never gender, age, emotion or looks. It is kept as a list of fixed items that each reader's app says in their own language, it decides nothing, and it goes with the photo. Where no automatic check is set up, as on a developer's machine, there is nothing to describe.
17. Is the person under a closer look? That is when the check has left `photo_closer_look_attempts` notes (step 23) within `photo_closer_look_window_days`; it lasts `photo_closer_look_days` from the last of them, and nobody is told. Yes: 18. No: 19.
18. Every hard group (nudity, violence, a disturbing picture, hate) rejects from `photo_closer_look_reject` instead of its usual line, where that is lower.
19. What is the check sure of? Each hard group has two lines: from `photo_moderation_nudity_review` a person is asked and from `photo_moderation_nudity_reject` the check rejects, and likewise the pairs for violence, disturbing and hate. A face counts from `photo_moderation_face_threshold`, and a label the check does not know asks a person from `photo_moderation_label_threshold`. Swimwear, a bare chest, alcohol, a middle finger and the like never hold a photo back. One face and nothing flagged: 20. A hard label at or above its reject line, no face at all, or more than one face: 22. Unsure (a hard label between its two lines, a label it does not know, or faces found but none sure): 25. Where no automatic check is set up, every photo is unsure.
20. The API approves the photo.
21. The tile loses its hourglass and says nothing more: a photo that is through has no word of its own: part 4.
22. The API rejects the photo itself, with a reason from a closed list and never a label's name: nudity, violence or weapons, "other" for something disturbing or hateful, no person ("Not accepted. A profile photo has to show you.") or several people ("Not accepted. Only you should appear in your profile photos.").
23. When the usual lines were sure of a hard label, the API leaves a note of its kind and time, nothing of the picture; what only the closer look rejected leaves none. The night drops a note once it is older than the retention the code holds it to, and the notes go with the account; they are never shown in the admin panel, and the person reads them in plain words in their copy of their data. Nothing else follows from them: a ban stays a person's decision.
24. The tile says why, such as "Not accepted. Photos with nudity cannot be used on Kumpa.", or "Not accepted" where there is no reason to give: part 3.
25. The API queues the photo for a person.
26. The tile is dimmed under an hourglass and says "In review", the same words as while the check had not answered; nobody else sees it: part 6.

## Part 3: asking a person to look

```mermaid
flowchart TB
  accTitle: Photos, part 3: asking a person to look
  accDescr: Under a photo the check itself rejected, the person may ask a person to look, once, unless the check was very sure of nudity. The photo goes back to the moderators' queue, marked as appealed. Otherwise the person removes it and tries another.
  subgraph person["The person"]
    s27(["Reads Not accepted, and why, under a photo"])
    s29(["Removes it and tries another photo"])
    s30["Chooses Ask a person to look"]
  end
  subgraph app["The app"]
    s28{"Does the tile offer Ask a person to look?"}
    s32(["The tile says In review, under an hourglass: part 6"])
  end
  subgraph api["The API"]
    s31["Queues the photo again, marked as appealed, and refuses a second ask"]
  end
  s27 --> s28
  s28 -->|"no"| s29
  s28 -->|"yes"| s30
  s30 --> s31
  s31 --> s32
```

### Steps

27. The person reads why under a photo in "Your photos", such as "Not accepted. A profile photo has to show you." A rejected photo stays in their list, seen by nobody else, until they remove it.
28. Does the tile offer "Ask a person to look"? Only under the check's own rejection, never over a nudity label at or above `photo_moderation_nudity_no_appeal` (so no moderator is sent a picture the check was that sure of), and only once; a moderator's rejection, a take-down and the night's rejection offer none. Yes: 30. No: 29.
29. The person removes the photo (step 59) and tries another. The flow ends here.
30. The person chooses "Ask a person to look".
31. The API puts the photo back in the queue, marked as appealed. A second ask is refused with "You can’t request a moderator review for this photo. Remove it and try another one."
32. The tile says "In review" under an hourglass again: part 6. If a moderator approves it, the check's note on it (step 23) goes and counts toward no closer look.

## Part 4: what an approved photo opens

```mermaid
flowchart TB
  accTitle: Photos, part 4: what an approved photo opens
  accDescr: An approved photo is the only kind anybody else is given. The card shows the approved ones in the person's order, and the tips come from what the check saw. With the approved photos a finished profile needs and the rest done, home says so at once, and matching opens for the person as soon as an admin has opened it. Others then meet the card in People, its approved photos down the card, and are given the thumb and the card size only, never the full size.
  subgraph person["The person"]
    s33(["Has a photo approved"])
    s39(["Adds more photos, or waits for those in review"])
  end
  subgraph app["The app"]
    s34["Takes In review and its hourglass off the photo, and puts an open eye on it"]
    s35["Your card shows the approved photos only, in the person's order"]
    s36["Shows one tip at a time by the photos, if one applies"]
    s38["Your profile lists what is missing, and so does home's matching card, with Your profile"]
    s40(["Home's matching card says the profile is finished, and whether matching is open: see People on Kumpa"])
  end
  subgraph api["The API"]
    s37{"The approved photos a finished profile needs, and the rest done?"}
  end
  subgraph other["The other person"]
    s41["Meets the card in People or Your choices, its approved photos down the card"]
    s42(["Is given the thumb and the card size of a card they were shown, never the full size"])
  end
  s33 --> s34
  s34 --> s35
  s35 --> s36
  s36 --> s37
  s37 -->|"no"| s38
  s38 --> s39
  s37 -->|"yes"| s40
  s40 -->|"once matching is open"| s41
  s41 --> s42
```

### Steps

33. A photo of the person is approved, by the check (step 20) or by a moderator (step 72). Only an approved photo is ever given to another person in the app; a moderator sees the others in the queue (part 6).
34. In "Your photos" the photo loses "In review" and its hourglass, and an open eye stands on it, in the corner across from the cross (part 8). No photo is marked or chosen as the main one: they stand in the person's order, and the first others see is the first approved one in it that is not hidden.
35. "See your card", the eye at the top of "Your profile", opens "Your card" with the approved photos only, none that is hidden, in the person's order down the card, each with its caption under the picture in one frame and, where the setting asks, its automatic description under the frame. The rest of the card is [Profile](profile.md#part-3-the-card-as-others-see-it)'s.
36. "Your photos" shows one tip at a time by the photos, under "A tip for your photos", when one applies: the API reads it from what the check saw in the approved photos (sunglasses, a mirror selfie, a tight crop, poor light, a blur, other people, and on the first photo a lot of skin or a fish), each against its `photo_tip_` line in `matching_config`, and suggests more photos below `photo_tip_photos_suggested`, a photo in review and one the person hides counted among them. A tip about the first photo is said once for that photo, and a tip about every photo once for the photos there are, so a new order brings none back and a photo added or removed says it again; both are remembered on the phone, "Got it" or not. It is advice only and never holds a photo back.
37. Does the profile have the approved photos a finished profile needs, a number the code fixes ([ADR-009](../adr/009-profile-and-card.md) §4; how many onboarding's photos step asks for is under [Onboarding's Open](onboarding.md#open)), in sight, and the rest of it done: a name, the height, the education level, a language, whom one seeks, the age window and enough answered questions? Yes: 40. No: 38.
38. "Your profile" lists what is missing under "Before your card can be shown", the approved photos among it, and so does "Your card" over the card; home's matching card says "Complete your profile before you start matching." over the same lines, with "Your profile" on it. Once the photos sent will be enough when their check is over, the line reads "Your photos are in review", and home, with nothing else missing, says "Your profile is finished. Your photos are in review." in place of the lines.
39. The person adds more photos (part 1) or waits for those in review. The flow ends here.
40. Home's matching card asks again whenever home or the app comes to the front, so nothing waits for the night: "Your profile is finished. Matching has not opened yet." until an admin opens matching, then "Matching is open for you." with "See people" ([People on Kumpa](people-on-kuutti.md#part-1-what-home-shows)). "Your card" now says "This is what others see."
41. Once matching is open, the card, with its approved photos only, comes into the People of whoever it fits, both ways, and into the Later list of whoever put the person there ([the queue](queue.md#part-2-a-card-and-its-decision), [the Later list](queue.md#part-4-the-later-list)): the photos down the card in the person's order, each asked for only when it first comes into sight. The first of them is also the person's face in a conversation list ([Chat](chat.md)), and a row of Your choices, the Later list and the people liked alike, shows the first approved photo the viewer was shown. To the person, their own first photo is the round button at the top right of the main screens, the way to their profile, and there one that is still being checked stands where none is approved.
42. Another person is given the thumb and the card size of an approved photo on a card the server showed them, while its owner is active and no block stands between the two, each fetch counted against the day's `photo_fetches_per_day` for its size, and never the full size, which is the owner's alone ([ADR-056](../adr/056-attestation-later-no-screenshot-notice.md) §3). A photo taken down (part 7), refused, removed or hidden by its owner (part 8) is given to nobody from then on, and the photos of an owner on a break, shadow-banned, suspended or banned are given to nobody meanwhile. The flow ends here.

## Part 5: captions, order, full size, descriptions and removing

```mermaid
flowchart TB
  accTitle: Photos, part 5: captions, order, full size, descriptions and removing
  accDescr: In the grid the person can give a photo a caption from a list, change the order by dragging a tile or with the tile's accessibility actions, hide a photo or show it again (part 8), open a photo full size within the day's fetches, show the automatic descriptions under the photos from Settings, and remove a photo after a confirmation. What a removal leaves in storage, the night sweeps.
  subgraph person["The person"]
    s43(["Has photos in the grid of Your photos"])
    s44{"What does the person do?"}
    s48["Holds a tile and drags it, or uses its actions Move earlier and Move later"]
    s57["Opens Photo descriptions in Settings and turns on Show under photos"]
    s90(["Presses the eye on an approved photo: part 8"])
    s60{"Remove photo, or Keep it?"}
  end
  subgraph app["The app"]
    s45["Offers a caption for the photo: a line from a list, or No caption"]
    s47(["Shows the line on the tile, and others read it in their own language"])
    s49["Moves the tile at once and sends the new order once, on the drop"]
    s52(["Reloads the order and asks to try the move again"])
    s53["Opens the photo full size and asks for that size"]
    s55(["Shows it full size, with its caption and automatic description"])
    s56(["Explains the daily viewing limit and when photos are available again"])
    s58(["Shows each photo's automatic description under it, a choice kept on this phone"])
    s59["Asks Remove this photo? It cannot be brought back"]
  end
  subgraph api["The API"]
    s46["Keeps the line's key, never words the person typed"]
    s50{"Does the order name every photo once?"}
    s51(["Keeps the order, which is the card's"])
    s54{"Within the day's photo_fetches_per_day?"}
    s61["Deletes the photo and its description, and its stored sizes unless another photo shares them"]
  end
  subgraph night["The night's jobs"]
    s62(["Deletes the stored sizes no photo names any more, once they are a day old"])
  end
  s43 --> s44
  s44 -->|"caption"| s45
  s45 --> s46
  s46 --> s47
  s44 -->|"order"| s48
  s48 --> s49
  s49 --> s50
  s50 -->|"yes"| s51
  s50 -->|"no"| s52
  s44 -->|"hide or show"| s90
  s44 -->|"open"| s53
  s53 --> s54
  s54 -->|"yes"| s55
  s54 -->|"no"| s56
  s44 -->|"descriptions"| s57
  s57 --> s58
  s44 -->|"remove"| s59
  s59 --> s60
  s60 -->|"Remove photo"| s61
  s60 -->|"Keep it"| s43
  s61 -->|"what a failed delete leaves"| s62
```

### Steps

43. The person has photos in the grid of "Your photos". At the largest text sizes the tiles take the whole width, one under another.
44. What does the person do? Give a photo a caption: 45. Change the order: 48. Hide one from others, or show it again: 90. Open a photo: 53. Show the automatic descriptions: 57. Remove a photo: 59.
45. The small plus on the photo, a tick once there is a caption, opens "A caption for photo" and the photo's number: one line from a list ("Taken recently", "An old favourite", "Me in my element" and more), or "No caption"; the chosen line is marked in text.
46. The API keeps the line's key, never words the person typed, so there is nothing to check.
47. The tile shows the line; others read it on the card in their own language, under the picture and inside the photo's frame, and a screen reader says it with the photo. When it does not save, the app says "That didn’t work. Try again." The flow ends here.
48. The person holds a tile and drags it to its new place, or, with a screen reader or a switch, uses the tile's actions "Move earlier" and "Move later", so a gesture is never the only way. Under reduced motion the tiles move without animation.
49. The app moves the tile at once and sends the new order once, on the drop.
50. Does the order name every photo once? Yes: 51. No, it was out of date: 52.
51. The API keeps the order. The card shows the approved photos in it, so a photo in review moved to the front is the first others see only once it is approved. The flow ends here.
52. The app reloads the order and says "The photo order has changed. Try moving the photo again." The flow ends here.
53. The person taps a photo, heard as "Open photo" and its number; the app opens it full size and asks the API for that size, the one place the full size is asked for.
54. Is the person within the day's `photo_fetches_per_day` for that size? Every size the app fetches counts, the grid's thumbs too, and the day turns at midnight in Finland ([ADR-008](../adr/008-exposure-budget-and-client-address.md)). Yes: 55. No: 56.
55. The app shows the photo full size, with its caption, and with its automatic description when the setting asks; a screen reader hears the description after the caption in any case. The arrow at the top, "Back to your photos" to a screen reader, returns to the grid. A photo that cannot be fetched for another reason says "The photo could not be shown." The flow ends here.
56. The app says "You’ve reached today’s limit for viewing photos. You can see photos again after midnight.", under the full size or as the grid's notice when the thumbs run out. The flow ends here.
57. In Settings, under "Appearance and language", the row "Photo descriptions" opens in place: "The description is automatic and can be wrong.", the switch "Show under photos", and under "Tell me about" three switches for what the descriptions say: "People and setting", "Face" and "Activity and objects". Closed, the row says "Shown under the photos" or "Not shown under the photos" ([Settings, consents and feedback](settings-and-feedback.md)). A person who uses a screen reader is told once, at the first launch with it on, that photos are read with a description, with "Got it" and "Open the setting", which opens Settings with this row open.
58. The app shows the automatic description under each photo, on the person's own photos and on cards. The choices stay on the phone and are never sent. The flow ends here.
59. The person chooses "Remove" on a tile, and the app asks "Remove this photo?": "It disappears from your profile at once and cannot be brought back."
60. "Remove photo" or "Keep it"? Remove photo: 61. Keep it: back to 43.
61. The API deletes the photo with its automatic description, and its stored sizes unless another photo shares them; the photos after it close up the order, and nobody is given it any more. A report that pointed at it reads "Photo removed" in the panel. The flow ends here.
62. Each night, last of the night's jobs, every stored size a day old or more that no photo names is deleted: what a delete that failed after the photo went, or an upload that broke off, left behind. A younger one may be an upload whose photo is not in yet, so it waits. The flow ends here.
90. The person presses the eye on an approved photo: part 8, from step 91.

## Part 6: the photo queue

```mermaid
flowchart TB
  accTitle: Photos, part 6: the photo queue
  accDescr: A photo the check was unsure of, or one its owner appealed, waits in the moderators' queue. A moderator sees it under Photos with what the check saw, a sensitive one only on asking, and approves it or rejects it with a reason the owner reads. Every look and every decision is an audit row. A photo nobody decides within photo_queue_reject_days is rejected by the night as not reviewed.
  subgraph app["The app"]
    s73(["The owner's tile says nothing more: part 4"])
    s76(["The owner's grid says Not accepted, and the reason, with no appeal"])
    s78(["The owner's grid says nobody reviewed it in time and it can be added again"])
  end
  subgraph api["The API"]
    s63(["A photo is queued, from part 2 or part 3"])
    s69["Writes an audit row for the look, then hands out the card-size picture for a short while"]
    s72["Approves it, names the moderator on its review and in an audit row, and takes away the check's note"]
    s75["Rejects it with that reason, names the moderator on its review and in an audit row"]
  end
  subgraph moderator["A moderator"]
    s64{{"Waits in the queue, counted from its upload or its appeal"}}
    s65["Opens Photos, from the menu or the front page"]
    s68["Chooses Show photo"]
    s71{"Approve once the picture is loaded, or Reject…?"}
    s74["Chooses the Reason the person is told, none preset"]
  end
  subgraph admin["The admin panel"]
    s66["Lists the waiting photos, the longest waiting first, and how many wait"]
    s67{"Did the check see a hard label at its review line?"}
    s70["Loads the picture before enabling Approve; shows its account, check and appeal"]
  end
  subgraph night["The night's jobs"]
    s77["Rejects it as not reviewed, naming nobody, with no appeal"]
  end
  s63 --> s64
  s64 -->|"a moderator opens the queue"| s65
  s64 -->|"nobody decides within photo_queue_reject_days"| s77
  s65 --> s66
  s66 --> s67
  s67 -->|"yes"| s68
  s67 -->|"no"| s69
  s68 --> s69
  s69 --> s70
  s70 --> s71
  s71 -->|"Approve"| s72
  s72 --> s73
  s71 -->|"Reject…"| s74
  s74 --> s75
  s75 --> s76
  s77 --> s78
```

### Steps

63. A photo is queued: the check was unsure of it (step 25), or its owner asked a person to look (step 31). Photos sent in a conversation never come here ([Chat](chat.md#part-2-a-photo)).
64. It waits in the queue, counted from its upload or from its appeal, and nobody else sees it meanwhile. A moderator opens the queue: 65. Nobody decides it within `photo_queue_reject_days`: 77.
65. A moderator opens "Photos" from the admin panel's menu, or from its card on the front page, "Overview", which says how many photos wait and how old the oldest is, "Late" past `moderation_response_hours` ([Moderation](moderation.md#part-5-the-other-screens)).
66. "Photos" lists a page of waiting photos, the longest waiting first, and how many wait in all, or "Nothing waiting"; "Refresh" reads it again.
67. Did the check see a hard label at or above its review line in this photo? Yes: the panel holds the picture back, "The check saw something sensitive.", over "Show photo", and fetches nothing: 68. No: 69.
68. The moderator chooses "Show photo".
69. The API writes an audit row naming the moderator, then hands out the card-size picture through a link that works for a short while.
70. The panel shows the picture; "Uploaded" and when; "Account" and its id, which is the link to the person's page, where the sanctions are ([Moderation](moderation.md#part-3-the-sanctions-and-what-each-does)); "Appealed" when the owner asked a person to look at the automatic rejection; and under "What the automatic check saw" the faces found ("No face found" when none) and the moderation labels with their confidence, or "Not checked automatically." The tips' signals, the description and the check's notes are not shown.
71. "Approve" stays unavailable until the picture itself has loaded: a link alone, a hidden sensitive photo, a pending image or a failed image never enables it. "Approve" or "Reject…"? Approve: 72. Reject: 74. When another moderator, or the night, decided the photo first, the first decision stands and the panel says "The decision was not saved. Refresh and try again."
72. The API approves the photo, names the moderator on its review and in an audit row, and takes away the check's note on it, if it left one (step 23). The panel says "Approved" in the photo's place, moves focus to that outcome, and the count goes down.
73. The owner's tile loses its hourglass and its "In review" the next time they open "Your photos"; nothing tells them sooner, though home's matching card reads the new answer whenever home comes to the front: part 4.
74. The moderator chooses the "Reason the person is told" from the list: "Nudity", "No person visible", "Several people", "A child appears", "Violence or weapons", "Contact details, handle or link" or "Other". None is preset ("Choose a reason"), and "Reject photo" stays unavailable until one is chosen; "Cancel" goes back.
75. The API rejects the photo with that reason and names the moderator on its review and in an audit row. A moderator's rejection leaves no note and offers no appeal. The panel says "Rejected" in the photo's place.
76. The owner's grid says the reason in words, such as "Not accepted. Photos with children cannot be used on Kumpa.", the next time they open "Your photos". The flow ends here.
77. The night's jobs reject the photo as not reviewed, naming nobody, with no appeal and no audit row; the moderators get no warning before. `photo_queue_reject_days` at 0 switches this off.
78. The owner's grid says "Not accepted. We didn’t review this photo in time. You can add it again." The flow ends here.

## Part 7: taking down an approved photo

```mermaid
flowchart TB
  accTitle: Photos, part 7: taking down an approved photo
  accDescr: A moderator who finds an approved photo that should not be shown, on a person's page or as the photo a card's report points at, takes it down through a step that says what it does, with a reason the owner is told. Nobody else is given it from then on, the owner keeps it with the reason and no appeal, and nothing is deleted. It is not a sanction.
  subgraph app["The app"]
    s88(["The owner's grid says Not accepted and the reason, with no appeal"])
  end
  subgraph api["The API"]
    s84{"Still approved?"}
    s86["Rejects it with that reason, naming the moderator on its review and in an audit row"]
  end
  subgraph other["The other person"]
    s89(["Is given the photo no more, and the card shows the rest: part 4"])
  end
  subgraph moderator["A moderator"]
    s79(["Opens a person's page, or a card's report that points at one photo"])
    s81["Chooses Take down…"]
    s83{"Take down, or Cancel?"}
  end
  subgraph admin["The admin panel"]
    s80["Beside each approved photo, or the photo the report points at: Show photo and Take down…"]
    s82["Take down this photo: says what it does, and asks for the reason the person is told"]
    s85(["Says why in words, and nothing is written"])
    s87(["Says Taken down., and shows the photo as it now stands"])
  end
  s79 --> s80
  s80 --> s81
  s81 --> s82
  s82 --> s83
  s83 -->|"Cancel"| s80
  s83 -->|"Take down"| s84
  s84 -->|"no"| s85
  s84 -->|"yes"| s86
  s86 --> s87
  s86 --> s88
  s86 --> s89
```

### Steps

79. A moderator opens a person's page, whose "Photos" lists every photo of the person with its state and when it was uploaded ([Moderation](moderation.md#part-5-the-other-screens)), or a report from a card that points at one of the card's photos, "The photo the reporter pointed at" ([Moderation](moderation.md#part-2-working-a-report); the report itself is [Report and block](report-and-block.md#part-1-blocking-and-reporting)'s). A photo sent in a conversation is never taken down, even the one a report points at: the report's page marks its line, "The reporter pointed at this photo", and the moderator acts on the person instead.
80. Beside each photo, "Show photo" fetches its card size, each look an audit row, about the photo on a person's page and about the report on a report's; beside an approved one stands "Take down…". A pointed photo its owner has removed since reads "Photo removed".
81. The moderator chooses "Take down…".
82. "Take down this photo": "Nobody else is given this photo from now on. The person keeps it in their own list with the reason you choose, and cannot appeal. Nothing is deleted, and it is not a sanction. Should they upload the same picture again, the automatic check looks at it, not a person." When it would leave fewer approved photos than a finished profile needs, the step adds that "until another is approved, nobody is shown their card and they read no queue." The "Reason the person is told" comes from the queue's list (step 74), none preset, and "Take down" stays unavailable until one is chosen.
83. "Take down" or "Cancel"? Cancel or Escape before submission: 80. Take down: 84; while the request or its follow-up is pending, the step stays open with Cancel and Escape unavailable.
84. Is the photo still approved, and still there? Yes: 86. No: 85.
85. The panel says "The photo is no longer approved: it was taken down meanwhile. Reload the page to see it as it is." or "The photo is gone: its owner removed it meanwhile." Nothing is written. The flow ends here.
86. The API rejects the photo with that reason, keyed on its approved state, so of two decisions at once one is written, and names the moderator on its review and in an audit row. Nothing is deleted, and it is no sanction: the person's standing, their other photos and the check's notes stay as they are.
87. The panel says "Taken down." in the photos' own line and shows the photo as it now stands: a person's page is read again, which is another look in the audit log, and a report's page takes the new state from the answer and is not read again. The completed take-down is not offered again while that page is being read. The flow ends here for the moderator.
88. The owner's grid says the reason in words, such as "Not accepted. Try another photo.", with no "Ask a person to look", the next time they open "Your photos"; nothing tells them sooner. The flow ends here.
89. From then on nobody else is given the photo, though a link handed out before works out its short while, and the card shows the person's other approved photos. Left with fewer approved photos than a finished profile needs, the person is shown to nobody and reads no queue until another photo is approved (step 37). The flow ends here.

## Part 8: hiding an approved photo

```mermaid
flowchart TB
  accTitle: Photos, part 8: hiding an approved photo
  accDescr: An eye stands on each approved photo. The API hides the photo while enough other approved ones stay in sight, and from then on gives it to nobody but its owner and the moderators. When too few would stay, the app says so under the photo and nothing changes. Show puts it back in sight at its place.
  subgraph person["The person"]
    s91["Presses the open eye on an approved photo"]
    s96["Chooses Show under a hidden photo"]
  end
  subgraph app["The app"]
    s93(["Says under the photo that two need to stay visible"])
    s95["Marks the photo Hidden, at its place in the order"]
    s98(["Takes the mark off: the card has the photo again, at its place"])
  end
  subgraph api["The API"]
    s92{"Enough approved photos in sight without it?"}
    s94["Hides it: nobody else is given it, and it does not count for the card"]
    s97["Gives it to others again"]
  end
  s91 --> s92
  s92 -->|"no"| s93
  s92 -->|"yes"| s94
  s94 --> s95
  s95 --> s96
  s96 --> s97
  s97 --> s98
```

### Steps

91. The person is unsure of an approved photo and presses the eye on it, open while others see the photo and heard as "Hide photo 2". A photo in review or not accepted has no eye: nobody else is given it anyway.
92. Would the approved photos a card needs (step 37) stay in sight without this one? Yes: 94. No: 93.
93. The app says "Two photos need to stay visible. Add another before you hide this one." under the photo, and nothing is changed. The flow ends here.
94. The API hides the photo. From then on nobody but its owner and the moderators is given it, on a card, in a list of people or by its own address, though a link handed out before works out its short while, and it does not count among the photos a card needs. It keeps its place, its caption and its description, and the moderators see it as before, marked as hidden.
95. The app dims the photo at its place in the order and crosses its eye out, heard as "Show photo 2, now hidden". No tip asks for more photos because of it (step 36).
96. The person presses the crossed-out eye, whenever they like.
97. The API gives the photo to others again; showing one is never refused.
98. The card has the photo again, at its place. The flow ends here.

## Where it lives

- Screens: [photos/index.tsx](../../apps/mobile/app/photos/index.tsx) (Your photos), [photos/[id].tsx](../../apps/mobile/app/photos/%5Bid%5D.tsx) (full size), [settings/index.tsx](../../apps/mobile/app/settings/index.tsx) (Settings, with the Photo descriptions row); the app's code in [features/media](../../apps/mobile/src/features/media/README.md): [PhotosScreen.tsx](../../apps/mobile/src/features/media/PhotosScreen.tsx), [usePhotos.ts](../../apps/mobile/src/features/media/usePhotos.ts), [pick.ts](../../apps/mobile/src/features/media/pick.ts), [localCheck.ts](../../apps/mobile/src/features/media/localCheck.ts), [useDragOrder.ts](../../apps/mobile/src/features/media/useDragOrder.ts), [CaptionDialog.tsx](../../apps/mobile/src/features/media/CaptionDialog.tsx), [tips.tsx](../../apps/mobile/src/features/media/tips.tsx), [PhotoZoomScreen.tsx](../../apps/mobile/src/features/media/PhotoZoomScreen.tsx); the setting in [PhotoDescriptionChoices.tsx](../../apps/mobile/src/features/settings/PhotoDescriptionChoices.tsx), a row of [SettingsScreen.tsx](../../apps/mobile/src/features/settings/SettingsScreen.tsx), and its hint in [ScreenReaderHint.tsx](../../apps/mobile/src/features/settings/ScreenReaderHint.tsx); the Photos row in [ProfileScreen.tsx](../../apps/mobile/src/features/profile/ProfileScreen.tsx); the card's photos in [ProfileCardView.tsx](../../apps/mobile/src/features/profile/ProfileCardView.tsx).
- API, the owner's routes in the [media slice](../../apps/api/src/media/README.md), [routes.ts](../../apps/api/src/media/routes.ts): `GET /photos`, `POST /photos`, `PUT /photos/order`, `PUT /photos/{id}/caption`, `PUT /photos/{id}/hidden`, `POST /photos/{id}/appeal`, `DELETE /photos/{id}`, `GET /photos/{id}/{variant}`; the service [photos.ts](../../apps/api/src/media/photos.ts), the check [moderation.ts](../../apps/api/src/media/moderation.ts), the description [description.ts](../../apps/api/src/media/description.ts), the tips [tips.ts](../../apps/api/src/media/tips.ts), whose photos another person may be given in [repo.ts](../../apps/api/src/media/repo.ts) (`findVisiblePhoto`), the notes and the closer look [safety/photo-check.ts](../../apps/api/src/safety/photo-check.ts), and what a finished profile needs [profile/completeness.ts](../../apps/api/src/profile/completeness.ts).
- API, the moderators' routes in [admin-routes.ts](../../apps/api/src/media/admin-routes.ts): `GET /admin/photos/queue`, `GET /admin/photos/{id}/card`, `POST /admin/photos/{id}/decision` (approve, reject, take down); a card report's pointed photo through `GET /admin/reports/{id}/photo` in [report-admin-routes.ts](../../apps/api/src/safety/report-admin-routes.ts).
- The night's jobs in [boot.ts](../../apps/api/src/boot.ts): `moderate-pending-photos`, `reject-unreviewed-photos`, `prune-photo-check-notes`, and last `sweep-orphaned-objects`, in [media/erasure.ts](../../apps/api/src/media/erasure.ts).
- Admin panel: [PhotoQueue.tsx](../../apps/admin/src/features/media/PhotoQueue.tsx), at `/photos`; the take-down in [TakeDown.tsx](../../apps/admin/src/features/safety/TakeDown.tsx), beside a person's photos in [AccountPage.tsx](../../apps/admin/src/features/safety/AccountPage.tsx) and a card report's photo in [ReportPage.tsx](../../apps/admin/src/features/safety/ReportPage.tsx); the panel's Playwright flows [photos.spec.ts](../../apps/admin/e2e/photos.spec.ts) (the queue) and [sanctions.spec.ts](../../apps/admin/e2e/sanctions.spec.ts) (a take-down).
- Spec: [moderation.feature](../../features/media/moderation.feature) (the check, the queue, a take-down), [photo-check-notes.feature](../../features/safety/photo-check-notes.feature), [exposure.feature](../../features/safety/exposure.feature) (what another person is given), [erasure.feature](../../features/identity/erasure.feature) (the night's sweep).
- Maestro: [photos-screen.yaml](../../apps/mobile/e2e/flows/photos-screen.yaml), [photo-descriptions.yaml](../../apps/mobile/e2e/flows/photo-descriptions.yaml), [photos-gate-and-hidden-field.yaml](../../apps/mobile/e2e/flows/photos-gate-and-hidden-field.yaml), [card.yaml](../../apps/mobile/e2e/flows/card.yaml) (the photos on the card).
- ADRs: [ADR-005](../adr/005-media-pipeline-and-delivery.md) (the pipeline, three sizes, no original), [ADR-006](../adr/006-photo-moderation.md) (§2 the check's outcomes and a take-down, §7 the queue, §8 hiding a photo), [ADR-007](../adr/007-erasure-and-export.md) (the night's sweep, in its History), [ADR-008](../adr/008-exposure-budget-and-client-address.md) (the day's fetches, a card shown), [ADR-009](../adr/009-profile-and-card.md) §4 (what a card needs, the tips), [ADR-056](../adr/056-attestation-later-no-screenshot-notice.md) §3 (never another's full size), [ADR-060](../adr/060-no-waiting-at-the-pond.md) (matching opens by an admin's switch), [ADR-062](../adr/062-one-queue.md) (People, the one queue).
- Rules: the register's [Photos](../decisions.md#photos), [Profile](../decisions.md#profile), [Limits](../decisions.md#limits) and [Safety](../decisions.md#safety) rows.
- Other flows: photos in a conversation in [Chat](chat.md); the card in [Profile](profile.md) and [the queue](queue.md); the person's page, the front page and the sanctions in [Moderation](moderation.md) and [Report and block](report-and-block.md).

## History

- 2026-09-25 (#48, PR #57): photos are uploaded through the API, which makes three sizes of a clean copy and keeps no original; "Your photos" shows each photo with its state in words, opens one full size, and removes one.
- 2026-09-25 (#49, PR #60): the automatic check approves a photo or sends it to a moderator, and the admin panel's queue lets a moderator approve it, or reject it with a reason the owner reads.
- 2026-09-26 (#52, PR #63): every photo fetched counts against the day's `photo_fetches_per_day`, and a refusal says so.
- 2026-10-10 (#146, PR #169): a "Done" button takes the person back from "Your photos" to onboarding or home.
- 2026-10-11 (#56, PR #125): tips about the photos, from what the check saw, one at a time, on the profile.
- 2026-10-12 (#206, PR #255): the check rejects a photo with no face or with several people itself, and the owner reads why at once.
- 2026-10-12 (#253, PR #256): the check rejects what it is sure shows nudity, violence, something disturbing or hate, and asks a moderator only between the two lines.
- 2026-10-12 (#253, PR #258): "Ask a person to look", once, under the check's own rejection; the queue marks an appealed photo and hides a sensitive one until the moderator asks to see it.
- 2026-10-12 (#253, PR #259): the check's sure rejections leave a note, and enough notes in a while make the check stricter for a time.
- 2026-10-12 (#250, PR #266): the panel presets no reason for a rejection; the moderator chooses one.
- 2026-10-13 (#239, PR #268): the main photo is the first approved one in the order, not the first tile.
- 2026-10-13 (#179, PR #283): the order changes by dragging a tile, and the same moves are the tile's accessibility actions.
- 2026-10-14 (#287, PR #290): the tips move from the profile to "Your photos", by the photos.
- 2026-10-15 (#296, #297, PR #298): a caption from a list under each photo; a tip is said once per main photo.
- 2026-10-16 (#296, PR #301): the automatic description, heard with each photo and shown under it when the Photo descriptions setting asks, with a one-time hint for screen-reader users.
- 2026-10-16 (#306, PR #320): a photo in the queue links to the person's page in the panel.
- 2026-10-20 (#376, PR #377): a photo in review is dimmed under an hourglass, and the night rejects one nobody decided within `photo_queue_reject_days` as not reviewed.
- 2026-10-25 (#86, PR #461): another person is never given a photo in the full size, only the thumb and the card size of a card they were shown.
- 2026-10-27 (#477, PR #479): a moderator takes down one approved photo from the person's page, through a step that says what it does and a reason the owner reads, with no appeal; nothing is deleted, and it is not a sanction.
- 2026-10-27 (#476, PR #481): a report can point at one photo, and a card's pointed photo is taken down beside it on the report's page while it is approved.
- 2026-10-29 (#513, PR #517): a card shows its approved photos one at a time in the card size, tapped through on either half, each asked for when it first comes to the front.
- 2026-10-30 (#511, PR #516): the Photo descriptions setting becomes a row of Settings that opens in place, and the screen reader's hint opens Settings with that row open.
- 2026-10-31 (#500, PR #555): the pond's gate goes: with the approved photos a finished profile needs, home says so at once and nothing is counted at night; matching opens by an admin's switch.
- 2026-11-03 (#502, PR #578): the approved photos are on the card others meet in People, the one queue, where they met it in the day's round.
- 2026-11-05 (#581, PR #598): a tile says its state only where it has one: "In review" alike for the check's wait and a person's, a refusal's reason, and nothing for a photo that is through; the count of photos is drawn only at the limit, and the tiles take the whole width at the largest text.
- 2026-11-07 (#636, PR #638): each night, the stored sizes no photo names any more are deleted once they are a day old.
- 2026-11-07 (#616, PR #641): "Your photos" opened from the profile has the arrow back at the top beside "Done" at the end, and the profile's Photos row is starred as needed for the card.
- 2026-11-13 (#657): approval waits for the picture to load; the nightly retry reaches every eligible pending photo once per run, including those behind failed checks.
- 2026-11-13 (#380): approval waits for the actual image to load; its outcome receives focus, and a pending or completed take-down cannot be sent again through a stale page. The phone also ignores a late photo answer after a different photo was requested.
- 2026-11-16 (#700, PR #701): the refusals of a photo name the app Kumpa.
- 2026-11-18 (#681): Add a photo picks as many pictures as there is room for, sent one after another in the order picked, with which of how many is going; a tip about every photo is said once for the photos there are, so a new order brings none back.
- 2026-11-19 (#681): a finished profile asks no words, so the approved photos open the card with the name, whom one seeks and the age window alone.
- 2026-11-26 (#745): home's matching card lists what the profile lacks, as Your profile does, with the way there.
- 2026-12-25 (#55): the app explains when the daily viewing limit resets and when a photo can be submitted again.
- 2026-12-26 (#863): a newcomer picks the first photos before the bank; they wait on the phone and go up after it, through the same pipeline and check.
- 2026-12-27 (#882): when several photos were picked and the person is signed out before all have gone, the rest are not sent, where they could go to the account of whoever signed in next on the phone.
- 2026-12-27 (#884): the app deletes its own copies of a picked photo once it is sent, refused or failed; the phone kept them for weeks.
- 2026-12-28 (the designers' notes): no photo is marked or made the main one, the order alone says which comes first; the owner may hide an approved photo and show it again while enough stay in sight; and where only the check of the photos is left, the profile, the card and home say that they are in review.
- 2026-12-28 (#861): on the card a caption stands inside its photo's frame, no longer under it; a newcomer can pick one with the photo, before the bank.
- 2026-12-29 (#922): somebody whose photos do not go up, or whose phone cannot open them, can go on without them in onboarding, and home says that they are missing.
- 2026-12-31 (#959): the buttons on a photo are icons on the picture, a cross that removes it and a pencil for its caption, in place of the caption's words under it; and a photo picked alone can be cut to the card's shape and turned before it goes up.
- 2027-01-01 (#958): onboarding's photos step says how many photos to add and to start with one that shows the face clearly.
- 2027-01-01 (#973): an eye on the photo hides it and shows it again, in place of the words under it, and the caption's button is a small plus; a picture the person has among their photos is not added twice.
- 2027-01-01 (#975): the person's own first photo stands at the top right of the main screens, and a card's further photos at even distances down it.
- 2027-01-01 (#977): a photo opened full size has the back arrow and the title of every other screen, in place of a button in words.
