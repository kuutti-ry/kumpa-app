import { createContext, type RefObject, useCallback, useContext, useEffect, useRef } from "react";
import {
  Keyboard,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  type ScrollView,
  type View,
} from "react-native";
import { useReducedMotion } from "@/theme/useReducedMotion";

/**
 * How a page brings a part of itself into sight (#511): Settings, a step of
 * the onboarding and a section of the profile give their own (`useReveal`), so
 * that what opens after a press, below the fold or above it, comes where the
 * person can read it; elsewhere there is none, and nothing scrolls.
 */
const RevealContext = createContext<((part: View) => void) | null>(null);

export const RevealProvider = RevealContext.Provider;

/** The page's way to bring a part into sight, or null where it has none. */
export const useRevealPart = () => useContext(RevealContext);

/**
 * A ref for a part that the page brings into sight whenever `shown` names a
 * new thing in it (a code just made), a frame after it is drawn; null while
 * it shows nothing.
 */
export function useRevealOn(shown: string | null) {
  const reveal = useContext(RevealContext);
  const part = useRef<View>(null);
  useEffect(() => {
    if (shown === null || reveal === null) return;
    const frame = requestAnimationFrame(() => {
      if (part.current) reveal(part.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [shown, reveal]);
  return part;
}

/**
 * A ref for a part that an answer over it brings, as the schools come with the
 * level of education: under the fold nobody looks for it (the maintainer,
 * 01/01/2027), so the page brings it into sight as it comes, and leaves alone
 * one that was there as the page opened.
 */
export function useRevealBrought(there: boolean) {
  const absent = useRef(!there);
  if (!there) absent.current = true;
  return useRevealOn(there && absent.current ? "brought" : null);
}

/** What a page that brings its parts into sight gives its scroll view. */
export type ScrollProps = {
  ref: RefObject<ScrollView | null>;
  onLayout: (event: { nativeEvent: { layout: { height: number } } }) => void;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onContentSizeChange: () => void;
  onTouchStart: () => void;
  scrollEventThrottle: number;
};

/** The longest a reveal keeps its part in sight as the page settles, if the person does not move the list first. */
const SETTLING_MS = 10_000;

/** How long after the reveal's own scroll a scroll is still taken for its. */
const OWN_SCROLL_MS = 1000;

/**
 * Brings a part of the page into sight (#511), as a row of Settings or a
 * group of hobbies opens low on the list, or above the page's top, where one
 * open over it has just closed: the page scrolls by the least
 * that shows the whole part, never so far that the part's top goes above
 * the page's top, so a part taller than the page shows from its top.
 * Nothing scrolls when the part is in sight already, and the scroll is
 * instant under reduce motion. Its `scrollProps` go to the page's scroll view,
 * which may bring a ref of its own.
 */
export function useReveal(own?: RefObject<ScrollView | null>): {
  scrollProps: ScrollProps;
  reveal: (part: View) => void;
} {
  const reduced = useReducedMotion();
  const made = useRef<ScrollView | null>(null);
  const ref = own ?? made;
  const page = useRef({ height: 0, offset: 0 });
  // The part last revealed, checked again as the page settles: opened by a
  // link, a row is revealed before the safe area's insets have shortened the
  // page, which would count the bottom of it as in sight; a row that comes
  // back open is revealed before the rows above it have read their values,
  // which then push it down; and a panel grows as its own values arrive,
  // seconds later on a slow network. The person's first move ends it, so that
  // nothing they then do moves the list under them: a touch on the list, the
  // keyboard coming up for a field (chosen by touch or by a screen reader's
  // double tap), or a scroll that is not the reveal's own (a screen reader's
  // swipe through a tall panel).
  const pending = useRef<{ part: View; at: number } | null>(null);
  const scrolled = useRef(0);
  const end = useCallback(() => {
    pending.current = null;
  }, []);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", end);
    return () => shown.remove();
  }, [end]);
  const check = useCallback(
    (part: View) => {
      // Android's page is shortened for the keyboard until it has gone
      // (KeyboardScrollView): a row tapped while typing is measured again as the
      // page grows back, not against the shortened one.
      if (Platform.OS === "android" && Keyboard.isVisible()) return;
      // The content's own view, which RN 0.86 has but its ScrollView.d.ts does not name yet.
      const content = (
        ref.current as unknown as { getInnerViewRef?: () => View | null } | null
      )?.getInnerViewRef?.();
      if (!content) return;
      part.measureLayout(content, (_x, top, _width, height) => {
        const { height: shown, offset } = page.current;
        const bottom = top + height;
        if (top >= offset && bottom <= offset + shown) return;
        // Above the page's top, as when the open row above the one tapped
        // closed and the list moved up under the finger: down to its top.
        const y = top < offset ? top : Math.min(bottom - shown, top);
        const scroll = () => {
          scrolled.current = Date.now();
          ref.current?.scrollTo({ y, animated: !reduced });
        };
        scroll();
        // Android runs a view command ahead of the mount still waiting
        // (MountItemDispatcher, RN 0.86), and a scroll stops at the end of the
        // content the screen has: sent before the taller page was drawn, it
        // left the last row's panel under the fold (#832; CI, 24/12/2026,
        // where the scroll is instant). By the next frame the mount has gone
        // first (ReactChoreographer: DISPATCH_UI, then the timers), as in the
        // chat's thread (#604); not once the person has moved, or another
        // part is being shown.
        requestAnimationFrame(() => {
          if (pending.current?.part === part) scroll();
        });
      });
    },
    [reduced, ref],
  );
  const reveal = useCallback(
    (part: View) => {
      pending.current = { part, at: Date.now() };
      check(part);
    },
    [check],
  );
  const onContentSizeChange = useCallback(() => {
    const recent = pending.current;
    if (recent && Date.now() - recent.at < SETTLING_MS) check(recent.part);
  }, [check]);
  const onLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      page.current.height = event.nativeEvent.layout.height;
      onContentSizeChange();
    },
    [onContentSizeChange],
  );
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offset = event.nativeEvent.contentOffset.y;
      const moved = Math.abs(offset - page.current.offset) >= 1;
      page.current.offset = offset;
      if (moved && Date.now() - scrolled.current > OWN_SCROLL_MS) end();
    },
    [end],
  );
  return {
    scrollProps: {
      ref,
      onLayout,
      onScroll,
      onContentSizeChange,
      onTouchStart: end,
      // Every frame's offset: Android drops the scroll's last event under a
      // longer throttle, and the offset is what the next reveal measures from.
      scrollEventThrottle: 16,
    },
    reveal,
  };
}
