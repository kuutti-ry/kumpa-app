import { readPreference, writePreference } from "@/lib/preferences";
import { currentSession } from "@/lib/session";
import { AFTER_STEPS, type AfterAt } from "./steps";

/**
 * That a new account is still to be asked the screens after the bank, and
 * which one it stands on (#958), so that an app closed meanwhile goes on
 * there. Given by the sign-in that made the account and by no other, and it
 * names the session it was given in: it ends with that session and is nobody
 * else's. It says nothing of any answer.
 *
 * First in memory, its end too: what this run knows holds though the phone
 * keeps nothing, or would not let go of it, which would otherwise send
 * somebody from home back here for good.
 */
let here: { session: string; at: AfterAt | null } | null = null;

const atOf = (stored: string | null, session: string): AfterAt | null => {
  const [whose, at] = (stored ?? "").split(" ");
  if (whose !== session) return null;
  if (at === "start") return at;
  // A screen this app does not know is another version's: they begin again.
  return AFTER_STEPS.find((step) => step === at) ?? AFTER_STEPS[0];
};

/** Where this session stands, or null: it is no new account's, or it is through. */
export async function afterAt(): Promise<AfterAt | null> {
  const session = currentSession()?.sessionId;
  if (session === undefined) return null;
  if (here?.session === session) return here.at;
  const at = atOf(await readPreference("afterBank"), session);
  // Said in this run while the phone was being read: that stands.
  const said = here as typeof here;
  if (said?.session === session) return said.at;
  here = { session, at };
  return at;
}

export async function markAfter(at: AfterAt): Promise<void> {
  const session = currentSession()?.sessionId;
  if (session === undefined) return;
  here = { session, at };
  await writePreference("afterBank", `${session} ${at}`);
}

/** The screens are through, or the session is over. */
export async function endAfter(): Promise<void> {
  const session = currentSession()?.sessionId;
  here = session === undefined ? null : { session, at: null };
  await writePreference("afterBank", null);
}
