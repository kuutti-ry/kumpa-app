# features/matching/your-choices.feature
Feature: One's own likes, to read again, and never what became of them
  Beside the Later list a person finds whom they liked within the days a like
  waits (the maintainer, 01/01/2027): those sent with a star, the API's fish,
  first, and then the latest first. The list says what the person did and nothing
  of what the other did: somebody who passed stays on it as long as anybody else,
  so nobody's absence tells of a pass. A later like or pass of one's own takes the
  earlier like's place, a match leaves the list, and so does whoever may not be
  shown to the person now, with no word why. Opening one shows the card to read:
  nothing is decided on it, and it comes into no day's log.

  Scenario: One's own likes come with a star first, and then the latest first
    Given "A" liked "B" with a star five days ago, "C" yesterday and "D" today
    When "A" reads the list
    Then "B" comes first, then "D", then "C"

  Scenario Outline: What the other does with the card changes nothing the sender reads
    Given "A" liked "B" yesterday, and "B" has "A"'s card today
    When "B" chooses <choice> on it
    Then "A"'s list and "B"'s card read the same as before, letter for letter

    Examples:
      | choice  |
      | pass    |
      | skip    |
      | nothing |

  Scenario: A match takes both off each other's likes
    Given "A" liked "B" yesterday, and "B" has "A"'s card today
    When "B" likes "A" back
    Then neither's list holds the other, and the earlier like opens no card

  Scenario Outline: A later like or pass of one's own takes the earlier like's place
    Given "A" liked "B" five days ago, and "B"'s card came again yesterday
    When "A" chose <choice> on it
    Then "A"'s list holds <what stands>

    Examples:
      | choice  | what stands            |
      | like    | yesterday's like alone |
      | pass    | nobody                 |
      | skip    | the earlier like       |
      | nothing | the earlier like       |

  Scenario Outline: A like stays on the sender's list for the days it waits
    Given matching_config like_expiry_days is <days>, and "A" liked "B"
    When "A" reads the list <later> days after
    Then "B" is <there>

    Examples:
      | days | later | there |
      | 14   | 13    | on it |
      | 14   | 14    | gone  |
      | 3    | 2     | on it |
      | 3    | 3     | gone  |

  Scenario Outline: The sender's list leaves out whoever may not be shown, and takes them back
    Given "A" liked "B" yesterday
    When <what stands>
    Then "A"'s list leaves out "B" with no word why, and the card answers not_found
    And when it lifts, "B" is back

    Examples:
      | what stands                                 |
      | "A" blocked "B"                             |
      | "B" blocked "A"                             |
      | "B" paused                                  |
      | "B" was suspended                           |
      | "B" was shadow-banned                       |
      | "B" took down the photos that completed them |
      | "A" narrowed their ages past "B"            |
      | "B" narrowed their ages past "A"            |

  Scenario: Opening one of one's likes shows the card and decides nothing
    Given "A" liked "B" yesterday
    When "A" opens it
    Then "B"'s card comes, served as the queue serves one, and today's log holds nobody

  Scenario: Somebody else's like opens for nobody but its sender
    Given "A" liked "B" yesterday, and "C" liked nobody
    When "C" asks for the card at that day and place
    Then the answer is not_found
