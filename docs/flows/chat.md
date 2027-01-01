# Chat

<!-- draws
apps/mobile/app/chats/index.tsx
apps/mobile/app/chats/[id].tsx
apps/mobile/app/chats/photo/[messageId].tsx
apps/mobile/src/features/chat/ConversationsScreen.tsx
apps/mobile/src/features/chat/ConversationScreen.tsx
apps/mobile/src/features/chat/PhotoBubble.tsx
apps/mobile/src/features/chat/ChatPhotoScreen.tsx
apps/mobile/src/features/chat/YourContacts.tsx
apps/mobile/src/features/chat/ContactShare.tsx
apps/mobile/src/features/chat/SharedContacts.tsx
apps/mobile/src/features/home/StoreRating.tsx
apps/mobile/src/features/media/pick.ts
apps/mobile/src/features/safety/SafetyActions.tsx
apps/mobile/src/features/matching/QueueScreen.tsx
apps/mobile/src/lib/store-rating.ts
apps/api/src/chat/routes.ts
apps/api/src/chat/conversations.ts
apps/api/src/chat/messages.ts
apps/api/src/chat/photos.ts
apps/api/src/chat/contacts.ts
apps/api/src/chat/repo.ts
apps/api/src/chat/archive.ts
apps/api/src/notifications/push.ts
-->

How two people talk once they have matched: the list of their conversations and whose turn each one is, writing to each other, a message arriving while the other person has the app open or later by push, sending a photo, sharing a way to reach them outside the app, ending a conversation, and the phone's own star dialog, twice at most, after a match opened. Everyone with a match goes through it, on both sides.

## Part 1: from a match to a message

```mermaid
flowchart TB
  accTitle: Chat, part 1: from a match to a message
  accDescr: A like that meets a like in People opens a new conversation for the two, and the one who liked first is pushed that there is a new match. The person opens it from the match or from Conversations on the home screen, writes and presses Send. The API refuses a message in words or stores it, and the other person sees it at once in an open conversation, on their turn in the list elsewhere in the app, or after a push when they are away from it.
  subgraph person["The person"]
    s1(["Likes back in People: Well, hello!"])
    s5["Presses Say hello, or Conversations on the home screen"]
    s7["Opens a conversation from its row"]
    s9["Writes in the field and presses Send"]
  end
  subgraph app["The app"]
    s6["Shows the list: Your turn, Their turn, then Archived"]
    s8["Shows the messages and marks the other's read"]
    s11["Says why and keeps the newer draft, or restores the failed message"]
    s18(["Shows Read under the message"])
  end
  subgraph api["The API"]
    s2["Opens a new conversation for the two, with the parts both likes named, and ends one left archived between them"]
    s3["Pushes the one who liked first: You have a new match"]
    s10{"Is the message taken?"}
    s12["Stores it in order, hands the turn to the other, and brings an archived conversation back"]
    s16["Pushes their phone: You have a new message"]
  end
  subgraph other["The other person"]
    s4(["Finds it in Conversations, on their turn"])
    s13{"Where is the other person?"}
    s14["Sees it at once, and their app marks it read"]
    s15(["Sees it on their turn in the list and on the home screen"])
    s17(["Opens the app, from the push or not, and sees it unread"])
  end
  s1 --> s2
  s2 --> s3
  s3 --> s4
  s2 --> s5
  s5 -->|"Conversations"| s6
  s5 -->|"Say hello"| s8
  s6 --> s7
  s7 --> s8
  s8 --> s9
  s9 --> s10
  s10 -->|"no"| s11
  s11 --> s9
  s10 -->|"yes"| s12
  s12 --> s13
  s13 -->|"in this conversation"| s14
  s13 -->|"elsewhere in the app"| s15
  s13 -->|"away from the app"| s16
  s16 --> s17
  s14 --> s18
```

### Steps

