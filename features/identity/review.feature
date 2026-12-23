# features/identity/review.feature
Feature: The reviewers' way in
  A store's reviewer has no Finnish bank, and no account exists without one
  (TD-1). The store build carries a labelled lock on its signed-out screens:
  the password of the store's review notes, checked by the API the build was
  made for, turns that one phone to the test environment, where the bank
  login is the test bed's and every person is invented (#560, ADR-081). The
  password signs nobody in.

  Scenario: The reviewers' password is accepted and nothing is created
    Given an environment that holds a reviewers' password
    When that password is presented
    Then the answer is a bare yes
    And no account, session or sign-in attempt exists that did not before

  Scenario: Another password is refused and no log line holds what was typed
    Given an environment that holds a reviewers' password
    When another password is presented
    Then the answer is review_refused
    And no log line holds what was typed or the password held

  Scenario: An environment with no reviewers' password has no way in
    Given an environment that holds no reviewers' password
    When any password is presented
    Then the answer is not_found

  Scenario: Guessing the reviewers' password is limited by the address
    Given an environment that allows two tries a minute from one address
    When a third try comes from that address within the minute
    Then it is refused with rate_limited and the wait, the right password too
    And another address still has its tries

  Scenario: While one password replaces another, both are accepted
    Given an environment that holds two reviewers' passwords
    Then each of the two is accepted
    And a third is refused
