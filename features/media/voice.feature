# features/media/voice.feature
Feature: A voice answer is checked before anyone else hears it
  A person may answer one question aloud (ADR-086). A machine listens first
  and a person where the machine is unsure (the maintainer, 29/12/2026):
  Amazon Transcribe says what it heard, and what is clear may be heard by
  others at once. The machine refuses nothing. What it is unsure of waits
  for a moderator, and one nobody listened to within matching_config
  photo_queue_reject_days the night rejects as not reviewed, as a photo.
  The words that were heard are kept nowhere. The lines are matching_config
  voice_check_word_confidence and voice_check_language_confidence, in
  percent, each held to the passage the machine was least sure of, and
  voice_check_quiet_seconds, the longest stretch without a word.

  Scenario Outline: What the check makes of a recording
    Given the check heard <heard> with the words <word_confidence> and the language <language_confidence> percent sure
    And the longest stretch without a word was <quiet> seconds
    Then the recording is <outcome> and a moderator is told <doubts>

    Examples:
      | heard                                          | word_confidence | language_confidence | quiet | outcome  | doubts                |
      | I burn the pancakes every Sunday               | 95              | 99                  | 1     | approved | nothing               |
      | Minä poltan letut joka sunnuntai               | 60              | 50                  | 5     | approved | nothing               |
      | Call me on zero four zero one two three        | 95              | 99                  | 1     | queued   | contact_details       |
      | Soita nolla neljä nolla yksi kaksi kolme       | 95              | 99                  | 1     | queued   | contact_details       |
      | Find me at aino.demo miukumauku example        | 95              | 99                  | 1     | queued   | contact_details       |
      | She is a whore                                 | 95              | 99                  | 1     | queued   | word                  |
      | I burn the pancakes every Sunday               | 59              | 99                  | 1     | queued   | unclear               |
      | I burn the pancakes every Sunday               | 95              | 99                  | 6     | queued   | unclear               |
      | I burn the pancakes every Sunday               | 95              | 49                  | 1     | queued   | language              |
      | I burn the pancakes every Sunday               | unsaid          | unsaid              | 1     | queued   | language, unclear     |
      | nothing                                        | unsaid          | unsaid              | 1     | queued   | nothing_heard         |

  Scenario Outline: Who may hear a voice answer
    Given a voice answer that is <state> and <listener> asks to hear it
    Then the link is <answer>

    Examples:
      | state    | listener                                      | answer  |
      | pending  | its owner                                     | given   |
      | rejected | its owner                                     | given   |
      | approved | somebody shown its owner's card               | given   |
      | pending  | somebody shown its owner's card               | refused |
      | queued   | somebody shown its owner's card               | refused |
      | rejected | somebody shown its owner's card               | refused |
      | approved | somebody never shown its owner's card         | refused |
      | approved | somebody shown the card and blocked since     | refused |
      | approved | somebody shown the card of an owner now paused | refused |

  Scenario: A new recording takes the place of the old one and is checked again
    Given a person whose voice answer others can hear
    When they record another
    Then nobody else hears either until the new one is approved
