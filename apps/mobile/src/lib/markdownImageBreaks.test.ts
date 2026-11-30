import { describe, expect, it } from "vite-plus/test";

import { markdownWithImageBreaks } from "./markdownDocument";

describe("markdownWithImageBreaks", () => {
  it("moves an image on its own line under a caption into its own paragraph", () => {
    expect(markdownWithImageBreaks("**Panel a**\n![slide](/tmp/a.png)\nAfter")).toBe(
      "**Panel a**\n\n![slide](/tmp/a.png)\n\nAfter",
    );
  });

  it("keeps images that sit inside running text", () => {
    const markdown = "See ![icon](/tmp/i.png) here\n![b](/tmp/b.png) tail";
    expect(markdownWithImageBreaks(markdown)).toBe(markdown);
  });

  it("leaves standalone images, code and blockquotes alone", () => {
    const markdown = "![a](/a.png)\n\n```\ntext\n![x](/x.png)\n```\n\n> quote\n> ![q](/q.png)";
    expect(markdownWithImageBreaks(markdown)).toBe(markdown);
  });

  it("splits a run of images on consecutive lines", () => {
    expect(markdownWithImageBreaks("Slides\n![a](/a.png)\n![b](/b.png)")).toBe(
      "Slides\n\n![a](/a.png)\n\n![b](/b.png)",
    );
  });
});
