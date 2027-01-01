import type { Photo, PhotoCaption, PhotoList } from "@kuutti/schema";
import { useCallback, useEffect, useRef, useState } from "react";
import { codeOf, sessionCheck } from "@/lib/api";
import { isCurrentSession, sessionGeneration } from "@/lib/session";
import {
  appealPhoto,
  deletePhoto,
  hidePhoto,
  listPhotos,
  reorderPhotos,
  setPhotoCaption,
  uploadPhoto,
} from "./client";
import { useCropper } from "./crop";
import { placed } from "./drag";
import { dropPhotoCopy, pickPhotos, prepareChecked, withoutThoseThere } from "./pick";
import { sourcesOf } from "./sources";

const IDLE = { kind: "idle" } as const;

type PhotosBusy =
  | { kind: "idle" }
  /** The phone's picker, then the check and the resize on the phone: nothing to say until the upload (#581). */
  | { kind: "picking" }
  /** `index` of `count` only when several were picked (#681). */
  | { kind: "uploading"; percent: number; index?: number; count?: number }
  | { kind: "removing"; id: string }
  | { kind: "appealing"; id: string }
  | { kind: "captioning"; id: string }
  | { kind: "hiding"; id: string }
  | { kind: "reordering" };

/** What the screen tells the person after something did not go as asked; one at a time. */
export type PhotosNotice =
  /** `refused` of the photos picked, only when several were (#681). */
  | { kind: "refused_local"; refused?: number }
  /** Pictures that are among the photos already, which are not added again. */
  | { kind: "already"; already: number }
  | { kind: "permission" }
  // The caption did not save (#296): its own words, since the generic ones speak of an upload.
  | { kind: "caption_failed" }
  // It stays in sight, since two have to: said under the photo it is about.
  | { kind: "not_hideable"; id: string }
  | { kind: "error"; code: string | undefined };

export type PhotosState = {
  status: "loading" | "ready" | "error";
  list: PhotoList | null;
  busy: PhotosBusy;
  notice: PhotosNotice | null;
};

/**
 * The person's photos and everything they can do to them (#48). Adding photos
 * is a chain on the phone before anything is sent: pick as many as there is
 * room for (#681), the cropper over a photo picked alone (#959), then for each
 * in the order picked the on-device check, the pre-resize and the upload; a
 * refusal by the check skips that one with no request made, and is said once at
 * the end, and so is a picture that is among the photos already. The photos are one person's: once the session they were added in is
 * over, the rest are not sent (#882). Order changes are optimistic and reloaded
 * from the API when refused.
 */
