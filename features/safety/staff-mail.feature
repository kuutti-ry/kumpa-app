# features/safety/staff-mail.feature
Feature: The panel's mail to staff
  The association promises an answer within a day, so whoever moderates is
  told what waits: a mail each morning and one when a report comes in
  (#929, ADR-089). A mail carries counts and ages, never a name, an account
  id or a word somebody wrote, and it goes to the address given with the
  role. The hour, the quiet between two mails about reports and the days of
  warning are matching_config's.

  Scenario: The morning's mail says what waits, what is new and what is late
    Given five photos wait, two of them since yesterday, and a report that has waited 26 hours
    When it is eight in the morning in Finland
    Then a member of staff gets one mail naming the two queues with their counts, the two new photos and the late report

  Scenario: A morning with nothing waiting sends no mail, and nothing later that day
    Given no queue holds anything
    When it is eight in the morning, and feedback comes in at nine
    Then no mail goes that day, and the next morning's names the feedback

  Scenario: The morning's mail warns of what the night rejects soon
    Given a photo and a recording nobody has looked at for eleven of the fourteen days
    When the morning's mail goes
    Then it says of each that it is rejected within three days unless somebody decides

  Scenario: A report is told of at once, and the next only once an hour has passed
    Given a member of staff was mailed of a report
    When two more reports come in within the hour
    Then nothing goes until the hour is over, and then one mail says two came

  Scenario: No mail counts a report its reader is a party to
    Given a member of staff who uses the app was reported, and a colleague was not
    When the mails go
    Then the colleague's counts the report, and the reader's own say nothing of it

  Scenario Outline: The panel's mail stops for <who>
    Given a member of staff with an address, and a report waiting
    When <what>
    Then neither mail reaches them

    Examples:
      | who                                       | what                               |
      | somebody whose role was taken away        | the role is taken away             |
      | somebody suspended                        | their identity is suspended        |
      | somebody banned                           | their identity is banned           |
      | an address that bounced or complained     | the address is suppressed          |
