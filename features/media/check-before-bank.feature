# features/media/check-before-bank.feature
Feature: A photo picked before the bank is checked at once
  A newcomer picks their photos before there is an account to upload them to,
  and learned only after the bank that one would not do (#959, ADR-090). The
  app now sends each photo as it is picked. It is checked in memory exactly as
  an upload is, the answer says why it cannot be used, and nothing is kept.
  What the check refuses stays refused: before the bank nobody can be asked to
  look at it. The upload after the bank is checked again. It is off while
  matching_config photo_checks_per_onboarding is 0.

  Scenario Outline: The answer about a photo picked before the bank
    Given photos are checked before the bank
    And the check finds labels <labels> and faces <faces>
    Then the newcomer is told <told>

    Examples:
      | labels             | faces      | told           |
      | none               | 99         | nothing        |
      | none               | none       | no_person      |
      | none               | 99, 98     | several_people |
      | Explicit Nudity 97 | 99         | nudity         |
      | Weapons 93         | 99         | violence       |
      | Hate Symbols 91    | 99         | other          |
      | Explicit Nudity 75 | 99         | nothing        |
      | none               | 70         | nothing        |

  Scenario: A photo checked before the bank is kept by nobody
    Given photos are checked before the bank
    When a newcomer's photo is checked
    Then no photo, no review and no object is stored, whatever the answer
    And no log line carries the number the app sent, the address or why the photo was refused

  Scenario: A check before the bank asks for nothing but what decides
    When the check looks at a photo picked before the bank
    Then it asks for the moderation labels and the faces alone, and for no scene and no smile, glasses or beard

  Scenario: No photo is taken while the check before the bank is off
    Given photo_checks_per_onboarding is 0, or no machine looks at photos here
    Then the app is told it is off, and a photo sent anyway is answered not found

  Scenario: The checks before the bank are counted by onboarding, by address and by day
    Given photos are checked before the bank
    Then one onboarding, one address and everybody together are each refused past their own number
    And another onboarding is not held to the first one's count
