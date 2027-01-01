# features/identity/onboarding.feature
Feature: Onboarding and consents
  Matching cannot start without four answers (gender, seeks, an age window,
  a home) and nothing may start without agreeing to the terms and the privacy
  notice as the website has them (the English text binds, ADR-010 §20, §26).
  The special-category consent that the seek answer needs can be withdrawn
  (ADR-019 §4). The account becomes active when everything required is
  there; the name, the height, the education, a language, the intent, two
  photos and three answered questions are asked in the same flow and keep it
  incomplete until done (#46, #146, #891, ADR-010; the maintainer,
  28/12/2026). The few words about oneself are no step. The home is
  features/pond/home.feature's (ADR-061).

  The app opens on what Kumpa is, then asks a newcomer, before the bank login,
  for what everybody is asked (#958, ADR-010 §28; the maintainer, 01/01/2027):
  the name, the gender, the height, the home with what the card says of it, the
  education with the school, the languages, the kids, smoking, whom they seek,
  what for, the photos and three answered questions; then, on one screen, the
  terms and the privacy notice as links and the consent for sensitive answers,
  then the bank (#681, #863, ADR-010 §22, §23). The phone alone waits for the kids and for smoking: an account
  without them is complete. The ages are 18 to 99 from the sign-in on, so
  everybody has some. A new account is then asked the rest, the ages first and
  then what says most on a card, each on a screen that can be skipped and is
  saved as it is answered.

  With no account yet the answers are held on the phone alone, in its keychain
  for this device, bound to one bank attempt and gone thirty days after the
  last answer, and the consent for sensitive answers with them, asked with the
  terms and nowhere else (the maintainer, 01/01/2027), and given like them by
  whoever is at the phone as the bank opens; that attempt's exchange saves them through the account's own routes before the
  app goes home. Somebody with an account goes through "I already have an
  account", past the terms when the phone has recorded an agreement (#418,
  ADR-010 §15). Onboarding's welcome step is the fallback for consents missing
  after the sign-in, and asks only what did not land.

  An answer that does not save after the bank keeps nobody out (#922, ADR-010
  §27; the maintainer, 29/12/2026). The phone keeps it and tries again by
  itself, and asks nothing twice; home opens once the terms and the privacy
  notice are the account's, says what is missing, and the profile takes all of
  it. A card that lacks something it needs is still shown to nobody, and its
  owner is shown nobody.

  The terms and the privacy notice are the website's texts. The app links to the
  newest ones and carries no version of them; the API reads which versions the
  website has every few minutes and keeps the last ones it read, so no login
  waits for the website. When a text changes, everybody is asked once more, in
  the app they have, with no bank login (#911, ADR-010 §26; the maintainer,
  29/12/2026). The sensitive answers' consent is worded in the app and keeps a
  version of its own.

  Scenario: An agreement names the version the website has, whatever the app sends
    Given the website's version of the terms is known to the API
    When the account agrees to the terms, from an app that names no version and from an older one that does
    Then one row names the website's version, with the time and the language

  Scenario: A new version of a text asks everybody once more, and what they agreed to before stays on record
    Given an active account that agreed to the terms and the privacy notice
    When the website has a new version of the privacy notice
    Then the status asks for the privacy notice and not for the terms, and the account stays active
    When the account agrees again
    Then nothing is asked, and two rows name the two versions

  Scenario: The versions read last stand while the website cannot be read
    Given the website does not answer, or answers with something else
    When the account agrees to the terms
    Then the row names the version read last

  Scenario: The sensitive answers' consent counts in its current wording alone
    When the account sends the sensitive answers' consent for an older version
    Then the answer is 409 agreement_outdated and no consent row is written

  Scenario: The same consent is recorded once
    Given the account agreed to the terms
    When it sends the same consent again
    Then there is still one consent row for the terms

  Scenario: The special-category consent can be withdrawn and given again
    Given the account gave the special-category consent
    When it withdraws and later gives it again
    Then two rows exist, one withdrawn and one active, and the status shows the active one

  Scenario: Terms and privacy have no withdrawal route
    When the account tries to withdraw the terms or the privacy consent
    Then the request is refused as not a kind a person withdraws and the consent stays

  Scenario: The account becomes active when every required answer is there
    Given a registered account that has answered nothing
    When it gives both consents, declares a gender, gives the special-category consent, sets whom it seeks, and gives a postal code
    Then the status lists fewer missing steps after each answer, in the order the app asks, the ages never among them, and the account is active at the end with the profile steps still open

  Scenario: Everybody starts with the whole age range saved at the sign-in
    Given a person whose personal identity code no account has
    When they sign in with their bank
    Then the account they get has the ages 18 to 99, and onboarding does not wait for them
    And the next sign-in of the same person leaves the ages as they stand

  Scenario: The onboarding lists the profile steps, in the order the app asks them
    Given an active account whose profile is empty
    When it saves a name, the height, the education, a language and an intent, then uploads three photos, then answers three questions
    Then the missing steps shrink to the photos and the questions, then to the questions alone, and then to none

  Scenario: A change away from non-binary clears the identity label
    Given a non-binary person whose profile has words for their gender and a hide on them
    When they change their gender to another
    Then the words are gone from the profile and the rest of it stays, the hide with it

  Scenario: The seek consent is recorded with the answer and withdrawing it blanks the seek rows
    Given an onboarded account with a politics answer on its profile
    When it withdraws the special-category consent
    Then the seek row is gone and the age window stays, the politics answer and the profile's consent are gone, and the status asks the seek step again
    # A deal-breaker on religion or the parties goes too: features/matching/preferences.feature (#960, #958).

  Scenario: Erasure removes the preferences and the consents and blanks the gender
    Given an onboarded account
    When the account is deleted
    Then its preference rows and its consent rows are gone and the tombstone has no gender

  Scenario: The export lists gender, preferences and every consent
    Given an onboarded account that withdrew the special-category consent and gave it again
    When it downloads its export
    Then the export carries the gender, the two hard preferences and every consent row

  Scenario: The first screen says what Kumpa is before anything is asked
    Given a phone with nobody signed in
    When the app opens
    Then it says what Kumpa is and why it asks for a bank ID, with Get started and I already have an account
    And it shows no legal text and sends nothing

  Scenario: The questions before the bank are held on the phone and sent nowhere
    Given a newcomer who chose Get started
    When they give a name, a gender, a height, a postal code, an education, a language, whether they have and want kids, how they smoke, whom they seek, what they are here for, two photos and three answered questions
    Then each answer is in this phone's keychain alone, the photos as files of the app's own, with the time of the last, and nothing of them has been sent
    And the terms come next, saying that the bank keeps the answers

  Scenario: The school is not asked after comprehensive school
    Given a newcomer on the education
    When they choose comprehensive school
    Then no school is asked, and one chosen before it is taken back with its name abroad and its guild
    And after any other level only the schools that give it are offered, and one chosen before it that does not is taken back

  Scenario: A text with a way to reach the person is refused on the phone
    Given somebody writing a name, a school abroad or an answer to a question before the bank, or a hobby, a job title or the words about themselves after it
    When the text carries a phone number, an address or a handle
    Then the screen says so and stays, and nothing of it is held

  Scenario: The consent for sensitive answers is asked once, with the terms
    Given a newcomer who has answered everything asked before the bank
    When the terms come
    Then the consent stands under them with its switch off, and the bank button shows only once it is given
    And an app closed behind the bank still has it, and asks it nowhere else

  Scenario: The consent for sensitive answers is given by whoever is at the phone
    Given a newcomer who gave the consent and the terms, and no bank opened with them yet
    When the app is left or closed, and somebody comes back to it
    Then the terms come again with the consent's switch off, and the bank button shows only once both are given

  Scenario: The consent for sensitive answers can be taken back before the bank
    Given a newcomer who gave the consent with the terms
    When they come back to the terms and turn its switch off
    Then it is gone from the phone at once, and the bank button does not show until it is given again

  Scenario: The bank button is reached only after the terms and the privacy summary are accepted
    Given a phone that has recorded no agreement to the terms and the privacy notice
    When the person goes on from the first screen
    Then the terms, with the rules and both texts as links, stand where the bank button would be
    And the bank button shows only once both are accepted

  Scenario: The bank login saves the held answers right after the exchange
    Given a newcomer whose answers are bound to the bank attempt they opened
    When that attempt's code is exchanged
    Then the terms and the privacy notice, the name, the gender, the consent, whom they seek, the home and the profile's answers and words are saved in the new account before the app goes home
    And the answers are gone from the phone, and the photos wait to go up

  Scenario: The save after the bank fills only what the account lacks
    Given somebody with an account who answered the questions before the bank anyway
    When that attempt's code is exchanged
    Then the account's name, gender, whom they seek, ages, home, answers and words stay as they were
    And only what the account had not answered is filled from the phone
    And ages an older version of the app held fill only the 18 to 99 that everybody starts with

  Scenario: Sensitive answers are saved only under the consent
    Given a newcomer whose held answers carry whom they seek, a religion and parties, and no consent
    When that attempt's code is exchanged
    Then none of the three is sent, and the rest is saved

  Scenario: The photos picked before the bank go up through the API after it
    Given a newcomer whose sign-in brought two photos from the phone
    When onboarding opens
    Then the photos are uploaded in the order they were picked, behind whatever the person reads
    And their files are removed from the phone once all are up

  Scenario: A caption picked before the bank goes up with its photo
    Given a newcomer whose sign-in brought three photos from the phone, two of them with a caption
    When the photos go up
    Then each caption is saved on its own photo as soon as that photo is up
    And the photo without one has none

  Scenario: A photo that did not go up is offered again
    Given a newcomer one of whose photos the API did not take
    When the others are up
    Then the screen says how many could not be saved, with Try again and Continue
    And Continue removes the files and leads home, which says that photos are missing

  Scenario: An answer that did not save after the bank keeps nobody out
    Given a newcomer whose sign-in brought answers of which the API did not take whom they seek, what for and the home
    When they go on from Identity verified
    Then none of the three is asked again, and home opens
    And the phone remembers that they came through, for as long as they are signed in

  Scenario: What did not save after the bank goes up by itself
    Given answers from the phone that the API did not take
    When the API takes them again
    Then the phone sends those alone, with nothing asked and nothing pressed

  Scenario: A question that fails to save after the bank can be passed
    Given somebody who signed in with no answers on the phone
    When the answer to a question does not save
    Then Continue without this stands under Continue and leads to the next question
    And it stands under no question before its answer has failed to save

  Scenario: Home does not open before the terms and the privacy notice are the account's
    Given somebody who came through onboarding with an answer missing
    When the terms or the privacy notice are to be agreed to
    Then onboarding opens, and home does not

  Scenario: Somebody whose photos cannot be opened goes on without them
    Given a newcomer whose phone cannot open the photos
    When they choose Continue without this
    Then the walk goes on to the questions, and the terms come with no photo held

  Scenario: Identity verified is said once on a first walk
    Given a newcomer whose sign-in brought answers from the phone
    When onboarding opens
    Then it says the identity is verified and that the age is always on the card, before anything else
    And an account that was there before, and comes back to an open step, is not told

  Scenario: Each question after the bank can be skipped
    Given somebody whose sign-in made their account, past Identity verified
    When they press Continue on the ages and skip every question that follows
    Then the ages are saved, each screen leads to the next with nothing more saved, and the last one home
    And somebody who signs in to an account they had is asked none of them

  Scenario: The ages have Continue alone, and until it is pressed the whole range stands
    Given somebody on the ages, the first question after the bank, which suggests five years either way of their own age
    When they leave it without pressing Continue
    Then the 18 to 99 saved at the sign-in stands
    And Continue saves what the screen suggests, or what they chose, and no Skip stands beside it

  Scenario: The questions after the bank go on where they stopped
    Given a new account that answered some of the questions after the bank when the app was closed
    When the app opens again, still signed in
    Then the same screen stands, and what was answered before it is saved
    And once they are through, or signed out, the questions do not come back

  Scenario: What a sign-in still had to save reaches nobody who signs in after it
    Given a newcomer whose code was exchanged and whose first save is still without an answer
    When they are signed out, somebody else signs in on the phone and the answer comes
    Then nothing more of theirs is sent

  Scenario: Answers held for another attempt are saved in nobody's account
    Given answers bound to one bank attempt
    When the code of another attempt is exchanged
    Then nothing held is saved and the answers are gone from the phone

  Scenario: Somebody who signs in to an account is given none of the answers held before
    Given answers bound to a bank attempt that was closed without an answer
    When somebody chooses I already have an account, is cancelled at the bank and signs in at the next try
    Then nothing held is saved and the answers are gone from the phone

  Scenario Outline: A refusal that lasts removes the held answers
    Given a newcomer whose answers are bound to the bank attempt they opened
    When the bank login comes back refused with <refusal>
    Then the answers are gone from the phone and the first screen offers nothing to go on with

    Examples:
      | refusal        |
      | auth_under_18  |
      | auth_banned    |
      | auth_suspended |
      | auth_cooldown  |

  Scenario: A refusal's link nobody here asked for changes nothing
    Given a newcomer whose answers, photos and accepted terms are held and who has not opened the bank
    When a link with a refusal that lasts opens the app
    Then it says the link was not requested from this phone, and all that was held is still there

  Scenario: A cancelled bank login keeps the held answers
    Given a newcomer whose answers are bound to the bank attempt they opened
    When the bank login comes back cancelled
    Then the answers stay, and the next attempt carries them and saves them after its exchange

  Scenario: A walk the phone closed goes on from the screen it stood on
    Given a newcomer who had picked two photos when the app was closed
    When they continue from the first screen
    Then the photos stand again with both, and the questions in their own words follow before the terms

  Scenario: Held answers go thirty days after the last answer
    Given answers and photos held on the phone
    When thirty days and a millisecond pass after the last answer
    Then they are removed as they are read, the photos' files with them, and each new answer moves the thirty days on

  Scenario: The answers given before the bank become consent rows right after the exchange
    Given the person accepted both before the bank
    When the bank login's code is exchanged
    Then the terms and the privacy notice are posted before the app goes home
    And the phone remembers that it recorded them

  Scenario: A phone that has recorded an agreement goes straight to the bank
    Given this phone recorded the terms and the privacy notice after an earlier sign-in
    When the person chooses I already have an account
    Then the bank button shows at once, and the exchange posts no consent

  Scenario: The welcome step asks for the terms and the privacy notice when they are missing after the sign-in
    Given an account whose status lists the terms and the privacy notice as missing after the sign-in
    When onboarding opens
    Then the welcome step shows the terms screen, the rules and both texts as links, with no step number
    And accepting them records both and the phone remembers it

  Scenario: Somebody who agreed before is told that the texts have changed
    Given an active account whose status lists the privacy notice as missing
    When the app opens
    Then the welcome step says that the terms or the privacy notice have changed, over the same button

  Scenario: Somebody who does not agree can log out, take their data or delete the account
    Given an account on the welcome step
    When the person opens the other options
    Then they can log out, get a copy of their data and delete the account, each as in Settings
    And they can go back and agree

  Scenario: An app too old for the sensitive answers' wording offers the update and the same ways out
    Given an account that is asked whom it seeks in an app whose wording of the consent is older than the API's
    When the seeks step opens
    Then the consent cannot be given there, Update the app stands in its place, and the other options are a press away
    And Continue without this leads past the step
