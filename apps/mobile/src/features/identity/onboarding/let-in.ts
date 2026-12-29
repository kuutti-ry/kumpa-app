import { readPreference, writePreference } from "@/lib/preferences";
import { currentSession } from "@/lib/session";

/**
 * That somebody came through onboarding with an answer missing (#922): one
 * that did not save, or that they went on without. Home opens for them, says
 * what is missing and leads to the profile, and onboarding does not come back
 * at every start. The mark names the session it was given in, so it ends with
 * that session and is nobody else's; it says nothing of what is missing. The
 * terms and the privacy notice are never passed by it.
 */
let here: string | null = null;

export async function letIn(): Promise<void> {
  const id = currentSession()?.sessionId;
  if (id === undefined) return;
  // First in memory: it holds for this run though the phone keeps nothing.
  here = id;
  await writePreference("letIn", id);
}

export async function wasLetIn(): Promise<boolean> {
  const id = currentSession()?.sessionId;
  if (id === undefined) return false;
  return here === id || (await readPreference("letIn")) === id;
}

/** Nothing is missing any more: a question that opens again later is asked, as of anybody. */
export async function forgetLetIn(): Promise<void> {
  if (!(await wasLetIn())) return;
  here = null;
  await writePreference("letIn", null);
}
