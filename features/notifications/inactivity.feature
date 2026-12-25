Feature: One email after a long absence
  A reminder is a choice of its own. It names nobody.

  Scenario: Only the caller can opt in to an inactivity email
    Given two accounts with all four notification choices on
    When one person asks for an inactivity email
    Then only that person's separate email choice is on

  Scenario: Only a quiet account with permission and a deliverable address gets a reminder
    Given people who last used Kumpa at least ninety days ago
    When the nightly job runs
    Then only people who opted in with a confirmed unsuppressed address get an email

  Scenario: A return on any phone restarts the silence even after the session is swept
    Given a person who opted in and returned on another phone
    When that session is removed
    Then no reminder leaves until ninety days after the return

  Scenario: One reminder per account even across another opt-in
    Given a person who has had a reminder
    When they use its one-click unsubscribe and switch reminders on again
    Then announcements are unchanged and no second reminder leaves

  Scenario: Erasure forgets the reminder and keeps only the suppressed address hash
    Given a person who chose a reminder and whose address bounced
    When the person exports and erases their account
    Then the choice is exported and erased and the hash still stops mail
