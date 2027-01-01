# ADR-090: A photo is checked before the bank

- Status: proposed 2026-12-31 (#959; built as written here; off by its value until 2027-01-01, and on since, §6; that the check is ours and Rekognition's, that it says no at once, that nobody can be asked to look before the bank, that photos are checked again after it, and the thirty checks of one onboarding are the maintainer's answers of that day; the other two counts, the number's shape and what happens when the check cannot run are the agent's, and accepting the record is his)
- Date: 2026-12-31
- Follows: TD-8 (the photo pipeline and its check), TD-1 (nobody is known before the bank), CLAUDE.md rule 4 (photos go through the API, the original is never kept) and rule 5, ADR-005 §2 (the pipeline), ADR-006 §1 and §2 (what the check decides, and at which lines), ADR-010 §23 (everything is answered before the bank; amended here), ADR-026 (limits by address); issues #959, #863 and #922

## Context

Since #863 a newcomer picks their photos before the bank login, and the phone keeps them until there is an account to upload them to. The check runs at the upload. So somebody who picked a photo of a landscape, or one with a friend in it, learned it after the bank, when they thought they were done. The first testers said so.

A check on the phone itself was looked at first. The common libraries for it find a face and nothing else, so nudity would still be refused only after the bank; they would judge a photo by other lines than the server does, and one of them reports its use to its maker. The maintainer asked for the server's own check instead.

## Decision

1. **Each photo is sent to the API as it is picked,** `POST /photo-check`, already shrunk to 1600 px and stripped by the phone as an upload is. The API runs it through the upload's own pipeline and the same check, at the same lines, on the same variant, so that the same picture is judged alike before and after the bank. The answer is one thing: why the photo cannot be used, or nothing.

2. **Nothing is kept.** No row, no object, no review, no note, and no line in a log that says whose photo it was or why it was refused. The bytes are in the API's memory for the length of the request. Rekognition is asked for the moderation labels and the faces alone: not the scene, nor a smile, glasses or a beard, which the description of an uploaded photo is made of (ADR-006 §1) and which nobody would read here. AWS is told not to use what its services are sent (ADR-006 §1).

3. **What the check is sure of is a no, and there is no appeal.** The photo is on no list, its reason stands beside it, and it can be taken away or cut and tried again. Nobody can be asked to look at it: there is no account whose photo a person could look at. What the check is unsure of is let through and says nothing, since a person decides on it after the bank as they do today. After the bank "Ask a person to look" stays as it is (ADR-006 §2).

4. **It helps and holds nobody to anything.** The upload after the bank is checked in full, whatever was answered here, and a card still needs two approved photos (ADR-009 §4). So an app that is changed to skip the check gains nothing; what one that asks it over and over gains is under Consequences. When the check cannot be asked, is busy, is past a limit or takes longer than fifteen seconds, the photo goes on the list as if it had passed.

5. **Three counts and ten places, all before a byte of the picture is read.** A number the app makes at random at its first check, 128 bits, held in memory until the app is closed and sent in a header, may ask for `photo_checks_per_onboarding` checks a day: thirty, five tries for each of six photos. It says nothing of the phone or the person, and a new one is free, so the two others are what holds against a script: `photo_checks_per_address_hour` (100) per client address, an IPv6 one by its /56 as at the sign-in doors, and `photo_checks_per_day` (3,000) for everybody together, which bounds what a day can cost. The address is counted first and a request without a well-formed number is refused before the day is counted, so neither one address nor a web page, which cannot send the header, uses up everybody's day. The counts are in the API's memory, as the address's window is (ADR-026): a restart forgets them, and the day's cost starts again with it. The numbers are in `matching_config` and not with that window's in the parameter store, since the first is also the switch of §6, which an admin turns with no deploy. The counts say how many come, not how many are held at once: at most ten checks are under way together, the reading of the picture included, and an eleventh is answered 503. A body is at most 4 MB and 3 megapixels, where an upload's are 10 and 30, and the pictures of strangers are decoded one at a time, so they never hold every slot of the images' limit against somebody's upload.

6. **It was off until the privacy notice said it, and is on since.** The notice said that photos picked before the bank stay on the phone until then, so `photo_checks_per_onboarding` began at 0 in every environment, which is off. The app asks `GET /photo-check` as the photos' page opens, sends nothing while it is off, and then behaves as before. The notice of 2027-01-01 names the check, and the value is 30: in production since that day, by an admin in the panel, and everywhere else by migration 0038, which makes the 0 of migration 0032 a 30 and leaves a value an admin set alone. An admin can set it back to 0, and that holds from the next request. While it is on, the page says that each photo is sent to be checked and is not kept.

7. **A photo can be cut and turned,** by the phone's own means (`react-native-image-crop-picker`: TOCropViewController on iPhone, uCrop on Android), and nothing else: no filter, no colour, no retouching. The frame is the card's, 3:4. Before the bank every picked photo has a button for it; in Your photos a photo picked alone opens it before the upload, and several picked together skip it. The cut is made on the phone, from the resized picture, and what was cut away never leaves it. A cut photo is a new photo and is checked anew.

## Consequences

- Migration 0032 (the three values). Spec: `features/media/check-before-bank.feature`.
- Somebody whose face the check never finds cannot get past the photos' page before the bank while the check is on: "Continue without this" (ADR-010 §27) is for a phone that cannot open its photos, not for photos that were refused. The machine is sure of "no face" only when it finds none at all; a face it is unsure of is let through.
- A picture of somebody who never makes an account now reaches our server and AWS for a moment. That is new, and it is why §6 waited for the notice.
- Somebody can now try a picture against the check without an account, up to the counts, until it is let through, and leaves no note as a refused upload does (ADR-006 §2). What it tells them is little: no line and no number, and the same silence for "fine" as for "unsure". The upload is checked in full, and what passes there passes today too.
- A flood of requests can still use up the day's checks, from thirty addresses or more. Photos then go on unchecked until the bank, as before this record.
- Each check is two calls to Rekognition, where an upload is three.
- The library is native code, so the change needs new builds of the app. uCrop comes from jitpack.io, a source of Android packages that Expo's generated project already names. A patch of ours (`patches/`) keeps Android from asking for the right to read all photos, puts the cut photo in the app's cache in place of its folder on the shared storage, and gives uCrop's two buttons Finnish and Swedish words.

## Open, the maintainer's

1. Settled 2027-01-01: the notice names the check, and it is on (§6). The first screen's "Your answers stay on this phone until you create an account" is read with it: it is said of answers, and the photos' page says what happens to a photo.
2. The 100 checks an hour for one address and the 3,000 a day for all.
3. Whether the check may be tried without a trace, as Consequences says. A lower count for one address is the way to less of it, at the price of homes and schools where many share one.

## Alternatives considered

- **A check on the phone** (ML Kit, MediaPipe, Apple's Vision). See Context. It would have sent nothing anywhere.
- **Uploading at once and binding the photos to the account later.** Pictures of people who never finish would lie in the bucket, which needs a retention, an erasure without an account and an answer to whose they are.
- **An identifier of the phone** in the random number's place. It would name the person's device to us before they agreed to anything, and a script would make one up as easily.
- **A person's look before the bank.** The maintainer: "just without an ability to "ask a human to review", if the machine vision says it's not OK, it's not".
- **Keeping the answer for the upload.** The upload would then have to trust the phone's word for which picture was checked.

## History

- 2026-12-31 (#959): written and built.
- 2027-01-01 (#973, the maintainer's words in chat that day: "switch ON in PROD too", "now"): §6 and Open 1 amended. The privacy notice 2027-01-1 on the website says that photos picked before the bank are sent to be checked and not kept, and the check is on: in production by the panel, elsewhere by migration 0038.
