import { z } from "zod";
import { AccountState } from "./account-state.ts";

/**
 * Onboarding and consents (#46, ADR-010): the four answers matching cannot
 * start without and the consents nothing may start without. Gender is self-declared (rule 3); seeks and the age window are the
 * hard filters of rule 7; a consent names the version of the text it is for.
 */

export const GENDERS = ["woman", "man", "non_binary"] as const;
export const Gender = z.enum(GENDERS).meta({ id: "Gender" });
export type Gender = z.infer<typeof Gender>;

export const AGE_MIN = 18;
export const AGE_MAX = 99;

export const AgeWindow = z
  .object({
    min: z.int().min(AGE_MIN).max(AGE_MAX),
    max: z.int().min(AGE_MIN).max(AGE_MAX),
  })
  .strict()
  .refine((w) => w.min <= w.max, { message: "min is at most max", path: ["max"] })
  .meta({ id: "AgeWindow" });
export type AgeWindow = z.infer<typeof AgeWindow>;

const distinct = (values: readonly string[]) => new Set(values).size === values.length;

/**
 * Whom one seeks, the age window, or both (ADR-010 §13): onboarding saves each
 * on leaving its own screen, so an app closed between the two loses neither.
 */
export const PreferencesUpdate = z
  .object({
    seeks: z
      .array(Gender)
      .min(1)
      .max(GENDERS.length)
      .refine(distinct, { message: "each gender at most once" })
      .optional(),
    ageWindow: AgeWindow.optional(),
  })
  .strict()
  .refine((update) => update.seeks !== undefined || update.ageWindow !== undefined, {
    message: "whom one seeks, the age window or both",
  })
  .meta({ id: "PreferencesUpdate" });
export type PreferencesUpdate = z.infer<typeof PreferencesUpdate>;

export const PreferencesResponse = z
  .object({
    seeks: z.array(Gender).max(GENDERS.length).nullable(),
    ageWindow: AgeWindow.nullable(),
  })
  .meta({ id: "PreferencesResponse" });
export type PreferencesResponse = z.infer<typeof PreferencesResponse>;

export const GenderUpdate = z.object({ gender: Gender }).strict().meta({ id: "GenderUpdate" });
export type GenderUpdate = z.infer<typeof GenderUpdate>;

/**
 * A home postal code as it is typed (ADR-061 §1): five digits, never an enum
 * of the list, which would put 3,018 values into the contract and into every
 * refusal. A refusal of this pattern quotes the pattern, never the input (§9).
 */
export const PostalCode = z
  .string()
  .regex(/^\d{5}$/)
  .meta({ description: "Five digits, checked against the list of postal areas." });

export const PLACE_NAME_MAX = 80;

/** A place by Statistics Finland's names (ADR-061 §3): English reads Finnish, and no sentence is built around a name (TD-17). */
export const PlaceName = z
  .object({
    fi: z.string().min(1).max(PLACE_NAME_MAX),
    sv: z.string().min(1).max(PLACE_NAME_MAX),
  })
  .meta({ id: "PlaceName" });
export type PlaceName = z.infer<typeof PlaceName>;

/**
 * A home as its owner reads it (ADR-061 §3): the nearest town, the area's name
 * where an area is kept (null where a municipality is), and whether the card
 * shows that area instead of the town. Names only, never digits or a key.
 */
export const HomeSummary = z
  .object({
    town: PlaceName,
    area: PlaceName.nullable(),
    showArea: z.boolean(),
  })
  .meta({ id: "HomeSummary" });
export type HomeSummary = z.infer<typeof HomeSummary>;

/**
 * A new home, what the card shows, or both (ADR-061 §1, §3): the choice goes
 * alone, since the digits may be gone by then. A new code starts from the town
 * again unless the same request says otherwise.
 */
export const HomeUpdate = z
  .object({
    postalCode: PostalCode.optional(),
    showArea: z.boolean().optional(),
  })
  .strict()
  .refine((update) => update.postalCode !== undefined || update.showArea !== undefined, {
    message: "a postal code, what the card shows or both",
  })
  .meta({ id: "HomeUpdate" });
export type HomeUpdate = z.infer<typeof HomeUpdate>;

/**
 * The kinds of consent: the two nothing may start without, and the explicit consent for the special categories of article 9
 * (whom one seeks, politics, religion; one wording, ADR-019 §4). Each names
 * a legal.<kind>.* wording with a consent_version.
 */
export const CONSENT_KINDS = ["terms", "privacy", "special_category"] as const;
export const ConsentKind = z.enum(CONSENT_KINDS).meta({ id: "ConsentKind" });
export type ConsentKind = z.infer<typeof ConsentKind>;

/** The kind a person withdraws; terms and privacy end with the account (ADR-010 §4). */
const WITHDRAWABLE_CONSENT_KINDS = ["special_category"] as const;
export const WithdrawableConsentKind = z
  .enum(WITHDRAWABLE_CONSENT_KINDS)
  .meta({ id: "WithdrawableConsentKind" });
