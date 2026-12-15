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

function subagentItem(
  id: string,
  childThreadId: string,
  title: string,
  status: OrchestrationV2Subagent["status"] = "completed",
) {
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
      status,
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
        attachments: [],
        intent: undefined,
      },
      { kind: "user", id: "u3", text: "Plain question", attachments: [], intent: "steer" },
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
        attachments: [],
        status: "queued",
        held: true,
      },
      {
        kind: "pending",
        id: "pending:msg:new",
        text: "Just sent",
        attachments: [],
        status: "sending",
        held: false,
      },
    ]);
  });

  it("preserves image attachments on user and pending rows and strips raw attachment path text", () => {
    const image = {
      type: "image" as const,
      id: "att-1",
      name: "snap.png",
      mimeType: "image/png",
      sizeBytes: 512,
    };
    const result = rows({
      items: [
        user(
          "u-photo",
          'Please look at this\n\n[Attached image "snap.png" is saved at: /tmp/snap.png]',
          { attachments: [image] },
        ),
        user("u-photo-only", '[Attached image "snap.png" is saved at: /tmp/snap.png]', {
          attachments: [image],
        }),
      ],
      local: [
        {
          key: "local-img",
          messageId: "msg:local-img",
          text: "",
          attachments: [image as never],
          previewUrls: { "att-1": "file:///tmp/local.png" },
        },
      ],
    });
    expect(result).toEqual([
      {
        kind: "user",
        id: "u-photo",
        text: "Please look at this",
        attachments: [image],
        intent: undefined,
      },
      {
        kind: "user",
        id: "u-photo-only",
        text: "",
        attachments: [image],
        intent: undefined,
      },
      {
        kind: "pending",
        id: "pending:local-img",
        text: "",
        attachments: [image],
        previewUrls: { "att-1": "file:///tmp/local.png" },
        status: "sending",
        held: false,
      },
    ]);
  });

  it("prefers an active subagent card over a later cancelled sibling on the same child thread", () => {
    const running = {
      id: "subagent:s1",
      threadId: assistantThread,
      childThreadId: ThreadId.make("thread:child-a"),
      title: "Running work",
      status: "running",
    } as unknown as OrchestrationV2Subagent;
    const cancelled = {
      id: "subagent:s2",
      threadId: assistantThread,
      childThreadId: ThreadId.make("thread:child-a"),
      title: "Superseded followup",
      status: "cancelled",
    } as unknown as OrchestrationV2Subagent;
    const result = rows({
      items: [
        subagentItem("s1", "thread:child-a", "Running work"),
        subagentItem("s2", "thread:child-a", "Superseded followup"),
      ],
      subagents: [running, cancelled],
    });
    expect(result.map((row) => (row.kind === "task" ? row.subagent.id : row.kind))).toEqual([
      "subagent:s1",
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

  it("never appends settled out-of-window subagents to the bottom of the chat", () => {
    const olderCancelled = {
      id: "subagent:s-old-cancelled",
      threadId: assistantThread,
      childThreadId: ThreadId.make("thread:child-a"),
      title: "Earlier run",
      status: "cancelled",
    } as unknown as OrchestrationV2Subagent;
    const latestCompleted = {
      id: "subagent:s-latest",
      threadId: assistantThread,
      childThreadId: ThreadId.make("thread:child-a"),
      title: "Latest run",
      status: "completed",
    } as unknown as OrchestrationV2Subagent;
    const otherFailed = {
      id: "subagent:s-other-failed",
      threadId: assistantThread,
      childThreadId: ThreadId.make("thread:child-b"),
      title: "Failed out-of-window",
      status: "failed",
    } as unknown as OrchestrationV2Subagent;

    // Older settled subagent in `subagents` must not displace `s-latest` to the bottom.
    const withInWindowCard = rows({
      items: [
        subagentItem("s-latest", "thread:child-a", "Latest run", "completed"),
        user("u-next", "Follow-up message"),
        assistant("a-next", "Follow-up answer"),
      ],
      subagents: [olderCancelled, latestCompleted, otherFailed],
    });
    expect(
      withInWindowCard.map((row) => (row.kind === "task" ? `${row.kind}:${row.id}` : row.kind)),
    ).toEqual(["task:s-latest", "user", "assistant"]);

    // When all settled subagent turn items scrolled out of window, none appear at the bottom.
    const allOutOfWindow = rows({
      items: [user("u-next", "Follow-up message"), assistant("a-next", "Follow-up answer")],
      subagents: [olderCancelled, latestCompleted, otherFailed],
    });
    expect(allOutOfWindow.map((row) => row.kind)).toEqual(["user", "assistant"]);
  });

  it("shows an active unmirrored subagent at the bottom and clears it once terminal", () => {
    const runningFollowUp = {
      id: "subagent:s-followup",
      threadId: assistantThread,
      childThreadId: ThreadId.make("thread:child-a"),
      title: "Follow-up run",
      status: "running",
    } as unknown as OrchestrationV2Subagent;
    const baseItems = [
      subagentItem("s-initial", "thread:child-a", "Initial run", "completed"),
      user("u-chat", "Something else"),
      assistant("a-chat", "Answer"),
    ];

    const whileRunning = rows({
      items: baseItems,
      subagents: [runningFollowUp],
    });
    expect(
      whileRunning.map((row) =>
        row.kind === "task" ? `${row.id}:${row.subagent.status}` : row.kind,
      ),
    ).toEqual(["user", "assistant", "subagent:subagent:s-followup:running"]);

    for (const status of ["completed", "failed", "cancelled", "interrupted"] as const) {
      const afterTerminal = rows({
        items: baseItems,
        subagents: [{ ...runningFollowUp, status }],
      });
      expect(
        afterTerminal.map((row) =>
          row.kind === "task" ? `${row.id}:${row.subagent.status}` : row.kind,
        ),
      ).toEqual(["s-initial:completed", "user", "assistant"]);
    }
  });

  it("settles a running inline subagent item when its live subagent record completes", () => {
    const completedLive = {
      id: "subagent:s1",
      threadId: assistantThread,
      childThreadId: ThreadId.make("thread:child-a"),
      title: "Finished work",
      status: "completed",
      result: "Done",
    } as unknown as OrchestrationV2Subagent;
    const result = rows({
      items: [subagentItem("s1", "thread:child-a", "Finished work", "running")],
      subagents: [completedLive],
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      kind: "task",
      subagent: { id: "subagent:s1", status: "completed", result: "Done" },
    });
  });
});
