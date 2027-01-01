import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { afterAt, endAfter } from "../after/mark";
import { useSession } from "../session";
import { fetchOnboarding } from "./client";
import { forgetLetIn, wasLetIn } from "./let-in";
import { onBrought } from "./save-held";

export type OnboardingGate =
  | { status: "signed-out" }
  | { status: "checking" }
  /** Nothing required is missing: the home screen may show what needs a finished account. */
  | { status: "complete" }
  /** Something required is missing, and the person came through onboarding without it (#922): home opens and says what. */
  | { status: "let-in" }
  /** Sent to onboarding; the home screen shows nothing meanwhile. */
  | { status: "incomplete" }
  /** The status could not be read: the gate stays closed and offers a retry (#65 review); `error` says why (LoadFailed). */
  | { status: "unknown"; error: unknown };

/**
 * The home screen's gate (#46): a signed-in account that has not finished
 * onboarding is sent to it, and until the status has been read and says
 * complete, the screen shows none of what needs a finished account. A
 * status that cannot be read keeps the gate closed rather than open. Somebody
 * whose answer did not save came through without it (#922): home opens for them
 * as long as the terms and the privacy notice are theirs. A new account whose
 * screens after the bank are not through goes back to them, complete or not
 * (#958); the phone forgets where it stood in them once it signs out. The
 * status is read again whenever the screen regains the focus: a consent
 * withdrawn in Settings reopens a step, and the way back to home is the
 * moment to ask it (09/10/2026, found on the simulator). What was known
 * stays on screen while the re-read is in flight. `landed` counts the answers
 * that were still waiting on the phone and have reached the account since, for
 * home to read again what it shows.
 */
export function useOnboardingGate(): OnboardingGate & {
  retry: () => void;
  landed: number;
} {
  const session = useSession();
  const router = useRouter();
  const signedIn = session.status === "signed-in";
  const [gate, setGate] = useState<OnboardingGate>({ status: "signed-out" });
  const [attempt, setAttempt] = useState(0);
  const [landed, setLanded] = useState(0);
  useEffect(() => onBrought(() => setLanded((n) => n + 1)), []);
  // Home is where a sign-out ends, an erased account's too.
  useEffect(() => {
    if (session.status === "signed-out") void endAfter();
  }, [session.status]);
  const read = useCallback(() => {
    if (!signedIn) {
      setGate({ status: "signed-out" });
      return;
    }
    let live = true;
    setGate((previous) =>
      previous.status === "complete" || previous.status === "let-in"
        ? previous
        : { status: "checking" },
    );
    const standing = async (): Promise<"complete" | "let-in" | "incomplete"> => {
      const { state, complete, missing } = await fetchOnboarding();
      const agreed = !missing.includes("terms") && !missing.includes("privacy");
      if (agreed && (await afterAt()) !== null) return "incomplete";
      if (state !== "registered" && complete) {
        void forgetLetIn();
        return "complete";
      }
      return agreed && (await wasLetIn()) ? "let-in" : "incomplete";
    };
    standing()
      .then((status) => {
        if (!live) return;
        setGate({ status });
        if (status === "incomplete") router.replace("/onboarding");
      })
      .catch((error: unknown) => {
        if (live) setGate({ status: "unknown", error });
      });
    return () => {
      live = false;
    };
  }, [signedIn, router, attempt, landed]);
  useFocusEffect(read);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...gate, retry, landed };
}
