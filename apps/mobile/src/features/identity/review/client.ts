import { api, failed } from "@/lib/api";

/**
 * Asks the API this build was made for whether what was typed is the
 * reviewers' password (#560, ADR-081): resolves on a yes, fails with the
 * API's code on a no. Only ever called on a phone not yet turned to the test
 * environment, so the client's address is the build's own; nothing of the
 * password is kept, here or on the phone.
 */
export async function checkReviewPassword(password: string): Promise<void> {
  const { error, response } = await api.POST("/review/unlock", { body: { password } });
  if (!response.ok) throw failed(response, error, "the reviewers' lock");
}
