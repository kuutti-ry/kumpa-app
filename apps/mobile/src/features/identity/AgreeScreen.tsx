import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { StepFoot, StepFrame } from "@/components/step-frame";
import { useT } from "@/lib/locale";
import { useHapticTap } from "@/theme/haptics";
import { heldAgreements, holdAgreements } from "./agreements";
import { type HeldAnswers, holdAnswers } from "./held-answers";
import { bundledVersion, consentLocale } from "./onboarding/client";
import { SensitiveConsent } from "./SensitiveConsent";
import { AcceptLine, TermsOfUse } from "./TermsOfUse";

/**
 * Everything a person agrees to before the bank, on one screen (the
 * maintainer, 01/01/2027; ADR-010 §22, §23): the terms and the privacy notice,
 * which the button accepts, and for a newcomer the consent for sensitive
 * answers, which is a switch of its own, since a consent under article 9 is
 * never given by accepting something else (ADR-019 §4). The button waits for
 * it. It is held on this phone with the answers it is for, and turning the
 * switch off takes it out of there at once; until it is given, whom one seeks
 * stays on the phone, and the bank is not opened with it (`SignInScreen`).
 * Like the terms, it is given by whoever is at the phone now (#418, #877): the
 * switch starts off once the app was closed or left since it was given, or the
 * terms were accepted alone since.
 * Somebody with an account has answers to give none for, and meets the terms alone.
 */
export function AgreeScreen({
  back,
  newcomer,
  held,
  onHeld,
  onAgreed,
}: {
  back: { label: string; onPress: () => void };
  newcomer: boolean;
  held: HeldAnswers | null;
  onHeld: (held: HeldAnswers) => void;
  onAgreed: () => void;
}) {
  const { t, locale } = useT();
  const tap = useHapticTap();
  const [consented, setConsented] = useState(
    held?.specialCategory !== undefined && heldAgreements()?.sensitive === true,
  );
  /** The keychain is being written: no button writes meanwhile. */
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") setConsented(false);
    });
    return () => subscription.remove();
  }, []);
  // Taken back on the bank's screen over this one, it is off here too: agreed
  // to from here it would be given again, by nobody's press of its switch.
  const gone = held?.specialCategory === undefined;
  useEffect(() => {
    if (gone) setConsented(false);
  }, [gone]);

  const hold = async (specialCategory: HeldAnswers["specialCategory"]) => {
    setBusy(true);
    try {
      const kept = await holdAnswers({ specialCategory });
      // Null once the answers were started over from meanwhile: nothing is held to show.
      if (kept !== null) onHeld(kept);
    } finally {
      setBusy(false);
    }
  };
  const agree = async () => {
    tap();
    // First, so that leaving the app while the phone still writes the consent
    // ends it, as it does on the bank's screen (#418).
    holdAgreements({ locale: consentLocale(locale), sensitive: newcomer });
    // Waited for, since the bank's button looks for it (`start`).
    if (newcomer) {
      await hold({ version: bundledVersion("special_category"), locale: consentLocale(locale) });
    }
    onAgreed();
  };

  return (
    <StepFrame
      back={{ ...back, disabled: busy }}
      title={t("signIn.agree.title")}
      explain={newcomer ? t("signIn.agree.save") : undefined}
      note={<AcceptLine />}
      foot={
        <StepFoot
          onward={{
            label: t("signIn.agree.button"),
            disabled: busy || (newcomer && !consented),
            onPress: () => void agree(),
          }}
        />
      }
    >
      <TermsOfUse />
      {newcomer && (
        <SensitiveConsent
          checked={consented}
          disabled={busy}
          onChange={(on) => {
            setConsented(on);
            if (!on && held?.specialCategory !== undefined) void hold(undefined);
          }}
        />
      )}
    </StepFrame>
  );
}
