import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { assistantSpokenReply } from "./assistantSpeech";

function item(fields: Record<string, unknown>): OrchestrationV2ProjectedTurnItem {
  return { visibility: "local", item: fields } as unknown as OrchestrationV2ProjectedTurnItem;
}

it("reads aloud only the finished reply to the spoken message", () => {
  const items = [
    item({ type: "user_message", messageId: "m1", text: "Earlier" }),
    item({ type: "assistant_message", text: "Earlier answer", streaming: false }),
    item({ type: "user_message", messageId: "m2", text: "What's next?" }),
    item({
      type: "assistant_message",
      phase: "commentary",
      text: "Checking mail",
      streaming: false,
    }),
    item({ type: "user_message", messageId: "wake", text: "done", senderThreadId: "child" }),
    item({ type: "assistant_message", text: "**Two** things.", streaming: false }),
    item({ type: "assistant_message", text: "See [the doc](https://x.y).", streaming: true }),
  ];
  expect(assistantSpokenReply(items, "missing")).toBeNull();
  expect(assistantSpokenReply(items, "m2")).toBeNull();
  const finished = items.with(
    items.length - 1,
    item({ type: "assistant_message", text: "See [the doc](https://x.y).", streaming: false }),
  );
  expect(assistantSpokenReply(finished, "m2")).toBe(
    "**Two** things.\n\nSee [the doc](https://x.y).",
  );
  expect(assistantSpokenReply(finished, "m1")).toBe("Earlier answer");
});