1. The person likes someone in [People](queue.md) who has already liked them, or does so on a card opened from the Later list: it's a match. The screen says "Well, hello!", with "Say hello" and "Back to people" ("Back to your choices" on a card opened from the Later list, whose place the conversation then takes, so that coming back leads to Your choices).
2. In the same moment the API opens a new conversation for the two, with nothing said in it yet, so it is both people's turn. The part of the card each like named, if any ([People](queue.md), part 2), goes with it. A conversation of the same two left archived from an earlier match ends then, as an end does, with what either shared there (part 4): a pair has one conversation they can write in.
3. After the like's answer, the API pushes the other person, the one whose earlier like the match met: "You have a new match", never saying with whom, whether or not they have the app open, if their Matches switch is on, it is not the quiet hours, and a phone of theirs is signed in and lets Kuutti notify ([Notifications](notifications.md)). The person who just liked is pushed nothing: they saw the match.
4. The other person finds the conversation at their next look at Conversations, under Your turn, with no line under the name; a tap on the push opens Conversations. Nothing else tells them: there is no notice in the app.
5. The person presses "Say hello": 8. Or, then or any time later, "Conversations" on the home screen, which shows how many messages wait unread: 6.
6. The list, "Conversations", with the person's own photo at the top right, the way to their profile, and the conversations in groups, each newest first, a group with nobody in it left out: "Your turn", with how many conversations wait on the person, those whose last thing said, a message or a shared contact, came from the other person, and every match where nothing has been said yet; "Their turn"; and "Archived", which holds a conversation quiet for `silent_match_archive_days`, which the night moves there, and one that has ended, which names nobody ("Conversation ended"). From `your_turn_warning` conversations on their turn, a line above the groups says that nobody new can be liked while `your_turn_limit` of them wait (the like itself is refused in [People](queue.md)); with either set to 0 there is no line. A row is the other person's name and age with their photo, the last line ("You: …" before one's own, "Photo" for a photo without words), when, and how many are unread; a match where nothing has been said has no line under the name. With no conversation at all: "No conversations yet." The list moves at once when a message comes, and says "Connection lost. Reconnecting…" while its live connection is down. Pulling it down reads it again.
7. The person opens a conversation by its row.
8. The messages, oldest at the top, the person's own on the right, a line where the day changes; "Earlier messages" loads more. Above the first message, once nothing earlier is left to load, the parts the two likes named, each read from its card as it stands and left out once gone: "You liked their photo", "You liked their answer to: {prompt}", "You liked their voice answer", "You liked their bio" or "You liked what you share: {option}", and "They liked your …" the same way, a photo with a small copy of it. They are no messages: nobody sent them, the list never shows them, and an ended conversation shows neither. While the conversation is on the screen in front of the person, the app marks the other's messages read. "Online" shows under the header while the other person has the app open. An archived conversation says above the field "This conversation was quiet for a week. Write to bring it back."
9. The person writes in the field, "Message", and presses Send, which is off while the field is empty. No count of characters comes first: past `message_max_length` the line beside Send says "The message is too long. Make it shorter and send it again." and Send stops. The message shows at once with "Sending…" under it.
10. The API takes it, or refuses it and stores nothing. Refused: 11. Taken: 12.
11. The app says why under the field, and restores the words for another try unless a newer draft was typed meanwhile; that draft stays: "Messages can’t include e-mail addresses, links, phone numbers or social media handles. To share a number or username, save it in Settings under Ways to reach you. Then share it from the top of the conversation." (part 3); "Too many messages in a row. Wait a moment and try again." over `messages_per_minute`; "This conversation has ended, so the message was not sent.", and the screen reads the conversation again, which shows it ended (part 4); and when nothing answers, "The message was not sent. Check your connection and send it again." Back to 9; the same words sent again are never doubled.
12. The API stores the message in the conversation's order, and the conversation is now the other person's turn. An archived conversation comes back out of Archived for both. A person under a shadow ban sees their own message as sent, and the other person never gets it while the ban stands, nor a push of it (see [Report and block](report-and-block.md)).
13. Where the other person is decides how they learn of it. In this conversation: 14. Elsewhere in the app: 15. Away from the app: 16.
14. The message appears on their screen at once, and since they have it in front, their app marks it read: 18.
15. The list moves the conversation to the top of Your turn with the new line and its unread count, and the home screen's Conversations count goes up.
16. After the send's answer, the API pushes their phones "You have a new message", never what it says or who sent it, if their Messages switch is on, it is not the quiet hours, a phone of theirs is signed in and lets Kuutti notify, and no push of this conversation went to them within `message_push_min_interval_minutes` ([Notifications](notifications.md)). Otherwise nothing is pushed, and nothing is kept to send later.
17. When they next open the app, by a tap on the push, which opens Conversations, or not, its live connection catches up on what came meanwhile, and the list and the conversation show the message, unread.
18. The person who wrote it sees "Read" under their last message the other has read, at once while they have the conversation open, otherwise when they next open it. The read mark of a person under a shadow ban goes no further, for the one who wrote, than the newest message from before the ban began.

## Part 2: a photo

```mermaid
flowchart TB
  accTitle: Chat, part 2: a photo
  accDescr: The person adds a photo from the phone's library. The app shrinks it without its location data and shows it above the field. On Send, the API refuses first what it can without the picture, then re-encodes it and has the automatic check read it. What the check is sure of is refused in words and nothing is stored. Otherwise the photo is sent as a message, and the other person sees it small in the thread and full size on a tap.
  subgraph person["The person"]
    s19(["Presses Add photo and picks a picture from the library"])
    s22["Adds a few words if they like, and presses Send"]
  end
  subgraph app["The app"]
    s20["Checks the picture on the phone: not built yet, #184"]:::notbuilt
    s21["Shrinks it without its location data, and shows it above the field"]
    s24["Says why in words"]
  end
  subgraph api["The API"]
    s23{"Taken before the picture is read?"}
    s25["Re-encodes it without its data, makes its sizes, and the automatic check reads it"]
    s26{"Is the check sure it is not allowed, or could it not run?"}
    s27["Stores the photo and sends it as a message"]
  end
  subgraph other["The other person"]
    s28["Sees it small in the thread, with the words under it"]
    s29(["Taps it and sees it full size"])
  end
  s19 --> s20
  s20 --> s21
  s21 --> s22
  s22 --> s23
  s23 -->|"no"| s24
  s23 -->|"yes"| s25
  s25 --> s26
  s26 -->|"yes"| s24
  s26 -->|"no"| s27
  s24 --> s22
  s27 --> s28
  s28 --> s29
  classDef notbuilt stroke-dasharray: 5 5
```

### Steps

19. In a conversation, the person presses Add photo beside the field and picks one picture from the phone's library. Without access to the photos: "Kumpa could not open your photos. Allow access in the phone's settings and try again."
20. Not built yet (#184): the app is to check the picture on the phone before any of it leaves the phone, and refuse a nude one there and then ("This photo cannot be used."). Until then every picture passes.
21. The app shrinks the picture on the phone, which leaves its location and camera data behind, and shows it above the field with Remove photo; a screen reader hears "Photo attached." A picture the phone cannot read: "The photo could not be read. Try another picture." The app's own copy of the picture is deleted once it is sent, refused for the picture itself, taken off or replaced, or once the conversation has ended or is left; while it stays attached for another try (24), so does the copy.
22. The person may write a few words to go under it, and presses Send. The photo shows in the thread with "Sending…" and how far it has gone.
23. The API first refuses what it can without reading the picture: a conversation that has ended; words that break a message's rules (step 11); the day's photos, `message_photos_per_day`, or the day's tries, refused ones included, `message_photo_attempts_per_day`, both until midnight in Finland; and `messages_per_minute`, shared with the texts. Refused: 24. Otherwise: 25.
24. The app says why: "You’ve reached today’s limit for sending photos. You can send more after midnight." for the day's photos, step 11's words for the words and the pace, and step 25's and 26's for the picture. A refusal of the words or the pace, or a busy check, keeps the photo attached for the next try; a refusal of the picture takes it off. Back to 22, or to 19 for another picture.
25. The API reads the picture as it reads a profile photo: a file that is no picture, or too large, is refused (24, "This file is not a photo Kumpa can use. Choose a JPEG, PNG or WebP picture.", "The photo is too large. Choose a smaller picture."); it is re-encoded without its data, made into its sizes, the original never kept, and the automatic check reads it before anything is stored.
26. The check is sure it shows nudity, violence or something else not allowed: 24, "Not sent. Photos with nudity cannot be sent on Kumpa.", "Not sent. Photos with violence or weapons cannot be sent on Kumpa." or "Not sent. This photo cannot be sent on Kumpa; try another one.", and nothing is stored. The check could not run, or too many photos are on their way at once: 24, "Many photos are being processed right now. Try again in a moment." Otherwise, also when the check is unsure: 27. No person looks at a photo sent in a conversation.
27. The API stores the photo and sends it as a message, in order, as a text is sent (12 to 17 hold for it too). The sender's thread shows it small, with the words under it.
28. The other person sees it small in the thread, its words under it, or "Photo" in the list without words. Only the two of them can see it; it is never on anybody's card.
29. A tap opens it full size, "Photo, full size", with "Back to the conversation"; under a photo the other person sent stands Report this photo while the conversation can be reported ([Report and block](report-and-block.md)). When the sender deletes their account, the message stays and reads "Photo removed".

## Part 3: sharing a contact

```mermaid
flowchart TB
  accTitle: Chat, part 3: sharing a contact
  accDescr: The person keeps a phone number or a username in Settings, under Ways to reach you, where nobody sees it; it is kept as its field is left. In a conversation that has not ended, Share contact shares one with one press. The other person sees it under the conversation's header at once, with a button to open it in its app or to call, and one to copy it, and nothing asks them to share back. A stop, a change or a removal shows on the other side at once, and the end of the conversation ends every share.
  subgraph person["The person"]
    s30(["Types a number or a username under Ways to reach you, and leaves the field"])
    s34["In a conversation, presses Share contact, then Share beside one"]
    s40["Stops sharing it, changes it or removes it"]
  end
  subgraph app["The app"]
    s32["Says what is wrong with it, and keeps the words"]
    s36["Says why in words in the dialog"]
  end
  subgraph api["The API"]
    s31{"Is it one of its kind?"}
    s33["Keeps it in its one form, seen by nobody"]
    s35{"Is it shared?"}
    s37["Shares it in this conversation only, and brings an archived one back"]
  end
  subgraph other["The other person"]
    s38["Sees it under the conversation's header, with Open or Call, and Copy"]
    s39(["Opens it in its app or copies it, and nobody is told"])
    s41(["Sees the change at once"])
  end
  s30 --> s31
  s31 -->|"no"| s32
  s32 --> s30
  s31 -->|"yes"| s33
  s33 --> s34
  s34 --> s35
  s35 -->|"no"| s36
  s36 --> s34
  s35 -->|"yes"| s37
  s37 --> s38
  s38 --> s39
  s38 --> s40
  s40 --> s41
```

### Steps

30. The person opens Settings, where the row Ways to reach you, under Notifications and contacts, names the kinds kept, or says "Add a way to reach you". It opens in place: "Your contact details stay private until you share them in a conversation. If you change or remove a detail, it updates immediately everywhere you’ve shared it." Then one of each kind, each with its service's mark: Phone number (with "For another country's number, choose its code first." and the Country code, Finland's until another is chosen), WhatsApp, Telegram, Instagram and Snapchat. There is no Save: the person types one and leaves the field, which keeps it.
31. The app checks its form first, and the API again. Not one of its kind: 32. Otherwise: 33.
32. The app says what is wrong for that kind under the field, for example "That does not look like a phone number. Write it with its country code (+358…) or as a Finnish number starting with 0." or "The number looks too short. Check for missing digits.", keeps the words, and checks them again as the person types. Back to 30. Settings asks before it is left with words that were not kept, including a valid draft not yet sent or a save still in flight. "Keep editing" returns to the field; "Leave without saving" discards words not yet sent and starts no save on unmount. A request already sent can still complete.
33. The API keeps it in its one form (a Finnish number from 0 becomes +358…, a username loses its @) and the field says "Saved." Nobody sees it. An emptied field takes nothing away ("This contact is still saved. Choose Remove to delete it."); Remove does. A keep, a change and a removal each count against `messages_per_minute`: past it, "Too many changes in a row. Wait a moment and try again."; a failure, "That didn’t work. Try again." Either has a Try again button while pressing it would send the words; a removal is tried again with Remove.
34. In a conversation that has not ended, with a contact kept, Share contact is in the header. The dialog, "Share a contact", says "{name} can see each detail as soon as you share it. You can stop sharing at any time, but {name} may already have saved a copy." Each contact kept has its mark, its kind and value, and Share, or Stop sharing once shared. The person presses Share beside one.
35. Refused: 36. Shared: 37.
36. The app says why in the dialog: "This conversation has ended, so nothing was shared."; "First save this contact in Settings under Ways to reach you." when it was removed on another phone; "This conversation is no longer available."; "Too many changes in a row. Wait a moment and try again." over `messages_per_minute`; and otherwise "That didn’t work. Try again." The first three have the screen read the conversation again. Back to 34.
37. The API shares it in this conversation only; an archived conversation comes back out of Archived. The button turns to Stop sharing, and a screen reader hears "Shared. {name} sees it now." Nothing asks the other person to share back. A share keeps a conversation out of the archive as a message does, and is an answer, as a message is: the conversation is now the other person's turn.
38. The other person sees it under the conversation's header, at once while they have it open, otherwise when they next open it: the service's mark and "Instagram: …" as text they can select, with Open beside it (Call for a phone number) and Copy. No push tells of a share. What a person shares under a shadow ban does not reach the other person while the ban stands.
39. Open takes them to the contact in its service's app, or its page where the app is not installed, or calls the number; a phone that will not open it says "This did not open on your phone.", and Copy stays. Copy puts it on the phone's clipboard and says so, as "Instagram copied." Neither tells Kuutti or the person who shared it.
40. The person presses Stop sharing in the same dialog (a screen reader hears "No longer shared here."), or changes or removes the contact in Settings (Remove: the field empties, and a screen reader hears "Removed from all conversations where you shared it.").
41. The other person sees the change at once: the new value, or nothing. When the conversation ends, by any of the ways in part 4, every share in it ends, and nothing shows either way.

## Part 4: ending a conversation

```mermaid
flowchart TB
  accTitle: Chat, part 4: ending a conversation
  accDescr: More in the conversation's header offers Block, Report and block and End conversation, or in an ended conversation Report and block alone while it can still be reported. End conversation, once confirmed, ends it for both and blocks nobody. The person is back on the list, which says so, with the way to the support page, and both find it among the archived, naming nobody, with no way to write. Block and report are the Report and block flow.
  subgraph person["The person"]
    s42(["Presses More in the conversation's header"])
    s46{"Which?"}
    s47(["Block, or Report and block: see Report and block"])
    s48["Confirms End this conversation?"]
  end
  subgraph app["The app"]
    s43{"Has the conversation ended?"}
    s44["Offers Block, Report and block, and End conversation"]
    s45["Offers Report and block alone, while it can still be reported"]
    s50(["Back on the list: The conversation has ended."])
  end
  subgraph api["The API"]
    s49["Ends it for both, blocks nobody, and ends what either shared there"]
  end
  subgraph other["The other person"]
    s51(["Finds it ended under Archived: no name, no way to write"])
  end
  s42 --> s43
  s43 -->|"no"| s44
  s43 -->|"yes"| s45
  s44 --> s46
  s45 --> s47
  s46 -->|"Block, or Report and block"| s47
  s46 -->|"End conversation"| s48
  s48 --> s49
  s49 --> s50
  s49 --> s51
```

### Steps

42. In a conversation the person presses More in the header, beside Share contact.
43. Has the conversation ended? No: 44. Yes: 45.
44. The dialog "Report, block or end" only chooses: Block, Report and block, and End conversation, with nothing under them, and Cancel.
45. In an ended conversation the dialog offers Report and block alone, while the conversation can still be reported: for `report_after_close_days` after it ended, and not once the other person has deleted their account. After that there is no More.
46. Block, or Report and block: 47. End conversation: 48.
47. See [Report and block](report-and-block.md).
48. The confirmation: "End this conversation?", "The conversation will move to Archived for both of you. You can still read it, but neither of you can send messages. Kumpa won’t say who ended it. Nobody is blocked, and you can both still report the conversation for a while." The person presses End conversation; Cancel leaves it as it was. A failure: "That didn’t work. Try again."
49. The API ends it for both; only its two people can end it, and ending it again changes nothing. Nobody is blocked. What either shared there ends. Every message stays, for both, to read and never to add to, and each side's Read stays where it was.
50. The person is back on the list, which says "The conversation has ended.", with "Support when it's hard", the way to the support page. The conversation is under Archived as "Conversation ended" with its last line; opened, its heading says "Conversation ended", and where the field was stands only "Support when it's hard".
51. The other person finds it the same way, under Archived as "Conversation ended", with no name, age or photo; inside, "The other person" before their messages, the same heading, and "Support when it's hard" where the field was. A conversation open on their screen turns so at once, and a screen reader hears "This conversation has ended." Nothing says who ended it or how: an end, a block, a report and a ban all read the same. Either of them may still report it for `report_after_close_days`. They are not shown each other in [People](queue.md) for `ended_cooldown_days` after the end, and then only as somebody seen before; a new match then opens a new conversation (step 2). A conversation the other person's deletion ended reads instead "Deleted user", with "This person deleted their account."

## Part 5: rating the app, twice at most

```mermaid
flowchart TB
  accTitle: Chat, part 5: rating the app, twice at most
  accDescr: After a person has opened a match's conversation and is back on the home screen, the app asks the phone to show its own star dialog. It asks a second time for a match made since the first, some months on at the earliest, and never again. It waits a few seconds, and puts it off to the next return when the person leaves home or the app, or home shows an unread notice or the offer of notifications. The store decides whether the dialog shows, and tells the app nothing.
  subgraph person["The person"]
    s52(["Opens a match's conversation"])
    s53["Comes back to the home screen"]
    s57(["Rates the app in the phone's own dialog, or closes it"])
  end
  subgraph app["The app"]
    s54{"Still on home after a few seconds, with nothing there to answer?"}
    s55{"Asked on this phone before?"}
    s59{"Some months on, and the match made since?"}
    s56["Notes on the phone that it asks, and asks the phone for its star dialog"]
    s58(["Asks nothing"])
  end
  s52 --> s53
  s53 --> s54
  s54 -->|"no: the next return"| s53
  s54 -->|"yes"| s55
  s55 -->|"never"| s56
  s55 -->|"once"| s59
  s55 -->|"twice"| s58
  s59 -->|"yes"| s56
  s59 -->|"no"| s58
  s56 --> s57
```

### Steps

52. The person opens the conversation of a match (8), from "Say hello" or from the list. Either of the two does this for themselves. A conversation that could not be read, or that is gone, is not opened.
53. They come back to the home screen. Opening the app on home is no return: the match has to have been opened since the app started.
54. Is the person still on home after a few seconds, with the app in front, and nothing there that waits for an answer, an unread notice or the offer of notifications ([Notifications](notifications.md))? Yes: 55. No: the next return to home (53), also when the notice or the offer has been answered meanwhile.
55. Asked on this phone before? Never: 56. Once: 59. Twice: 58. The phone remembers it by itself, and neither Kumpa's servers nor its logs learn that somebody was asked.
56. The app notes on the phone that it asks, the first time with the date, then asks the phone for the store's own star dialog. Nothing of Kumpa's comes before it or around it, and everybody is asked alike, whether or not they seem happy. Only the app from the stores asks, and not on a phone a store's reviewer has turned to the test environment ([Signing in](sign-in.md)).
57. The person rates the app in the phone's dialog or closes it. Apple or Google decides whether the dialog shows at all, and neither tells the app that it did or what became of it. What a person wants to tell Kumpa goes through Give feedback ([Settings, consents and feedback](settings-and-feedback.md)), open to everybody as before.
58. Nothing is asked. After the second time nothing is asked again; after the first, a later match may still bring the second (59).
59. Have some months passed since the first time, and was a match the person has opened since the app started made after it? Yes: 56. No: 58. A conversation from before the first time brings no second, however often it is opened. The stores tell the app nothing (57), so the second time comes also to a person who rated Kumpa the first.

## Where it lives

- Screens: [chats/index.tsx](../../apps/mobile/app/chats/index.tsx) (the list), [chats/[id].tsx](../../apps/mobile/app/chats/%5Bid%5D.tsx) (a conversation), [chats/photo/[messageId].tsx](../../apps/mobile/app/chats/photo/%5BmessageId%5D.tsx) (a photo full size), [settings/index.tsx](../../apps/mobile/app/settings/index.tsx) (Settings, whose Ways to reach you row opens in place in [SettingsScreen.tsx](../../apps/mobile/src/features/settings/SettingsScreen.tsx)); in the chat feature ([README](../../apps/mobile/src/features/chat/README.md)) [ConversationsScreen.tsx](../../apps/mobile/src/features/chat/ConversationsScreen.tsx), [ConversationScreen.tsx](../../apps/mobile/src/features/chat/ConversationScreen.tsx), [PhotoBubble.tsx](../../apps/mobile/src/features/chat/PhotoBubble.tsx), [ChatPhotoScreen.tsx](../../apps/mobile/src/features/chat/ChatPhotoScreen.tsx), [YourContacts.tsx](../../apps/mobile/src/features/chat/YourContacts.tsx) (Ways to reach you), [ContactShare.tsx](../../apps/mobile/src/features/chat/ContactShare.tsx), [SharedContacts.tsx](../../apps/mobile/src/features/chat/SharedContacts.tsx) with [contactLink.ts](../../apps/mobile/src/features/chat/contactLink.ts) and [ContactMark.tsx](../../apps/mobile/src/features/chat/ContactMark.tsx), [ChatsButton.tsx](../../apps/mobile/src/features/chat/ChatsButton.tsx) (home's Conversations), [notice.ts](../../apps/mobile/src/features/chat/notice.ts) (what the list says after an end), the live connection in [store.tsx](../../apps/mobile/src/features/chat/store.tsx) and [socket.ts](../../apps/mobile/src/features/chat/socket.ts); the photo's chain on the phone in [media/pick.ts](../../apps/mobile/src/features/media/pick.ts) and [media/localCheck.ts](../../apps/mobile/src/features/media/localCheck.ts); More in [safety/SafetyActions.tsx](../../apps/mobile/src/features/safety/SafetyActions.tsx); the match in [matching/MatchPop.tsx](../../apps/mobile/src/features/matching/MatchPop.tsx); a push's tap in [notifications/PushNotifications.tsx](../../apps/mobile/src/features/notifications/PushNotifications.tsx); the star dialog's moment in [StoreRating.tsx](../../apps/mobile/src/features/home/StoreRating.tsx) on home, and the request in [store-rating.ts](../../apps/mobile/src/lib/store-rating.ts)
- API: the chat slice ([README](../../apps/api/src/chat/README.md)), its routes in [routes.ts](../../apps/api/src/chat/routes.ts): `GET /conversations`, `GET /conversations/{id}`, `GET` and `POST /conversations/{id}/messages`, `POST /conversations/{id}/photos`, `POST /conversations/{id}/read`, `POST /conversations/{id}/unmatch`, `GET /contacts`, `PUT` and `DELETE /contacts/{kind}`, `GET /conversations/{id}/contacts`, `POST` and `DELETE /conversations/{id}/contacts/{kind}`; the live socket `GET /ws` in [ws.ts](../../apps/api/src/chat/ws.ts), [live.ts](../../apps/api/src/chat/live.ts), [listen.ts](../../apps/api/src/chat/listen.ts) and [presence.ts](../../apps/api/src/chat/presence.ts); [messages.ts](../../apps/api/src/chat/messages.ts), [photos.ts](../../apps/api/src/chat/photos.ts), [contacts.ts](../../apps/api/src/chat/contacts.ts), [conversations.ts](../../apps/api/src/chat/conversations.ts) (the list, the end, and the opening a match calls), [repo.ts](../../apps/api/src/chat/repo.ts) (whose turn, and what a shadow ban withholds), the night's archive in [archive.ts](../../apps/api/src/chat/archive.ts); the pushes of a message and a match in the notifications slice's [push.ts](../../apps/api/src/notifications/push.ts)
- Spec: [conversations.feature](../../features/chat/conversations.feature), [your-turn.feature](../../features/chat/your-turn.feature), [live.feature](../../features/chat/live.feature), [photos.feature](../../features/chat/photos.feature), [contact-share.feature](../../features/chat/contact-share.feature), [closing.feature](../../features/chat/closing.feature); whom a push tells in [push.feature](../../features/notifications/push.feature), [anchors.feature](../../features/chat/anchors.feature).
- Maestro: [chat-text.yaml](../../apps/mobile/e2e/flows/chat-text.yaml), [chat-live.yaml](../../apps/mobile/e2e/flows/chat-live.yaml), [chat-photo.yaml](../../apps/mobile/e2e/flows/chat-photo.yaml), [contact-share.yaml](../../apps/mobile/e2e/flows/contact-share.yaml), [chat-report.yaml](../../apps/mobile/e2e/flows/chat-report.yaml) (More in an open and in an ended conversation), [queue.yaml](../../apps/mobile/e2e/flows/queue.yaml) (the part a like named, above the first message)
- ADRs: [ADR-031](../adr/031-chat.md) (the chat: §3 the send, §4 what each side reads, §8 the archive, §9 the live socket, §10 a photo, §11 contacts), [ADR-005](../adr/005-media-pipeline-and-delivery.md) (the 2026-10-18 amendment: a photo sent in a conversation), [ADR-038](../adr/038-the-match.md) §1 (a match opens the conversation), [ADR-062](../adr/062-one-queue.md) (§5 whose turn, §6 the clock after an end, §7 a second match), [ADR-055](../adr/055-push.md) (§4 the message's push, §5 the match's), [ADR-030](../adr/030-reports-and-blocks.md) §12 (the end of a conversation, More), [ADR-077](../adr/077-the-anchored-like.md) (the parts the likes named)
- Rules: the register's [Match](../decisions.md#match), [Chat](../decisions.md#chat) and [Notifications](../decisions.md#notifications) rows

## History

- 2026-10-17 (#348, PR #352): conversations with text messages: the list with its Open and Archived groups, the unread count on the home screen, Read under a message, and the night's archive of a quiet conversation.
- 2026-10-18 (#349, PR #354): messages, Read and Online arrive live while the app is open, and a line says when the connection is lost.
- 2026-10-18 (#350, PR #361): a photo from the library, through the pipeline and the automatic check, small in the thread and full size on a tap.
- 2026-10-18 (#103, PR #363): contacts kept in Settings, Your contacts, and shared into a conversation with one press.
- 2026-10-18 (#351, #84, PR #365): More in the conversation's header: report, block or end; an ended conversation names nobody, and either person may still report it for a while.
- 2026-10-19 (#351, #84, PR #366): ending and blocking read the same to the other person, Read stays where an end found it, End conversation's confirmation says either can still report it, and the Archived group says what it holds.
- 2026-10-20 (#100, PR #384): a like meeting a like opens the conversation; the other person finds it at their next look at Conversations.
- 2026-10-25 (#102, PR #459): a new message pushes the other person while they are away from the app, at most once a conversation in a while, and a match pushes the one who liked first; a tap opens Conversations.
- 2026-10-28 (#474, PR #485): Snapchat joins the contacts one can keep and share, and Your contacts is renamed Ways to reach you.
- 2026-10-28 (#474, PR #486): a contact shows its service's mark before its name, in Settings, in the share dialog and under the conversation's header.
- 2026-10-29 (#470, PR #498): a shadow-banned person's read mark no longer reaches the other side past the newest message from before the ban.
- 2026-10-30 (#511, PR #516): Ways to reach you opens in place in Settings' one list and keeps a contact as its field is left, with no Save; a phone number takes its country code from a list.
- 2026-10-30 (#510, PR #531): an ended conversation has the way to Support when it's hard where the field was, and so has the list under what an end, a block or a report left to say.
- 2026-10-30 (#473, PR #537): a shared contact has Open (Call for a phone number) and Copy beside it, and neither tells anybody.
- 2026-11-03 (#502, PR #578): the list groups the open conversations by whose turn it is, with how many wait on the person and a line as the your-turn limit nears; a second match of the same two opens a new conversation and ends one left archived; the two are kept apart for a while after an end.
- 2026-11-04 (#581, PR #591): a contact's Try again in Ways to reach you shows only while pressing it would send something.
- 2026-11-05 (#581, PR #602): an ended conversation reads by its heading, and a screen reader hears when one ends on the screen; the composer's count goes, and past the longest message the line beside Send says it is too long; the match and the share dialog explain less, and More's first step only chooses.
- 2026-11-13 (#657): a failed send preserves a newer draft, and a failed background refresh preserves an already loaded empty conversation. Settings asks before leaving an unsent contact or a save still pending; choosing to leave sends no discarded draft.
- 2026-11-16 (#700, PR #701): the refusals of a photo name the app Kumpa.
- 2026-11-18 (#681): a match on a card opened from the Later list, the list Later puts people on, leads back to it as "Back to Later list".
- 2026-11-20 (#411): in the Kumpa look, the one a phone starts in, a match says "Well, hello!" and its way to the conversation is "Say hello".
- 2026-11-26 (#463): a conversation shows above its first message the part of each other's card the two likes named, a photo with a small copy of it.
- 2026-12-25 (#55): the sharing dialog warns that the other person may save a contact before sharing stops.
- 2026-12-26 (#861): a match always says "Well, hello!"; the older "It's a match" went with the look it belonged to.
- 2026-12-27 (#884): the app deletes its own copy of an attached photo once it is sent, refused for the picture itself, taken off or left behind; the phone kept it for weeks.
- 2026-12-29 (the designers' "Let them hear you"): the lines above the first message may name a voice answer; no recording plays there.
- 2026-12-29 (#886): once a match's conversation was opened, the next return to home brings the phone's own star dialog, once.
- 2026-12-31 (#886): the star dialog may come a second time, for a match made since the first, some months on at the earliest, and never after that.
- 2027-01-01 (#975): a match made on a card from the Later list opens its conversation in the card's place, and the way back from it is Your choices; the list of conversations has the person's own photo at its top right, the way to the profile.
