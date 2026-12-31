// The media slice's public surface (rules/layout.md). The routes carry the
// photo pipeline (#48) and the moderation queue (#49); the deps are what
// index.ts wires at boot from the configuration and what tests hand in with a
// memory store.

export { photoAdminRoutes } from "./admin-routes.ts";
export { dayWindow, localYearMonth, secondsUntil } from "./budget.ts";
export { PHOTO_CHECK_ROUTE, photoCheckRoutes } from "./check-routes.ts";
export {
  deleteOrphanedObjects,
  EXPORT_MESSAGE_PHOTOS_MAX,
  type ExportedPhotoFile,
  erasePhotosOfAccount,
  eraseReleasedPhotos,
  exportPhotos,
  type PhotoErasure,
  sweepOrphanedObjects,
} from "./erasure.ts";
export {
  type Inspection,
  type Moderator,
  rejectUnreviewedPhotos,
  sweepPendingPhotos,
} from "./moderation.ts";
export {
  countMessagePhotosSince,
  issueConversationThumb,
  issueMessagePhotoUrls,
  type MediaDeps,
  mediaUnavailable,
  type PreparedMessagePhoto,
  prepareMessagePhoto,
  RETRY_AFTER_SECONDS,
  storeMessagePhoto,
  uploadPhoto,
} from "./photos.ts";
export {
  cardsServedSince,
  holdShownPhoto,
  listApprovedPhotos,
  listPhotos,
  othersPhotoFetchesSince,
  // The fetch log kept a year (#688).
  prunePhotoAccess,
  queueSummary,
  recordCardServed,
  wasShown,
} from "./repo.ts";
export { photoBodyLimit, photoRoutes, UPLOAD_ROUTE } from "./routes.ts";
export { type MediaStore, memoryMediaStore, objectKey, voiceObjectKey } from "./store.ts";
export { cloudFrontSigner, signedPhotoUrl } from "./urls.ts";
export {
  deleteErasedVoice,
  eraseVoiceOfAccount,
  exportVoice,
  signedVoiceUrl,
} from "./voice.ts";
export { voiceAdminRoutes } from "./voice-admin-routes.ts";
export {
  createVoiceChecks,
  queueAllSpeech,
  rejectUnreviewedVoices,
  type SpeechChecker,
  sweepPendingVoices,
  type VoiceChecks,
} from "./voice-check.ts";
export {
  findAccountVoiceForStaff,
  findCardVoice,
  holdShownVoice,
  pruneVoiceAccess,
  voiceQueueSummary,
} from "./voice-repo.ts";
export { voiceRoutes } from "./voice-routes.ts";
export { createMediaDeps } from "./wiring.ts";
