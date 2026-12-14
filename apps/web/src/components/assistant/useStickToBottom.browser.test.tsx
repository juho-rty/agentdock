import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useFarFromBottom, useStickToBottom } from "./useStickToBottom";

function Feed(props: { rows: number; footerHeight: number }) {
  const controller = useStickToBottom();
  const { attachScroll, attachContent } = controller;
  const far = useFarFromBottom(controller);
  return (
    <div style={{ display: "flex", flexDirection: "column", height: 300 }}>
      <div
        ref={attachScroll}
        data-testid="scroll"
        data-far={far}
        style={{ flex: 1, overflowY: "auto" }}
      >
        <div ref={attachContent}>
          {Array.from({ length: props.rows }, (_, index) => (
            <div key={index} style={{ height: 50 }}>
              row {index}
            </div>
          ))}
        </div>
      </div>
      <div style={{ height: props.footerHeight, flexShrink: 0 }} />
    </div>
  );
}

const distanceFromBottom = (node: HTMLElement) =>
  node.scrollHeight - node.scrollTop - node.clientHeight;

/** Resolves on the next resize delivery, which comes after the hook's observer for the same frame. */
const nextResize = (node: HTMLElement) =>
  new Promise<void>((resolve) => {
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(node);
  });

const userScrollsTo = async (node: HTMLElement, top: number) => {
  const scrolled = new Promise((resolve) =>
    node.addEventListener("scroll", resolve, { once: true }),
  );
  node.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
  node.scrollTop = top;
  await scrolled;
};

describe("useStickToBottom", () => {
  it("follows content and viewport changes while the reader is at the bottom", async () => {
    await using screen = await render(<Feed rows={10} footerHeight={40} />, { router: false });
    const scroll = screen.getByTestId("scroll").element() as HTMLElement;
    await vi.waitFor(() => expect(distanceFromBottom(scroll)).toBe(0));

    await screen.rerender(<Feed rows={14} footerHeight={40} />);
    await vi.waitFor(() => expect(distanceFromBottom(scroll)).toBe(0));

    // The composer below the list grows, then shrinks back.
    await screen.rerender(<Feed rows={14} footerHeight={120} />);
    await vi.waitFor(() => expect(distanceFromBottom(scroll)).toBe(0));
    await screen.rerender(<Feed rows={14} footerHeight={40} />);
    await vi.waitFor(() => expect(distanceFromBottom(scroll)).toBe(0));
  });

  it("leaves the offset alone after the reader scrolls up, and follows again at the bottom", async () => {
    await using screen = await render(<Feed rows={10} footerHeight={40} />, { router: false });
    const scroll = screen.getByTestId("scroll").element() as HTMLElement;
    await vi.waitFor(() => expect(distanceFromBottom(scroll)).toBe(0));

    await userScrollsTo(scroll, 60);
    const resized = nextResize(scroll.firstElementChild as HTMLElement);
    await screen.rerender(<Feed rows={16} footerHeight={40} />);
    await resized;
    expect(scroll.scrollTop).toBe(60);
    // The end is now more than a screen below, so a scroll-to-end control shows.
    await expect.element(screen.getByTestId("scroll")).toHaveAttribute("data-far", "true");

    await userScrollsTo(scroll, scroll.scrollHeight);
    await expect.element(screen.getByTestId("scroll")).toHaveAttribute("data-far", "false");
    await screen.rerender(<Feed rows={18} footerHeight={40} />);
    await vi.waitFor(() => expect(distanceFromBottom(scroll)).toBe(0));
  });
});