export function usePhotos() {
  const [state, setState] = useState<PhotosState>({
    status: "loading",
    list: null,
    busy: { kind: "idle" },
    notice: null,
  });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const update = useCallback((patch: Partial<PhotosState>) => {
    if (mounted.current) setState((previous) => ({ ...previous, ...patch }));
  }, []);

  const reload = useCallback(async () => {
    try {
      const list = await listPhotos();
      update({ status: "ready", list });
    } catch (error) {
      update({ status: "error", notice: { kind: "error", code: codeOf(error) } });
    }
  }, [update]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /**
   * Changes made to the list so far: an upload, a removal, an appeal or a
   * caption once the API took it, a reorder as it starts (its list changes
   * at once). A read after a change applies its answer only when no later
   * change has been made since, so a slow answer never puts back an order or
   * a photo the person has just moved or removed. A change that ends without
   * touching the list (a cancelled picker, a refused removal) leaves the read
   * in flight to apply, or its tips would outlive their photo (#287).
   */
  const changes = useRef(0);

  /**
   * The list again after a change, for the tips that ride on it (#287): what
   * the check decided, a photo gone or one in review changes them. A read
   * that fails keeps the list as it is; the change itself went through.
   */
  const refresh = useCallback(() => {
    const seen = changes.current;
    return listPhotos().then(
      (list) => {
        if (changes.current === seen) update({ list });
      },
      () => undefined,
    );
  }, [update]);

  /**
   * A change the API took: counted, so a read under way gives way to it
   * (`changes`), and put on the list shown; idle after it unless more of the
   * same change is still to go (the next of several photos, #681).
   */
  const settle = useCallback(
    (apply: (list: PhotosState["list"]) => PhotosState["list"], busy: PhotosBusy = IDLE) => {
      changes.current += 1;
      setState((previous) => ({ ...previous, busy, list: apply(previous.list) }));
    },
    [],
  );
  /** A change the API refused, said with its code. */
  const fail = useCallback(
    (error: unknown) =>
      update({ busy: { kind: "idle" }, notice: { kind: "error", code: codeOf(error) } }),
    [update],
  );

  const list = state.list;
  const { can: canCrop, crop } = useCropper();
  const add = async () => {
    const owner = sessionGeneration();
    const requireOwner = sessionCheck();
    update({ busy: { kind: "picking" }, notice: null });
    // As many as the account may still hold; one while the list is not known.
    const room = list ? list.maxPhotos - list.photos.length : 1;
    let sent = 0;
    let copies: string[] = [];
    try {
      const picked = await pickPhotos(room);
      if (picked.kind === "cancelled") return update({ busy: IDLE });
      if (picked.kind === "denied") {
        return update({ busy: IDLE, notice: { kind: "permission" } });
      }
      copies = picked.assets.map(({ uri }) => uri);
      // One taken out by the check can be added again, so it is not there already.
      const shown = (list?.photos ?? []).filter(({ state }) => state !== "rejected");
      // With no list read there is nothing to compare with, and asking would forget them all.
      const known = list ? await sourcesOf(shown.map(({ id }) => id)) : [];
      const { fresh, already } = withoutThoseThere(picked.assets, known);
      let again = already;
      let assets = fresh;
      const [alone] = assets;
      if (canCrop && alone && picked.assets.length === 1) {
        const result = await crop(alone);
        if (result.kind === "cancelled") return update({ busy: IDLE });
        // A picture the cropper could not open goes as it was picked.
        if (result.kind === "cropped") {
          assets = [{ ...result.asset, source: alone.source }];
          copies.push(result.asset.uri);
        }
      }
      const count = assets.length;
      let refused = 0;
      for (const [at, asset] of assets.entries()) {
        const uploading = (percent: number): PhotosBusy =>
          count > 1
            ? { kind: "uploading", percent, index: at + 1, count }
            : { kind: "uploading", percent };
        const prepared = await prepareChecked(asset);
        if (prepared.kind === "refused_local") {
          refused += 1;
          continue;
        }
        let photo: Photo;
        try {
          requireOwner();
          update({ busy: uploading(0) });
          photo = await uploadPhoto(prepared.photo, (fraction) =>
            update({ busy: uploading(Math.round(fraction * 100)) }),
          );
        } finally {
          dropPhotoCopy(prepared.photo.uri);
        }
        sent += 1;
        // The API answers a picture it has of this person with the photo that is there.
        if (shown.some(({ id }) => id === photo.id)) again += 1;
        settle(
          (now) =>
            now && !now.photos.some(({ id }) => id === photo.id)
              ? { ...now, photos: [...now.photos, photo] }
              : now,
          at < count - 1 ? uploading(100) : IDLE,
        );
      }
      if (refused > 0) {
        update({
          busy: IDLE,
          notice: count > 1 ? { kind: "refused_local", refused } : { kind: "refused_local" },
        });
      } else {
        update({ busy: IDLE, notice: again > 0 ? { kind: "already", already: again } : null });
      }
    } catch (error) {
      // What went before the failure stays, and the tips are read for it.
      fail(error);
    } finally {
      // Those a failure or an ended session left unprepared.
      for (const uri of copies) dropPhotoCopy(uri);
    }
    if (sent > 0 && isCurrentSession(owner)) await refresh();
  };

  const remove = useCallback(
    async (id: string) => {
      update({ busy: { kind: "removing", id }, notice: null });
      try {
        await deletePhoto(id);
        settle((list) =>
          list
            ? renumber(
                list,
                list.photos.filter((p) => p.id !== id),
              )
            : null,
        );
      } catch (error) {
        return fail(error);
      }
      await refresh();
    },
    [update, refresh, settle, fail],
  );

  // The check's rejection to a person (#253): the photo comes back queued, in its place.
  const appeal = useCallback(
    async (id: string) => {
      update({ busy: { kind: "appealing", id }, notice: null });
      try {
        const photo = await appealPhoto(id);
        settle((list) => withPhoto(list, photo));
      } catch (error) {
        return fail(error);
      }
      await refresh();
    },
    [update, refresh, settle, fail],
  );

  /** The owner's line under a photo (#296), or none: the photo comes back with it, in its place. */
  const caption = useCallback(
    async (id: string, line: PhotoCaption | null) => {
      update({ busy: { kind: "captioning", id }, notice: null });
      try {
        const photo = await setPhotoCaption(id, line);
        settle((list) => withPhoto(list, photo));
      } catch {
        update({ busy: { kind: "idle" }, notice: { kind: "caption_failed" } });
      }
    },
    [update, settle],
  );

  /** Out of others' sight or back in it: the API's answer is the whole list, its tips with it. */
  const hide = useCallback(
    async (id: string, hidden: boolean) => {
      update({ busy: { kind: "hiding", id }, notice: null });
      try {
        const answer = await hidePhoto(id, hidden);
        settle(() => answer);
      } catch (error) {
        if (codeOf(error) !== "photo_not_hideable") return fail(error);
        update({ busy: IDLE, notice: { kind: "not_hideable", id } });
      }
    },
    [update, settle, fail],
  );

  const reorder = useCallback(
    async (photos: Photo[]) => {
      const before = state.list;
      if (!before) return;
      changes.current += 1;
      update({ busy: { kind: "reordering" }, notice: null, list: renumber(before, photos) });
      try {
        const list = await reorderPhotos(photos.map((p) => p.id));
        update({ busy: { kind: "idle" }, list });
      } catch (error) {
        fail(error);
        await reload();
      }
    },
    [state.list, update, reload, fail],
  );

  /**
   * The photo at `from` placed at `to` (#179: a drop, or one of the tile's
   * accessibility actions through move); nothing for a position
   * past either end, a photo that is not there, or the place it is in.
   */
  const moveTo = useCallback(
    (from: number, to: number) => {
      const photos = state.list?.photos ?? [];
      if (from === to || !photos[from] || to < 0 || to >= photos.length) return Promise.resolve();
      return reorder(placed(photos, from, to));
    },
    [state.list, reorder],
  );

  /** One step towards the front (-1) or the back (+1). */
  const move = useCallback(
    (id: string, delta: -1 | 1) => {
      const from = (state.list?.photos ?? []).findIndex((p) => p.id === id);
      return moveTo(from, from + delta);
    },
    [state.list, moveTo],
  );

  const dismissNotice = useCallback(() => update({ notice: null }), [update]);

  /** A photo URL the API refused (#52): the grid tells the person instead of showing a silent gap. */
  const reportRefusal = useCallback(
    (code: string | undefined) => update({ notice: { kind: "error", code } }),
    [update],
  );

  return {
    ...state,
    reload,
    add,
    remove,
    appeal,
    caption,
    hide,
    moveTo,
    move,
    dismissNotice,
    reportRefusal,
  };
}

/** The list with one photo as the API now answers it, in its place. */
function withPhoto(list: PhotoList | null, photo: Photo): PhotoList | null {
  return list ? { ...list, photos: list.photos.map((p) => (p.id === photo.id ? photo : p)) } : null;
}

function renumber(list: PhotoList, photos: Photo[]): PhotoList {
  return { ...list, photos: photos.map((photo, position) => ({ ...photo, position })) };
}
