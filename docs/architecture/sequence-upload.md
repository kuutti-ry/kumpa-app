# The photo upload

<!-- draws
apps/api/src/media/routes.ts
apps/api/src/media/check-routes.ts
apps/api/src/media/photos.ts
apps/api/src/media/pipeline.ts
apps/api/src/media/store.ts
apps/api/src/media/moderation.ts
apps/api/src/media/description.ts
apps/api/src/media/urls.ts
apps/api/src/media/budget.ts
apps/api/src/media/wiring.ts
apps/mobile/src/features/media/pick.ts
apps/mobile/src/features/media/crop.ts
apps/mobile/src/features/media/before-bank.ts
apps/mobile/src/features/media/localCheck.ts
apps/mobile/src/features/media/client.ts
infra/modules/media/
-->

How a profile photo gets from the phone to the media bucket and back to the people who may see it: the app's preparation, the API's pipeline, the automatic check by Rekognition, and the signed CloudFront URL a photo is fetched by. It is written for a contributor or a reviewer who is about to touch the media slice, the photo screens or the media infrastructure. The person's side of the same flow, with the queue and the moderators, is drawn in #395 (`docs/flows/photos.md` once it lands). It draws rule 4, TD-2, TD-6 and TD-8, ADR-005 (the pipeline and delivery), ADR-006 (the check and the queue), ADR-008 (the exposure budget and the shown record), ADR-041 (velocity) and ADR-056 (no full size of others). What is drawn is staging's and, from its media cutover (#25), production's too.

In the sequences a solid arrow is a request or an action and a dotted arrow is an answer. The numbers on the arrows are the steps under each part, and they run on from one part to the next.

A voice answer goes the same way, with a file of its own shape and another check: [The voice answer](../flows/voice.md) and ADR-086 §2 and §3.

## Part 1: from the phone to the bucket

```mermaid
sequenceDiagram
  accTitle: The photo upload, part 1: from the phone to the bucket
  accDescr: The person picks photos, each going through what follows in turn. The app runs the phone's own check, which passes everything until its classifier is built, pre-resizes the picture and posts it to the API, never to the bucket. The API checks the session, the size and the type, reads the header, decodes with sharp, drops the metadata and makes three WebP variants. It counts the photos, puts the three objects in the media bucket and inserts the photo as pending. Nothing of the original is kept.
  autonumber
  participant person as The person
  participant app as The app
  participant api as The API
  participant db as The database
  participant s3 as The media bucket
  person->>app: Picks photos from the library, as many as there is room for: each in turn, in the order picked, and one picked alone is cut and turned first
  app->>app: The phone's own check on the picked file: a pass-through until its classifier is built, #35;184
  app->>app: Pre-resizes to 1600 px on the long edge and saves a new JPEG without the original's EXIF
  app->>api: POST /photos, multipart, one part named photo, only while the initiating session is current
  api->>api: Checks the session, caps the body at 10 MB, accepts JPEG, PNG or WebP
  api->>api: Refuses above the image concurrency limit, then reads the format and size from the file header
  api->>api: sharp decodes it, applies the EXIF orientation and drops EXIF, XMP, IPTC and the ICC profile
  api->>api: Makes full, card and thumb as WebP, keyed by the SHA-256 of full, with a blurhash
  api->>db: Counts the account's photos against max_photos
  api->>s3: Puts media/{key}/thumb.webp, card.webp and full.webp
  api->>db: Serializes this account's insert, then inserts pending under max_photos again
```

### Steps

1. The person picks photos from the phone's library, as many as `max_photos` still leaves room for (#681). Each goes through the steps below in the order picked, one after another; a refusal of the API's stops those still to go. One picked alone opens in the phone's cropper first (`crop.ts`, #959): the card's frame, 3:4, turning and nothing else. Closing it adds nothing, and what is cut away never leaves the phone.
2. The app runs the phone's own nudity check on the picked file, before any byte leaves the phone. Its classifier is native and not built yet (#184): until then every picture passes, and on the web preview always. A classifier that fails refuses the picture, and a refusal sends nothing.
3. The app pre-resizes the picture to 1600 px on the long edge with `expo-image-manipulator` and saves a new JPEG, which carries none of the original's EXIF, so location and camera data never leave the phone. It then deletes the picker's own copy, which can carry them, and the new JPEG once the upload has ended, whatever came of it (#884).
4. The app posts it to `POST /photos` as multipart with one part, `photo`, using the session that began the upload. It refreshes that session first when its token is stale and may retry once after a 401. Before either send, including after building the multipart body or waiting for refresh, it checks that the same session still owns the upload; a sign-out or replacement stops that submission. This cannot recall a request that has already left the phone. Each send times out after two minutes, so a stalled upload can be retried. There is no path from the phone to the bucket (rule 4).
5. The API checks the session before it reads the body, caps the body at 10 MB (413 `payload_too_large`), and validates the part: JPEG, PNG or WebP, anything else 400.
6. Above the image concurrency limit, `p-limit` at the box's vCPU count unless `IMAGE_CONCURRENCY` says otherwise, it answers 503 `media_busy` with `Retry-After` rather than queue the work. Then it reads the format, width and height from the file header alone: anything but JPEG, PNG or WebP is 415 `photo_unsupported`, and more than 30 million pixels is 422 `photo_too_many_pixels`, before any decoder runs.
7. sharp decodes the bytes, with `limitInputPixels` as the decoder's own backstop, takes the first frame of anything animated, and turns the EXIF orientation into the pixels. Re-encoding drops EXIF, XMP, IPTC and the ICC profile. A file the decoder cannot read is 422 `photo_invalid`.
8. Three WebP variants from one decode: `full`, at most 1600 px on the long edge and never enlarged; `card`, 800 × 1067; `thumb`, 200 × 200. The card is cropped by attention from `full`, and the thumb from the card, so the thumbnail cannot show an area outside the automatic check's image. The content key is the SHA-256 of `full`, and a blurhash is made from `thumb` for the app to paint before the bytes arrive.
9. It counts the account's photos against `max_photos` in `matching_config`. At the cap, a picture the account has already is answered 201 with its photo, since an upload whose answer was lost is sent again (#973); anything else is 409 `photo_limit`. Nothing has been stored yet.
10. The API puts the three objects at `media/{key}/thumb.webp`, `card.webp` and `full.webp` in the environment's media bucket, through the instance role, with an immutable cache header. The same picture uploaded twice, by one person or two, is one set of objects.
11. It serializes inserts for the account under an advisory lock, then inserts the photo row as `pending`, owner-only, applying `max_photos` again in the same statement. Concurrent uploads therefore cannot both take the final place. A picture the account has already, by its content key, is not inserted again, unless the check took that one out: the answer is 201 with the photo that is there, so an upload whose answer was lost can be sent again. If anything fails between the objects and the row, the objects are removed unless another row shares them. From here the uploaded bytes are referenced by nothing: no original is kept (rule 4).

## Part 2: the automatic check

```mermaid
sequenceDiagram
  accTitle: The photo upload, part 2: the automatic check
  accDescr: The API reads the thresholds, sends the card variant as a JPEG to Rekognition in three detect calls at once, and gets labels and faces back. It decides whether the photo is approved, queued for a person or rejected, records the review and moves the photo from pending in one transaction, and answers the app. If the check could not run, the photo stays pending for the night's job.
  autonumber 12
  participant app as The app
  participant api as The API
  participant db as The database
  participant rek as Rekognition
  api->>db: Reads the decision's thresholds from matching_config
  par Moderation labels
    api->>rek: DetectModerationLabels on the card variant as JPEG, minimum confidence 30
  and Faces
    api->>rek: DetectFaces, the description's attributes by name, never ALL
  and Scene labels
    api->>rek: DetectLabels, filtered to the tips' scenes and the description's list
  end
  rek-->>api: Labels with confidences and the faces found, nothing kept there
  api->>api: Decides: approved, queued for a person, or rejected with a reason
  alt The check ran
    api->>db: One transaction: the review with its description, and the state moved from pending
    api-->>app: 201 with the photo, its state, reason and description
  else The check could not run
    api-->>app: 201 with the photo still pending, for the night's job to check again
  end
```

### Steps

12. The API reads the decision's thresholds from `matching_config`: the label and face lines, each hard group's review and reject lines, the no-appeal line for nudity, and the description's confidence.
13. `DetectModerationLabels` on the card variant, re-encoded in memory as a JPEG for the call, since Rekognition reads no WebP; minimum confidence 30, so the low labels exist for the tips. The three calls go at once, from the API through the instance role, which may make exactly these three.
14. `DetectFaces`, with the face attributes the description says asked for by name, never `ALL`, gender, age range or emotions.
15. `DetectLabels`, filtered by name to the tips' scenes and the description's closed list. A failure of this call never holds the decision.
16. Rekognition answers with labels and confidences and the faces it found, never the image. The detect calls keep nothing to answer them: the image is bytes in the request. Since 2026-11-27 the organisation's AI services opt-out holds, so AWS may not keep it to improve its services (ADR-006 §1).
17. The decision, a pure function (ADR-006 §2): rejected by the check where it is sure (a hard group at its reject line, no face at all, several sure faces), with a reason the owner reads at once and whether a person may be asked to look again; queued for a person where it is unsure; approved for one sure face with nothing flagged. An account with recent notes is checked against a closer look's lines (#253). The automatic description (#296) is made from what the check saw and decides nothing.
18. One transaction writes the `photo_review` row (at most fifty labels, the face count, what was flagged, the model version, the description) and moves the photo from `pending`, never over a person's decision. A rejection for a hard group leaves a note on the account. The log line carries counts, never a label name.
19. The app gets 201 with the photo: its state, the reason in words the app has, whether it may be appealed, and its description. Only an approved photo is ever shown to anyone else. The advisory tips (#56) come with the photo list, `GET /photos`, not with the upload.
20. If Rekognition failed, the photo stays `pending` and the app gets 201 with it. The night's `moderate-pending-photos` job looks again from the stored card variant, paging through every eligible photo once per run even when an earlier batch fails; nothing becomes visible by waiting. A photo queued and not decided within `photo_queue_reject_days` is rejected by the night as `not_reviewed` (#376). Where there is no Rekognition (`moderation` other than `rekognition`, a developer's machine), every photo goes to the queue.

## Part 3: fetching a photo

```mermaid
sequenceDiagram
  accTitle: The photo upload, part 3: fetching a photo
  accDescr: The app asks the API for a URL for one variant of one photo. The API serves only a photo in the caller's scope, another account's never in the full size, signs a CloudFront URL for fifteen minutes, counts the day's fetches against the budget and writes the fetch log in one statement, and runs the velocity check for the larger sizes. The app fetches the URL from CloudFront, which checks the signature and reads the private bucket.
  autonumber 21
  participant app as The app
  participant api as The API
  participant db as The database
  participant cf as CloudFront
  participant s3 as The media bucket
  app->>api: GET /photos/{id}/{variant}
  api->>db: Finds the photo in the caller's scope: their own, or one on a card they were shown, never in the full size
  api->>api: Signs a CloudFront URL for media/{key}/{variant}.webp, valid fifteen minutes
  api->>db: Counts the day's fetches against photo_fetches_per_day and writes the photo_access row
  api->>db: For card and full, the velocity check reads the fetch log
  api-->>app: 200 with the URL and when it ends, or 404, or 429 with Retry-After
  app->>cf: GET the signed URL
  cf->>cf: Checks the signature against the key group and the expiry
  cf->>s3: Reads the object through origin access control, unless cached
  cf-->>app: The WebP
```

### Steps

21. The app asks `GET /photos/{id}/{variant}` for the variant it shows: `thumb` in lists, `card` when a profile opens, `full` only from the zoom screen of one's own photos. It caches by photo id and variant, never by the URL.
22. The API finds the photo in the caller's scope, in the query itself (rule 6): the caller's own photo in any state, or another account's approved profile photo, one its owner does not hide, on a card the caller was shown, whose owner is active, with no block between the two, in the thumb and card sizes. Another account's full size, which the app never asks for, is refused like any miss (ADR-056 §3). Anything else, a guessed id included, is 404 and a warn line, the same for every miss (ADR-008 §3).
23. It signs a CloudFront canned-policy URL for `media/{key}/{variant}.webp` on the API's own name, valid fifteen minutes, with the private key read from SSM at boot (ADR-005 §3). Signing comes first because it has no side effect: a failure there spends nothing.
24. Under an advisory lock per account and variant, one statement counts the caller's fetches of this variant since midnight in Finland against `photo_fetches_per_day` and writes the `photo_access` row, the fetch log (ADR-008 §1). Over the budget there is no row and no URL. A block that landed meanwhile is the same 404 as step 22.
25. For a `card` or a `full`, the safety slice's velocity check reads the fetch log after the row has committed and before the answer (ADR-041); a `thumb` never counts. Since step 22 refuses another's full size, a `full` that reaches here is the caller's own, which the rule never counts.
26. The app gets 200 with the URL, the variant and when it stops working; or 429 `photo_budget_exceeded` with `Retry-After` until the day rolls, which the app says in words; or 404.
27. The app fetches the URL from CloudFront. A component changing photo clears its old image and discards the previous request’s late URL or refusal; a request completing after unmount cannot call the next component’s callback (#380).
28. CloudFront serves `/media/*` only with a signature from a key in the key group the behaviour trusts, before its expiry.
29. CloudFront reads the object from the private bucket through origin access control, or from its cache; the bucket policy lets only this distribution read `media/`.
30. The WebP reaches the app.

## Part 4: a photo picked before the bank

A newcomer picks their photos before there is an account to upload them to (ADR-010 §23). Where `photo_checks_per_onboarding` is above 0, the app has each one checked as it is picked, and nothing of it is kept (ADR-090, #959). It was 0, and so off, until the privacy notice named the check; since 2027-01-01 it is 30.

```mermaid
sequenceDiagram
  accTitle: The photo upload, part 4: a photo picked before the bank
  accDescr: The app asks whether photos are checked before the bank. If they are, it posts each picked photo, already made smaller, with a random number. The API counts the request, runs the upload's own pipeline in memory, asks Rekognition for the moderation labels and the faces, and answers why the photo cannot be used, or nothing. It writes nothing. The app keeps an accepted photo on the phone for the upload after the bank, which is checked again in full.
  autonumber 31
  participant app as The app
  participant api as The API
  participant rek as Rekognition
  app->>api: GET /photo-check, as the photos' page opens
  api-->>app: On or off
  app->>api: POST /photo-check, the resized photo, and a random number in a header
  api->>api: Counts the address, the day and the number, then caps the body at 4 MB
  api->>api: Makes the variants in memory, as an upload's
  api->>rek: DetectModerationLabels and DetectFaces on the card variant, no scene and no other face attribute
  rek-->>api: Labels and faces, nothing kept there
  api-->>app: 200 with a reason, or none
```

### Steps

31. The app asks as the photos' page of onboarding opens. When the question fails it takes the answer for off.
32. The check is on where the value is above 0 and Rekognition is what looks at photos. Off, the app sends nothing, says nothing of a check, and keeps the photos as they are picked.
33. The app sends each picked photo, one after another, after the phone has made it smaller and dropped its metadata (steps 2 and 3); a photo that is cut or turned there is sent anew. The number is 128 random bits, made at the first check and held in memory until the app is closed: it names neither the phone nor the person. No session goes with it, since there is none.
34. Three counts stand before the body is read, each in the process's memory: `photo_checks_per_address_hour` for the client address, then `photo_checks_per_day` for everybody together and `photo_checks_per_onboarding` for the number, which has to be well formed before the day is counted. Past any of them the answer is 429 `rate_limited`; with ten checks already under way it is 503 `media_busy`; a body over 4 MB is 413.
35. The same pipeline as steps 6 to 8, under the same concurrency limit, with nothing put in the bucket.
36. The two calls that decide, on the card variant. What the description and the tips are made of is not asked for: nobody would read it.
37. As step 16.
38. The same decision as step 17, at the same lines. What it is sure of is answered as a reason, with no appeal; what it is unsure of is answered as nothing, since a person decides on it after the upload. No row, no object and no note is written, and the log line carries counts only. The app puts a refused photo on no list and shows the reason beside it. An answer that is not 200, or that takes over fifteen seconds, lets the photo through: the upload after the bank is checked by parts 1 and 2 whatever was answered here.

## Where it lives

- App: [pick.ts](../../apps/mobile/src/features/media/pick.ts) (the pick, the check, the pre-resize), [crop.ts](../../apps/mobile/src/features/media/crop.ts) (cutting and turning), [before-bank.ts](../../apps/mobile/src/features/media/before-bank.ts) (the check before the bank), [localCheck.ts](../../apps/mobile/src/features/media/localCheck.ts), [client.ts](../../apps/mobile/src/features/media/client.ts) (the upload and the URL), [PhotosScreen.tsx](../../apps/mobile/src/features/media/PhotosScreen.tsx), [PhotoImage.tsx](../../apps/mobile/src/features/media/PhotoImage.tsx); the rule in `.claude/rules/mobile.md`, Images
- API: `POST /photos` and `GET /photos/{id}/{variant}` in [routes.ts](../../apps/api/src/media/routes.ts), `GET` and `POST /photo-check` in [check-routes.ts](../../apps/api/src/media/check-routes.ts); [photos.ts](../../apps/api/src/media/photos.ts) (the service), [pipeline.ts](../../apps/api/src/media/pipeline.ts), [store.ts](../../apps/api/src/media/store.ts), [moderation.ts](../../apps/api/src/media/moderation.ts) (the check, the decision, the night's sweep), [description.ts](../../apps/api/src/media/description.ts), [urls.ts](../../apps/api/src/media/urls.ts), [budget.ts](../../apps/api/src/media/budget.ts), [repo.ts](../../apps/api/src/media/repo.ts), [wiring.ts](../../apps/api/src/media/wiring.ts); the night's jobs in [boot.ts](../../apps/api/src/boot.ts); the slice's [README](../../apps/api/src/media/README.md)
- Contracts: [packages/schema/src/media.ts](../../packages/schema/src/media.ts) (the sizes, the caps, the states)
- Infrastructure: [infra/modules/media](../../infra/modules/media/main.tf) (the bucket, the distribution, `/media/*`, the key group, origin access control), the `RekognitionDetect` statement in [infra/modules/compute](../../infra/modules/compute/main.tf), `moderation = "rekognition"` in [infra/envs/staging/main.tf](../../infra/envs/staging/main.tf); the signing key in SSM ([infra/README.md](../../infra/README.md), Secrets, Media)
- Locally: the compose S3 stand-in (versitygw) presigns its own GETs, refused outside development and test
- Specs: [moderation.feature](../../features/media/moderation.feature), [check-before-bank.feature](../../features/media/check-before-bank.feature)
- ADRs: [ADR-005](../adr/005-media-pipeline-and-delivery.md), [ADR-006](../adr/006-photo-moderation.md), [ADR-008](../adr/008-exposure-budget-and-client-address.md), [ADR-030](../adr/030-reports-and-blocks.md) §2, [ADR-041](../adr/041-velocity.md), [ADR-056](../adr/056-attestation-later-no-screenshot-notice.md) §3, [ADR-090](../adr/090-a-photo-is-checked-before-the-bank.md)
- Issues: #48 (the pipeline), #49 (the check), #52 (the budget), #56 (tips), #253 (the check's own rejections), #296 (the description), #376 (the queue's limit), #184 (the phone's check), #959 (the check before the bank, cutting and turning)

## Open

- **Fifteen minutes.** #397 says signed URLs last 15 minutes. That holds for this route, for a conversation's thumb and for the staff's views (`URL_TTL_MS`). A photo sent in a conversation (#350) is signed to the next five-minute mark plus fifteen minutes, so its URLs live 15 to 20 minutes (ADR-005, History of 2026-10-18). That path is the chat's and is not drawn here: it checks the full size, not the card, before anything is stored, and refuses rather than queues.
- **The phone's own check** is a seam with a pass-through (step 2) until the native batch, #184.
- **Rekognition and AWS's use of content.** AWS may use what its AI services are sent to improve them unless the organisation opts out. The opt-out for every service is declared at the root of the organisation this account manages (`infra/bootstrap/organization.tf`, #691), which only the maintainer applies. It holds since his apply of 2026-11-27, read back as `optOut` (ADR-006 §1).
