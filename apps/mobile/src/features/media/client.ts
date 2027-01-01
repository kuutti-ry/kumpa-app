import {
  FishSpecies,
  Photo,
  type PhotoCaption,
  PhotoList,
  PhotoRejectionReason,
  PhotoUrlResponse,
  type PhotoVariant,
  photoWithKnownDescription,
  TipKind,
} from "@kuutti/schema";
import { Platform } from "react-native";
import { readAnswer } from "@/lib/answer";
import { ApiError, api, apiBaseUrl, failed, sessionCheck } from "@/lib/api";
import {
  accessTokenIsStale,
  currentSession,
  isCurrentSession,
  refreshSession,
  sessionGeneration,
} from "@/lib/session";
import type { PickedPhoto } from "./pick";
import { rememberSource } from "./sources";

// The photo routes as the app calls them (#48). Reads and small writes go
// through the typed client; the upload is an XMLHttpRequest, the one transport
// on React Native that reports upload progress and streams a file from disk
// without loading it into JavaScript; the chat sends its photos through the
// same one (#350).

/**
 * A rejection reason this build has no words for is no reason (#376): the
 * tile says "Not accepted" alone, as it would for a rejection without one.
 */
function withKnownReason(photo: unknown): unknown {
  if (photo === null || typeof photo !== "object" || Array.isArray(photo)) return photo;
  const { rejectionReason } = photo as { rejectionReason?: unknown };
  if (rejectionReason == null || PhotoRejectionReason.safeParse(rejectionReason).success) {
    return photo;
  }
  return { ...photo, rejectionReason: null };
}

/** One of the owner's photos as this build can say it: its description (#296) and its reason. */
const asKnown = (photo: unknown): unknown => withKnownReason(photoWithKnownDescription(photo));

/**
 * The list as the API sent it, less what this build has no words for: a tip
 * kind it does not know is left out, a fish it cannot name is no fish (the
 * plain fish tip), a description's scene or object it cannot say is left out
 * of the description (#296), and a reason it cannot say is none (#376). A
 * newer API's tip, label or reason never locks an older app out of its own
 * photos.
 */
export function readPhotoList(data: unknown): PhotoList {
  const sent = data as { photos?: unknown; tips?: unknown; fishSpecies?: unknown } | null;
  if (!sent || !Array.isArray(sent.tips)) return readAnswer(PhotoList, data);
  return readAnswer(PhotoList, {
    ...sent,
    photos: Array.isArray(sent.photos) ? sent.photos.map(asKnown) : sent.photos,
    tips: sent.tips.filter((kind) => TipKind.safeParse(kind).success),
    fishSpecies: FishSpecies.safeParse(sent.fishSpecies).success ? sent.fishSpecies : null,
  });
}

/** One photo as the API sent it, as this build can say it. */
const readPhoto = (data: unknown): Photo => readAnswer(Photo, asKnown(data));

export async function listPhotos(): Promise<PhotoList> {
  const { data, error, response } = await api.GET("/photos");
  if (!data) throw failed(response, error, "photos");
  return readPhotoList(data);
}

export async function deletePhoto(id: string): Promise<void> {
  const { error, response } = await api.DELETE("/photos/{id}", { params: { path: { id } } });
  if (!response.ok) throw failed(response, error, "photo removal");
}

/** Ask a person to look at the check's rejection (#253); the photo comes back queued. */
export async function appealPhoto(id: string): Promise<Photo> {
  const { data, error, response } = await api.POST("/photos/{id}/appeal", {
    params: { path: { id } },
  });
  if (!data) throw failed(response, error, "photo appeal");
  return readPhoto(data);
}

/** The owner's line under a photo (#296): a key from the list, or null to clear it. */
export async function setPhotoCaption(id: string, caption: PhotoCaption | null): Promise<Photo> {
  const { data, error, response } = await api.PUT("/photos/{id}/caption", {
    params: { path: { id } },
    body: { caption },
  });
  if (!data) throw failed(response, error, "photo caption");
  return readPhoto(data);
}

/** An approved photo out of others' sight, or back in it; the answer is the list as it stands. */
export async function hidePhoto(id: string, hidden: boolean): Promise<PhotoList> {
  const { data, error, response } = await api.PUT("/photos/{id}/hidden", {
    params: { path: { id } },
    body: { hidden },
  });
  if (!data) throw failed(response, error, "photo hiding");
  return readPhotoList(data);
}

export async function reorderPhotos(order: string[]): Promise<PhotoList> {
  const { data, error, response } = await api.PUT("/photos/order", { body: { order } });
  if (!data) throw failed(response, error, "photo order");
  return readPhotoList(data);
}

/** A URL good for fifteen minutes; the caller caches by photoId/variant, never by the URL. */
export async function fetchPhotoUrl(id: string, variant: PhotoVariant): Promise<PhotoUrlResponse> {
  const { data, error, response } = await api.GET("/photos/{id}/{variant}", {
    params: { path: { id, variant } },
  });
  if (!data) throw failed(response, error, "photo url");
  return readAnswer(PhotoUrlResponse, data);
}

