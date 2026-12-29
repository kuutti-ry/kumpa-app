import type { AgeWindow, Gender, PreferencesUpdate, ProfileFields } from "@kuutti/schema";
import { useCallback, useEffect, useRef, useState } from "react";
import { codeOf } from "@/lib/api";
import { fetchPreferences, fetchProfile, fetchStatus, savePreferences } from "../client";
import { defaultAgeWindow } from "./AgeWindowPicker";

type Seeking = {
  /** Null while there is no answer: it did not save after the bank (#922), or went with its consent. */
  seeks: Gender[] | null;
  ageWindow: AgeWindow | null;
  /** The person's own answers: what one is here for, and which deal-breakers are open. */
  fields: ProfileFields;
  /** What the answers still to be given need; null with all of them in. */
  open: {
    /** The consent for sensitive answers is in, in the wording in force: whom one seeks counts only with it (ADR-019 §4). */
    consented: boolean;
    /** The version of that wording. */
    inForce: string;
    /** Where the ages start with none stored. */
    ages: AgeWindow;
  } | null;
};

type SeekingState =
  | { status: "loading" }
  /** `error` is why the read failed, for the screen to say so (LoadFailed). */
  | { status: "error"; error: unknown }
  | { status: "ready"; seeking: Seeking };

async function readSeeking(): Promise<Seeking> {
  const [{ seeks, ageWindow }, { profile }] = await Promise.all([
    fetchPreferences(),
    fetchProfile(),
  ]);
  const answers = { seeks, ageWindow, fields: profile?.fields ?? {} };
  if (seeks && ageWindow && profile?.specialCategoryConsent) return { ...answers, open: null };
  const { age, consents, currentVersions } = await fetchStatus();
  return {
    ...answers,
    open: {
      consented: consents.specialCategory !== null,
      inForce: currentVersions.special_category,
      ages: defaultAgeWindow(age),
    },
  };
}

/**
 * What the list of What you seek and its two screens read (#542). An answer
 * that is missing is given on its own screen (#922): one that did not save
 * after the bank, and whom one seeks after its consent was taken back on
 * another phone or outdated by a new wording. A read again keeps what is shown
 * until the answer is there, and a failed one takes nothing away, as the
 * profile's does; after a failure it says it is loading, as the profile's does.
 */
export function useSeeking() {
  const [state, setState] = useState<SeekingState>({ status: "loading" });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const load = useCallback(async () => {
    setState((was) => (was.status === "error" ? { status: "loading" } : was));
    try {
      const seeking = await readSeeking();
      if (mounted.current) setState({ status: "ready", seeking });
    } catch (error) {
      setState((was) => (was.status === "ready" ? was : { status: "error", error }));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { ...state, reload: load };
}

/**
 * Saves a change as its screen goes (`useSaveOnLeave`): null once it is taken,
 * else what `held` makes of the refusal's code, for the screen to come back with.
 */
export const savedOrHeld = <Draft>(
  update: PreferencesUpdate,
  held: (code: string | undefined) => Draft,
): Promise<Draft | null> =>
  savePreferences(update).then(
    () => null,
    (error: unknown) => held(codeOf(error)),
  );
