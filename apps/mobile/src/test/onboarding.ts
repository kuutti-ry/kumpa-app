import type { OnboardingStatus } from "@kuutti/schema";

/** GET /onboarding for somebody signed in with everything in, but for what the test changes. */
export const onboardingStatus = (changed: Partial<OnboardingStatus> = {}): OnboardingStatus => ({
  state: "active",
  age: 36,
  gender: "woman",
  home: null,
  preferences: { seeks: null, ageWindow: null },
  consents: { terms: "t", privacy: "p", specialCategory: "s" },
  currentVersions: { terms: "t", privacy: "p", special_category: "s" },
  nextChange: { gender: null },
  missing: [],
  complete: true,
  ...changed,
});
