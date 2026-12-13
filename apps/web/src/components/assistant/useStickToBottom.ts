import { useState } from "react";

import { observeResize } from "../../lib/observeResize";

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

  const pin = () => {
    if (!scrollNode || !stuck) return;
    scrollNode.scrollTop = scrollNode.scrollHeight;
    lastScrollTop = scrollNode.scrollTop;
  };

  const onScroll = () => {
    if (!scrollNode) return;
    const top = scrollNode.scrollTop;
    const distance = scrollNode.scrollHeight - top - scrollNode.clientHeight;
    if (distance <= RESTICK_DISTANCE_PX) stuck = true;
    // Shrinking content clamps scrollTop at the end, so only an upward move away from it releases.
    else if (top < lastScrollTop) stuck = false;
    lastScrollTop = top;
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
  };
}

export function useStickToBottom() {
  const [controller] = useState(createStickToBottom);
  return controller;
}