/** Where an upload goes, and the file it carries: its field, its name there and its type. */
type Upload = {
  method: "POST" | "PUT";
  path: string;
  file: { field: string; name: string; uri: string; type: string };
  /** What it is called in an error of ours: "photo upload". */
  what: string;
};

/**
 * The multipart body: the string fields first, then the file; on the phone
 * the file is a reference the runtime streams, on the web preview the blob
 * itself.
 */
async function formFor(
  { field, name, uri, type }: Upload["file"],
  fields: Readonly<Record<string, string>>,
): Promise<FormData> {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (Platform.OS === "web") {
    const blob = await (await fetch(uri)).blob();
    form.append(field, blob, name);
  } else {
    // React Native's FormData takes { uri, name, type } for a file; the DOM
    // typing does not know that shape.
    form.append(field, { uri, name, type } as unknown as Blob);
  }
  return form;
}

type Sent = { status: number; body: string };

const UPLOAD_TIMEOUT_MS = 120_000;

function send(
  { method, path, what }: Upload,
  header: readonly [name: string, value: string],
  form: FormData,
  onProgress?: (fraction: number) => void,
  timeout = UPLOAD_TIMEOUT_MS,
): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, `${apiBaseUrl()}${path}`);
    xhr.timeout = timeout;
    xhr.setRequestHeader(...header);
    xhr.setRequestHeader("accept", "application/json");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.responseText });
    xhr.onerror = () => reject(new ApiError(`${what} failed`));
    xhr.ontimeout = () => reject(new ApiError(`${what} timed out`));
    xhr.send(form);
  });
}

/** What an upload answered: its status, and its body as JSON, or null when it was empty or not JSON. */
export type UploadAnswer = { status: number; body: unknown };

function answerOf({ status, body }: Sent): UploadAnswer {
  try {
    return { status, body: body ? JSON.parse(body) : null };
  } catch {
    return { status, body: null };
  }
}

const bearer = (token: string) => ["authorization", `Bearer ${token}`] as const;

/**
 * Sends a file to one of the API's upload routes with this device's session
 * (#35), with the route's string fields beside it: a picture, or a voice
 * answer (ADR-086). The access token is refreshed ahead of its expiry, and one
 * 401 is answered by one refresh and one retry, as the typed client does for
 * every other request. The caller reads the answer.
 */
export async function upload(
  to: Upload,
  fields: Readonly<Record<string, string>> = {},
  onProgress?: (fraction: number) => void,
): Promise<UploadAnswer> {
  const requireOwner = sessionCheck();
  let session = currentSession();
  if (session && accessTokenIsStale(session)) session = await refreshSession();
  if (!session) throw new ApiError("no session", 401, "unauthenticated");
  requireOwner();
  const form = await formFor(to.file, fields);
  requireOwner();
  let sent = await send(to, bearer(session.accessToken), form, onProgress);
  if (sent.status === 401) {
    requireOwner();
    const next = await refreshSession();
    if (!next) throw new ApiError("signed out", 401, "session_revoked");
    requireOwner();
    const retryForm = await formFor(to.file, fields);
    requireOwner();
    sent = await send(to, bearer(next.accessToken), retryForm, onProgress);
  }
  return answerOf(sent);
}

const pictureFile = (photo: PickedPhoto): Upload["file"] => ({
  field: "photo",
  name: "photo.jpg",
  uri: photo.uri,
  type: photo.mimeType,
});

/**
 * Sends a picture where nobody is signed in yet (ADR-090): no session, the one
 * header the route counts by, and the caller's own patience.
 */
export async function sendPictureUnsigned(
  path: string,
  photo: PickedPhoto,
  header: readonly [name: string, value: string],
  timeout: number,
): Promise<UploadAnswer> {
  const file = pictureFile(photo);
  const to: Upload = { method: "POST", path, file, what: "photo check" };
  return answerOf(await send(to, header, await formFor(file, {}), undefined, timeout));
}

/**
 * Posts a prepared picture to one of the picture routes: the profile's photos,
 * or a photo sent in a conversation (#350). `uploadRefusal` makes an error of
 * an answer the caller does not take.
 */
export function uploadPicture(
  path: string,
  photo: PickedPhoto,
  fields: Readonly<Record<string, string>> = {},
  onProgress?: (fraction: number) => void,
): Promise<UploadAnswer> {
  const to: Upload = { method: "POST", path, file: pictureFile(photo), what: "photo upload" };
  return upload(to, fields, onProgress);
}

/** An upload's answer the caller does not take, as an error with the API's code when it sent the envelope. */
export function uploadRefusal(answer: UploadAnswer): ApiError {
  return failed(answer, answer.body, "photo upload");
}

/** Uploads a prepared picture as one of the person's photos (#48). */
export async function uploadPhoto(
  photo: PickedPhoto,
  onProgress?: (fraction: number) => void,
): Promise<Photo> {
  const owner = sessionGeneration();
  const answer = await uploadPicture("/photos", photo, {}, onProgress);
  if (answer.status !== 201) throw uploadRefusal(answer);
  const stored = readPhoto(answer.body);
  // Not once its person has signed out: what the phone knew of their photos is gone by then.
  if (photo.source && isCurrentSession(owner)) void rememberSource(stored.id, photo.source);
  return stored;
}
