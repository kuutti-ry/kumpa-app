import type { Gender } from "@kuutti/schema";
import { useCallback, useEffect, useState } from "react";
import { fetchOwnGender } from "../client";

type OwnGenderState =
  | { status: "loading" }
  /** `error` is why the read failed, for the screen to say so (LoadFailed). */
  | { status: "error"; error: unknown }
  | { status: "ready"; gender: Gender | null; nextChange: string | null };

/**
 * What the gender screen reads (#552): the gender, or null for somebody whose
 * answer did not save after the bank, who gives it there (#922).
 */
export function useOwnGender() {
  const [state, setState] = useState<OwnGenderState>({ status: "loading" });
  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      setState({ status: "ready", ...(await fetchOwnGender()) });
    } catch (error) {
      setState({ status: "error", error });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { ...state, reload: load };
}
