/**
 * `https://<host>/i/{code}`, the link of a friend's invitation, which the
 * system hands to an installed app (app.json, ADR-074 §4). The app makes and
 * takes no codes for now (ADR-044 §14), and the links sent before then are
 * still out there: one opens the app at its start, and its code is not read
 * or kept. The host is not looked at, since the system hands over only those
 * app.json names, and an app that addresses this one directly can name any.
 */
const INVITATION = /^https:\/\/[^/?#]+\/i\//i;

/** An invitation's link as the start; any other link as it came. */
export function homeFromInvitation(link: string): string {
  return INVITATION.test(link) ? "/" : link;
}
