// The notifications slice's public surface in apps/api (#176, ADR-032). Other slices import from here only.

// Announcements in the panel (#573, ADR-068): an admin writes, another approves.
export { announcementAdminRoutes } from "./admin-routes.ts";
export { mailInactive } from "./inactivity.ts";
// The choices and the notices: the routes, a warning's and a shadow ban's
// notice for the safety slice, a counted invitation's for the rewards slice (#107), and the halves
// erasure and the export call (ADR-007 §4).
export {
  eraseNotificationsOf,
  exportNotifications,
  recordInvitationNotices,
  recordSanctionNotice,
} from "./notifications.ts";
// The push (#102, ADR-055): the senders app.ts hands its moments to, and the
// device token's halves of erasure and the export.
export { createPush, type Push } from "./push.ts";
export { notificationRoutes } from "./routes.ts";
export { erasePushTokensOf, exportPushTokens } from "./tokens.ts";
// One-click unsubscribe from the announcement email (#196, RFC 8058): the
// machine caller's route, and where its links point, for app.ts and boot.ts.
export { unsubscribeBase, unsubscribeRoutes } from "./unsubscribe.ts";
