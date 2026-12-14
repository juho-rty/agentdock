import {
  EnvironmentId,
  ThreadId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildAssistantFeedRows } from "./assistantFeedRows";

const environmentId = EnvironmentId.make("mac");
const assistantThread = ThreadId.make("thread:assistant");

function user(
  id: string,
  text: string,
  extra: Record<string, unknown> = {},
): OrchestrationV2ProjectedTurnItem {
  return {
    visibility: "local",
    item: { type: "user_message", id, messageId: `msg:${id}`, text, attachments: [], ...extra },
  } as unknown as OrchestrationV2ProjectedTurnItem;
}

function assistant(id: string, text: string, streaming = false): OrchestrationV2ProjectedTurnItem {
  return {
    visibility: "local",
    item: { type: "assistant_message", id, messageId: `msg:${id}`, text, streaming },
  } as unknown as OrchestrationV2ProjectedTurnItem;
}

function subagentItem(id: string, childThreadId: string, title: string) {
  return {
    visibility: "local",
    item: {
      type: "subagent",
      id,
      subagentId: `subagent:${id}`,
      threadId: assistantThread,
      childThreadId: ThreadId.make(childThreadId),
      title,
      prompt: title,
      status: "completed",
      result: null,
      startedAt: null,
      completedAt: null,
    },
  } as unknown as OrchestrationV2ProjectedTurnItem;
}

function rows(input: Partial<Parameters<typeof buildAssistantFeedRows>[0]>) {
  return buildAssistantFeedRows({
    environmentId,
    items: [],
    subagents: [],
    childApprovals: [],
    queuedRuns: [],
    local: [],
    knownMessageIds: new Set(),
    working: false,
    ...input,
  });
}

describe("buildAssistantFeedRows", () => {
  it("shows a task start as a chip and hides the marker on other task messages", () => {
    const result = rows({
      items: [
        user("u1", '[agentdock-task:t1] Start the task "Send the list".\n\nCheck the inbox first.'),
        user("u2", '[agentdock-task:t1] Add "Measure" on 2026-12-29 to my Google Calendar.'),
        user("u3", "Plain question", { inputIntent: "steer" }),
      ],
    });
    expect(result).toEqual([
      { kind: "task-start", id: "u1", taskId: "t1", title: "Send the list" },
      {
        kind: "user",
        id: "u2",
        text: 'Add "Measure" on 2026-12-29 to my Google Calendar.',
        intent: undefined,
      },
      { kind: "user", id: "u3", text: "Plain question", intent: "steer" },
    ]);
  });

  it("ends with the live status, then messages the conversation does not show yet", () => {
    const result = rows({
      items: [user("u1", "First"), assistant("a1", "Working on it")],
      working: true,
      queuedRuns: [{ messageId: "msg:q1", text: "Queued on the laptop", run: { queueHeld: true } }],
      local: [
        { key: "msg:q1", messageId: "msg:q1", text: "Queued on the laptop" },
        { key: "msg:u1", messageId: "msg:u1", text: "First" },
        { key: "msg:new", messageId: "msg:new", text: "Just sent" },
      ],
      knownMessageIds: new Set(["msg:u1", "msg:q1"]),
    });
    expect(result.map((row) => row.kind)).toEqual([
      "user",
      "assistant",
      "status",
      "pending",
      "pending",
    ]);
    expect(result.slice(3)).toEqual([
      {
        kind: "pending",
        id: "pending:msg:q1",
        text: "Queued on the laptop",
        status: "queued",
        held: true,
      },
      { kind: "pending", id: "pending:msg:new", text: "Just sent", status: "sending", held: false },
    ]);
  });

  it("keeps one subagent card per target thread, the newest", () => {
    const live = {
      id: "subagent:live",
      threadId: assistantThread,
      childThreadId: ThreadId.make("thread:child-a"),
      title: "Third message to A",
      status: "running",
    } as unknown as OrchestrationV2Subagent;
    const result = rows({
      items: [
        subagentItem("s1", "thread:child-a", "First message to A"),
        subagentItem("s2", "thread:child-b", "Message to B"),
        subagentItem("s3", "thread:child-a", "Second message to A"),
      ],
      subagents: [live],
    });
    expect(
      result.map((row) => (row.kind === "task" ? [row.id, row.subagent.title] : row.kind)),
    ).toEqual([
      ["s2", "Message to B"],
      ["subagent:subagent:live", "Third message to A"],
    ]);
  });

  it("shows assistant_task_save calls inline and hides tasks already in a briefing card", () => {
    const saveTool = (id: string, taskId: string, title: string) =>
      ({
        visibility: "local",
        item: {
          type: "dynamic_tool",
          id,
          toolName: "mcp__t3-code__assistant_task_save",
          output: { structuredContent: { task: { id: taskId, title } } },
        },
      }) as unknown as OrchestrationV2ProjectedTurnItem;
    const briefing = assistant(
      "a-brief",
      [
        "Morning check.",
        "```agentdock-briefing",
        JSON.stringify({
          summary: "Today's plan.",
          suggestions: [
            { taskId: "t-brief", kind: "task", title: "In briefing", detail: "Why", prompt: "Go" },
          ],
        }),
        "```",
      ].join("\n"),
    );
    const result = rows({
      items: [
        saveTool("s1", "t-inline", "Draft title"),
        saveTool("s2", "t-brief", "In briefing"),
        saveTool("s3", "t-inline", "Final title"),
        briefing,
      ],
    });
    expect(
      result.map((row) =>
        row.kind === "saved-task" ? `saved:${row.taskId}:${row.title}` : row.kind,
      ),
    ).toEqual(["saved:t-inline:Final title", "assistant"]);
  });
});
