import { describe, expect, it } from "vite-plus/test";

import {
  assistantPendingMessages,
  assistantTaskCalendarMessage,
  assistantTaskStartMessage,
  latestAssistantTaskItemIds,
  parseAssistantTaskMessage,
} from "./assistantFeed.ts";

describe("assistantPendingMessages", () => {
  it("shows queued runs from any device, then messages still being sent", () => {
    const pending = assistantPendingMessages({
      queuedRuns: [
        { messageId: "m-phone", text: "From the phone", run: {} },
        { messageId: "m-held", text: "After stop", run: { queueHeld: true } },
      ],
      local: [{ key: "local-1", messageId: null, text: "Typing on the desktop" }],
      knownMessageIds: new Set(["m-phone", "m-held"]),
    });
    expect(pending).toEqual([
      { key: "m-phone", text: "From the phone", status: "queued", held: false },
      { key: "m-held", text: "After stop", status: "queued", held: true },
      { key: "local-1", text: "Typing on the desktop", status: "sending", held: false },
    ]);
  });

  it("hands a sent message over to the server once the server knows it", () => {
    const local = [{ key: "local-1", messageId: "m-1", text: "Also check the invoice" }];
    // Accepted and queued: the queued run represents it, not a second bubble.
    expect(
      assistantPendingMessages({
        queuedRuns: [{ messageId: "m-1", text: "Also check the invoice", run: {} }],
        local,
        knownMessageIds: new Set(["m-1"]),
      }).map((message) => [message.key, message.status]),
    ).toEqual([["m-1", "queued"]]);
    // Delivered (started or steered): it is a turn item now, so nothing is pending.
    expect(
      assistantPendingMessages({ queuedRuns: [], local, knownMessageIds: new Set(["m-1"]) }),
    ).toEqual([]);
    // Not accepted yet: still sending.
    expect(
      assistantPendingMessages({ queuedRuns: [], local, knownMessageIds: new Set() }).map(
        (message) => message.status,
      ),
    ).toEqual(["sending"]);
  });
});

describe("latestAssistantTaskItemIds", () => {
  it("keeps the newest card per thread and every card without a thread", () => {
    expect(
      latestAssistantTaskItemIds([
        { id: "send-1", childKey: "thread-a" },
        { id: "delegate", childKey: "thread-b" },
        { id: "pending", childKey: null },
        { id: "send-2", childKey: "thread-a" },
      ]),
    ).toEqual(new Set(["send-2", "delegate", "pending"]));
  });
});

describe("assistant task messages", () => {
  it("round-trips the start and calendar messages", () => {
    const start = assistantTaskStartMessage({
      id: "t1",
      title: "Send the list",
      prompt: "Check first.",
    });
    expect(start).toBe('[agentdock-task:t1] Start the task "Send the list".\n\nCheck first.');
    expect(parseAssistantTaskMessage(start)).toEqual({
      taskId: "t1",
      body: 'Start the task "Send the list".\n\nCheck first.',
      startedTitle: "Send the list",
    });
    const calendar = assistantTaskCalendarMessage(
      { id: "t1" },
      { text: "Measure", date: "2026-12-29" },
    );
    expect(parseAssistantTaskMessage(calendar)).toEqual({
      taskId: "t1",
      body: 'Add "Measure" on 2026-12-29 to my Google Calendar.',
      startedTitle: null,
    });
    expect(parseAssistantTaskMessage("Plain message")).toBeNull();
  });
});
