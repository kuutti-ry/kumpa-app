import { CONSENT_VERSIONS, realLocale } from "@kuutti/i18n";
import {
  type ConsentRequest,
  ConsentsResponse,
  OnboardingStatus,
  type WithdrawableConsentKind,
} from "@kuutti/schema";
import { inTurn } from "@/features/profile";
import { readAnswer } from "@/lib/answer";
import { api, failed } from "@/lib/api";

// The onboarding routes as the app calls them (#46), through the typed
// client; the zod contracts guard the runtime (ADR-003).

/**
 * The version of a wording as built into this app: what the person actually
 * read, and therefore what a consent names (ADR-010 §4). When the API has a
 * newer wording, the app asks for an update instead of recording a consent
 * for a text it never showed. The terms and the privacy notice are the
 * website's texts and have none here (§26).
 */
export function bundledVersion(kind: WithdrawableConsentKind): string {
  return CONSENT_VERSIONS[kind] ?? "";
}

export async function fetchOnboarding(): Promise<OnboardingStatus> {
  const { data, error, response } = await api.GET("/onboarding");
  if (!data) throw failed(response, error, "onboarding");
  return readAnswer(OnboardingStatus, data);
}

/**
 * The language a consent was read in, as the app's own: Stadi reads the
 * Finnish, the pseudo-locale the English. The terms and the privacy notice open
 * in it on the website, which has all three. The sensitive answers' consent is
 * written in English and Finnish, so the API records a Swedish phone's as English.
 */
export const consentLocale = realLocale;

export async function fetchConsents(): Promise<ConsentsResponse> {
  const { data, error, response } = await api.GET("/consents");
  if (!data) throw failed(response, error, "consents");
  return readAnswer(ConsentsResponse, data);
}

/**
 * The special-category consent, which takes the seek answer with it (ADR-019
 * §4). In the line of saves: a consent from before the bank that is on its way
 * (`save-held.ts`) lands before this, never after it (#922).
 */
export function withdrawConsent(kind: WithdrawableConsentKind): Promise<ConsentsResponse> {
  return inTurn(async () => {
    const { data, error, response } = await api.DELETE("/consents/{kind}", {
      params: { path: { kind } },
    });
    if (!data) throw failed(response, error, "consent withdrawal");
    return readAnswer(ConsentsResponse, data);
  });
}

async function postConsent(body: ConsentRequest): Promise<ConsentsResponse> {
  const { data, error, response } = await api.POST("/consents", { body });
  if (!data) throw failed(response, error, "consent");
  return readAnswer(ConsentsResponse, data);
}

/** A consent worded in this app, for the version the person read. */
export function giveConsent(
  kind: WithdrawableConsentKind,
  version: string,
  locale: "fi" | "sv" | "en",
): Promise<ConsentsResponse> {
  return postConsent({ kind, version, locale });
}

/**
 * The terms or the privacy notice as the website has them now (#911, ADR-010
 * §26): the app links to the newest text and names no version, and the API
 * records the one in force.
 */
export function agreeTo(
  kind: "terms" | "privacy",
  locale: "fi" | "sv" | "en",
): Promise<ConsentsResponse> {
  return postConsent({ kind, locale });
}
