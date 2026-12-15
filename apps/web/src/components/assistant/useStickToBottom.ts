import { useState, useSyncExternalStore } from "react";

import { observeResize } from "../../lib/observeResize";

/** Snapshot before prepending older history rows so visible scroll position stays pinned. */
export interface StickToBottomPrependAnchor {
  readonly scrollHeight: number;
  readonly scrollTop: number;
}

/** How close to the end counts as "at the bottom" again after the reader scrolls back down. */
const RESTICK_DISTANCE_PX = 24;

/**
 * Pins a scroll container to its bottom while the reader is there, and leaves it alone once
 * they scroll up. Resize observation re-pins after layout and before paint, so content that
 * grows late (streamed text, code highlighting, embeds, a taller composer) never shows a
 * frame at the old offset.
 */
function createStickToBottom() {
  let stuck = true;
  let scrollNode: HTMLElement | null = null;
  let lastScrollTop = 0;
  // More than a screen above the end; only changes notify, so scrolling does not re-render.
  let far = false;
  const farListeners = new Set<() => void>();

  const updateFar = () => {
    const next =
      scrollNode !== null &&
      scrollNode.scrollHeight - scrollNode.scrollTop - scrollNode.clientHeight >
        scrollNode.clientHeight;
    if (next === far) return;
    far = next;
    for (const listener of farListeners) listener();
  };

  const pin = () => {
    if (scrollNode && stuck) {
      scrollNode.scrollTop = scrollNode.scrollHeight;
      lastScrollTop = scrollNode.scrollTop;
    }
    updateFar();
  };

  const onScroll = () => {
    if (!scrollNode) return;
    const top = scrollNode.scrollTop;
    const distance = scrollNode.scrollHeight - top - scrollNode.clientHeight;
    if (distance <= RESTICK_DISTANCE_PX) stuck = true;
    // Shrinking content clamps scrollTop at the end, so only an upward move away from it releases.
    else if (top < lastScrollTop) stuck = false;
    lastScrollTop = top;
    updateFar();
  };
  // A wheel can land between a content resize and its scroll event; release on intent.
  const onWheel = (event: WheelEvent) => {
    if (event.deltaY < 0 && scrollNode && scrollNode.scrollTop > 0) stuck = false;
  };

  return {
    /** Ref callback for the scrolling element. */
    attachScroll: (node: HTMLElement | null) => {
      if (!node) return;
      // A freshly mounted list (another conversation, back from Tasks) opens at its end.
      stuck = true;
      scrollNode = node;
      lastScrollTop = node.scrollTop;
      node.addEventListener("scroll", onScroll, { passive: true });
      node.addEventListener("wheel", onWheel, { passive: true });
      const stopObserving = observeResize(node, pin);
      return () => {
        node.removeEventListener("scroll", onScroll);
        node.removeEventListener("wheel", onWheel);
        stopObserving();
        if (scrollNode === node) scrollNode = null;
        updateFar();
      };
    },
    /** Ref callback for the element whose height is the scrolled content. */
    attachContent: (node: HTMLElement | null) => {
      if (!node) return;
      return observeResize(node, pin);
    },
    /** Follows the end again, as after the reader sends a message. */
    stickToBottom: () => {
      stuck = true;
      pin();
    },
    subscribeFarFromBottom: (listener: () => void) => {
      farListeners.add(listener);
      return () => {
        farListeners.delete(listener);
      };
    },
    isFarFromBottom: () => far,
    /**
     * Runs a layout change that briefly collapses something below the list (a textarea
     * measured at `height: auto`) without letting the browser clamp the scroll offset.
     */
    preserveScrollDuring: (change: () => void) => {
      const top = scrollNode?.scrollTop;
      change();
      if (scrollNode && top !== undefined && scrollNode.scrollTop !== top) {
        scrollNode.scrollTop = top;
      }
    },
    capturePrependAnchor: (): StickToBottomPrependAnchor | null => {
      if (!scrollNode) return null;
      stuck = false;
      return {
        scrollHeight: scrollNode.scrollHeight,
        scrollTop: scrollNode.scrollTop,
      };
    },
    restorePrependAnchor: (anchor: StickToBottomPrependAnchor) => {
      if (!scrollNode) return;
      const delta = scrollNode.scrollHeight - anchor.scrollHeight;
      if (delta !== 0) {
        scrollNode.scrollTop = anchor.scrollTop + delta;
        lastScrollTop = scrollNode.scrollTop;
      }
      updateFar();
    },
  };
}

export function useStickToBottom() {
  const [controller] = useState(createStickToBottom);
  return controller;
}

/** Whether the reader is more than a screen above the end, for a scroll-to-end control. */
export function useFarFromBottom(controller: ReturnType<typeof createStickToBottom>): boolean {
  return useSyncExternalStore(
    controller.subscribeFarFromBottom,
    controller.isFarFromBottom,
    () => false,
  );
}