export type WithdrawableConsentKind = z.infer<typeof WithdrawableConsentKind>;

/** The languages the texts exist in; the English wording is the binding one (ADR-010 §20). */
const CONSENT_LOCALES = ["fi", "sv", "en"] as const;

export const ConsentRequest = z
  .object({
    kind: ConsentKind,
    /**
     * The consent_version of the wording the app showed, for the sensitive
     * answers alone. The terms and the privacy notice are read on the website,
     * and the API names the version it has read there (ADR-010 §26); an app
     * from before 29/12/2026 still sends one, which is passed over.
     */
    version: z.string().min(1).max(40).optional(),
    locale: z.enum(CONSENT_LOCALES),
  })
  .strict()
  .refine(({ kind, version }) => kind !== "special_category" || version !== undefined, {
    path: ["version"],
    message: "the version of the wording that was shown",
  })
  .meta({ id: "ConsentRequest" });
export type ConsentRequest = z.infer<typeof ConsentRequest>;

export const ConsentRecord = z
  .object({
    kind: ConsentKind,
    version: z.string().max(40),
    locale: z.enum(CONSENT_LOCALES),
    givenAt: z.iso.datetime(),
    withdrawnAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "ConsentRecord" });
export type ConsentRecord = z.infer<typeof ConsentRecord>;

export const ConsentVersions = z
  .object({
    terms: z.string().max(40),
    privacy: z.string().max(40),
    special_category: z.string().max(40),
  })
  .meta({
    id: "ConsentVersions",
    description:
      "The version in force per kind: of the terms and the privacy notice as the website publishes them, of the sensitive answers' consent as this API was built with it (ADR-010 §26).",
  });
export type ConsentVersions = z.infer<typeof ConsentVersions>;

export const ConsentsResponse = z
  .object({
    /** The newest hundred, oldest first; the export carries every row. */
    consents: z.array(ConsentRecord).max(100),
    currentVersions: ConsentVersions,
  })
  .meta({ id: "ConsentsResponse" });
export type ConsentsResponse = z.infer<typeof ConsentsResponse>;

/**
 * What an account cannot be without, in the order the app asks it (#146, #681,
 * #863, ADR-010 §23), all of it before the bank: about oneself, the name, the
 * gender, the height, the home, the education and the languages; about whom
 * one seeks (with the special-category consent) and the intent; the photos
 * and the prompts; then the terms and the privacy notice. After the bank the
 * app saves what it held and asks what is still missing, the terms first. The
 * age window is written with the account (#958), so only one from before that
 * could lack it. The height, the education, the languages and the prompts are
 * steps since 28/12/2026 (the maintainer); the bio is none. Having kids,
 * wanting them and smoking are none either: the phone waits for them before
 * the bank, and a card without them is shown all the same.
 */
export const ONBOARDING_STEPS = [
  "name",
  "gender",
  "height",
  "home",
  "education",
  "languages",
  "seeks",
  "age_window",
  "intent",
  "photos",
  "prompts",
  "terms",
  "privacy",
] as const;
export const OnboardingStep = z.enum(ONBOARDING_STEPS).meta({ id: "OnboardingStep" });
export type OnboardingStep = z.infer<typeof OnboardingStep>;

/**
 * What the account's state waits for (ADR-010 §6): the four answers matching
 * cannot start without and the two consents. The profile steps are asked in
 * the same flow and keep `complete` false, but an account is active without them.
 */
export const ACTIVATION_STEPS: readonly OnboardingStep[] = [
  "gender",
  "seeks",
  "age_window",
  "home",
  "terms",
  "privacy",
];

export const OnboardingStatus = z
  .object({
    state: AccountState,
    /** Whole years from the bank-verified year and month (rule 3): the age window's default is built around it. */
    age: z.int().min(AGE_MIN).max(130),
    gender: Gender.nullable(),
    /** The person's home in names (ADR-061 §3); null before the step, and for a place the list no longer knows, which opens the step again (§2). */
    home: HomeSummary.nullable(),
    preferences: PreferencesResponse,
    consents: z.object({
      /** The version agreed to, when it is the one in force; any other reads as null (ADR-010 §26). */
      terms: z.string().max(40).nullable(),
      privacy: z.string().max(40).nullable(),
      /** The special-category consent given with the seek answer (ADR-019 §4), when its version is the current one. */
      specialCategory: z.string().max(40).nullable(),
    }),
    currentVersions: ConsentVersions,
    /**
     * From when the gender may be changed again (#147, ADR-060 §9): a change
     * is possible once in `change_cadence_days`; null when it is possible now.
     */
    nextChange: z.object({ gender: z.iso.datetime().nullable() }),
    /** In the order the app asks. */
    missing: z.array(OnboardingStep).max(ONBOARDING_STEPS.length),
    /** Nothing missing, the profile steps included; `state` says whether matching may start. */
    complete: z.boolean(),
  })
  .meta({ id: "OnboardingStatus" });
export type OnboardingStatus = z.infer<typeof OnboardingStatus>;
