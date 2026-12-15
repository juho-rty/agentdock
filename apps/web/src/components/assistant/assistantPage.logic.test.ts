import {
  AssistantTaskId,
  EnvironmentId,
  MessageId,
  NodeId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type AssistantTask,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import type { AssistantBriefing } from "@t3tools/shared/assistantBriefing";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  advanceAssistantVoice,
  assistantFeedRowsEqual,
  assistantReplyAfter,
  assistantSpeechChunks,
  assistantSpeechText,
  buildAssistantFeedRows,
  groupAssistantTodos,
  resolveAssistantTaskDetail,
  validateAssistantSearch,
  type WebAssistantTaskEntry,
} from "./assistantPage.logic";

const environmentId = EnvironmentId.make("env-assistant");
const threadId = ThreadId.make("assistant-thread");
const runId = RunId.make("run-1");
const time = (second: number) => new Date(Date.UTC(2026, 11, 11, 13, 0, second)).toISOString();
const base = (id: string, second: number) => ({
  id: TurnItemId.make(id),
  threadId,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: second,
  status: "completed" as const,
  title: null,
  startedAt: DateTime.makeUnsafe(time(second)),
  completedAt: DateTime.makeUnsafe(time(second)),
  updatedAt: DateTime.makeUnsafe(time(second)),
});
const user = (
  id: string,
  second: number,
  text: string,
  inputIntent: "turn_start" | "steer" = "turn_start",
): OrchestrationV2TurnItem => ({
  ...base(id, second),
  type: "user_message",
  messageId: MessageId.make(`${id}-message`),
  text,
  attachments: [],
  inputIntent,
  createdBy: "user",
  creationSource: "web",
});
const reply = (
  id: string,
  second: number,
  text: string,
  streaming = false,
): OrchestrationV2TurnItem => ({
  ...base(id, second),
  type: "assistant_message",
  messageId: MessageId.make(`${id}-message`),
  text,
  streaming,
});
const subagent = (id: string, second: number, childThreadId: string): OrchestrationV2TurnItem => ({
  ...base(id, second),
  type: "subagent",
  subagentId: NodeId.make(`${id}-node`),
  origin: "app_owned",
  driver: ProviderDriverKind.make("claudeAgent"),
  providerInstanceId: ProviderInstanceId.make("claude"),
  childThreadId: ThreadId.make(childThreadId),
  prompt: `Prompt ${id}`,
  result: null,
});
const project = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
  items.map((item, position): OrchestrationV2ProjectedTurnItem => ({
    position,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  }));
const feed = (
  items: ReadonlyArray<OrchestrationV2TurnItem>,
  pending: Parameters<typeof buildAssistantFeedRows>[0]["pending"] = [],
) =>
  buildAssistantFeedRows({
    items: project(items),
    environmentId,
    taskByChildKey: new Map(),
    pending,
  });

const task = (overrides: Partial<AssistantTask> & Pick<AssistantTask, "id">): AssistantTask => ({
  title: "Renew passport",
  description: "The passport expires in March.",
  status: "suggested",
  noticedAt: time(0),
  steps: [],
  updates: [],
  resources: [],
  createdAt: time(0),
  updatedAt: time(0),
  ...overrides,
});

describe("buildAssistantFeedRows", () => {
  it("hides task markers and shows a started task as a chip", () => {
    const rows = feed([
      user("start", 0, '[agentdock-task:task-1] Start the task "Renew passport".\n\nBook it.'),
      user(
        "calendar",
        1,
        '[agentdock-task:task-1] Add "Visit" on 2026-12-20 to my Google Calendar.',
      ),
      user("steer", 2, "Also check the fee", "steer"),
    ]);
    expect(rows).toEqual([
      { kind: "task-start", id: "start", taskId: "task-1", title: "Renew passport" },
      {
        kind: "user",
        id: "calendar",
        text: 'Add "Visit" on 2026-12-20 to my Google Calendar.',
        attachments: [],
        steer: false,
      },
      { kind: "user", id: "steer", text: "Also check the fee", attachments: [], steer: true },
    ]);
  });

  it("keeps one card per child thread, at its newest run", () => {
    const rows = feed([
      subagent("first", 0, "child-a"),
      reply("between", 1, "Sent it."),
      subagent("other", 2, "child-b"),
      subagent("again", 3, "child-a"),
    ]);
    expect(rows.map((row) => row.id)).toEqual(["between", "other", "again"]);
  });

  it("ends with messages the server has not added yet, without their task marker", () => {
    const rows = feed(
      [reply("answer", 0, "Working on it.")],
      [
        { key: "m1", text: "Then email Sam", status: "queued", held: true },
        {
          key: "local-1",
          text: '[agentdock-task:task-2] Start the task "Call the bank".\n\nAsk about fees.',
          status: "sending",
          held: false,
        },
      ],
    );
    expect(rows.slice(1)).toEqual([
      {
        kind: "pending",
        id: "pending:m1",
        text: "Then email Sam",
        attachments: [],
        status: "queued",
        held: true,
      },
      {
        kind: "pending",
        id: "pending:local-1",
        text: 'Start the task "Call the bank".',
        attachments: [],
        status: "sending",
        held: false,
      },
    ]);
  });

  it("keeps image attachments on user and pending rows and strips server path notices", () => {
    const image = {
      type: "image" as const,
      id: "att-web-1" as never,
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 1024,
    };
    const photoItem: OrchestrationV2TurnItem = {
      ...base("u-photo", 0),
      type: "user_message",
      messageId: MessageId.make("msg-photo"),
      text: '[Attached image "photo.png" is saved at: /tmp/photo.png]',
      attachments: [image],
      inputIntent: "turn_start",
      createdBy: "user",
      creationSource: "web",
    };
    const rows = feed(
      [photoItem],
      [
        {
          key: "sending-photo",
          text: "",
          attachments: [image],
          previewUrls: { "att-web-1": "data:image/png;base64,AAA" },
          status: "sending",
          held: false,
        },
      ],
    );
    expect(rows).toEqual([
      {
        kind: "user",
        id: "u-photo",
        text: "",
        attachments: [image],
        steer: false,
      },
      {
        kind: "pending",
        id: "pending:sending-photo",
        text: "",
        attachments: [image],
        previewUrls: { "att-web-1": "data:image/png;base64,AAA" },
        status: "sending",
        held: false,
      },
    ]);
  });

  it("shows assistant_task_save calls as inline task rows, deduplicated against briefings", () => {
    const saveTool = (
      id: string,
      second: number,
      taskId: string,
      title: string,
    ): OrchestrationV2TurnItem => ({
      ...base(id, second),
      type: "dynamic_tool",
      toolName: "mcp__t3-code__assistant_task_save",
      input: { title },
      output: { structuredContent: { task: { id: taskId, title } } },
    });
    const briefingReply = reply(
      "briefing",
      4,
      [
        "Morning check.",
        "```agentdock-briefing",
        JSON.stringify({
          summary: "Today's plan.",
          suggestions: [
            {
              taskId: "task-brief",
              kind: "task",
              title: "In briefing",
              detail: "Details",
              prompt: "Do it",
            },
          ],
        }),
        "```",
      ].join("\n"),
    );
    const rows = feed([
      saveTool("s1", 0, "task-inline", "Initial title"),
      saveTool("s2", 1, "task-brief", "In briefing"),
      saveTool("s3", 2, "task-inline", "Updated title"),
      briefingReply,
    ]);
    expect(
      rows.map((row) =>
        row.kind === "saved-task" ? `${row.kind}:${row.taskId}:${row.title}` : row.kind,
      ),
    ).toEqual(["saved-task:task-inline:Updated title", "assistant"]);
  });

  it("shows active unmirrored tasks at the bottom and removes them once terminal", () => {
    const childRef = { environmentId, threadId: ThreadId.make("child-a") };
    const makeEntry = (
      id: string,
      status: WebAssistantTaskEntry["subagent"]["status"],
      isActive: boolean,
    ): WebAssistantTaskEntry => ({
      subagent: {
        id: NodeId.make(id),
        threadId,
        childThreadId: childRef.threadId,
        model: "claude-sonnet-5-5",
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId: ProviderInstanceId.make("claude"),
        title: "Background job",
        prompt: "Do work",
        status,
        progress: undefined,
        result: status === "completed" ? "Done" : null,
        startedAt: DateTime.makeUnsafe(time(0)),
        completedAt: isActive ? null : DateTime.makeUnsafe(time(5)),
      },
      childApproval: null,
      isActive,
      needsAttention: false,
      targetProjectName: null,
      targetEnvironmentLabel: null,
      targetThreadRef: childRef,
    });

    const items = [subagent("first", 0, "child-a"), reply("later", 1, "Chat continues.")];
    const runningEntry = makeEntry("followup-node", "running", true);
    const activeRows = buildAssistantFeedRows({
      items: project(items),
      environmentId,
      taskByChildKey: new Map([[`${environmentId}:${childRef.threadId}`, runningEntry]]),
      tasks: [runningEntry],
      pending: [],
    });
    expect(activeRows.map((row) => row.id)).toEqual(["later", "subagent:followup-node"]);

    for (const status of ["completed", "failed", "cancelled"] as const) {
      const doneEntry = makeEntry("followup-node", status, false);
      const settledRows = buildAssistantFeedRows({
        items: project(items),
        environmentId,
        taskByChildKey: new Map([[`${environmentId}:${childRef.threadId}`, doneEntry]]),
        tasks: [doneEntry],
        pending: [],
      });
      expect(settledRows.map((row) => row.id)).toEqual(["first", "later"]);
    }
  });
});

describe("resolveAssistantTaskDetail", () => {
  const briefing: AssistantBriefing = {
    name: "Juho",
    summary: "A quiet day.",
    suggestions: [
      {
        kind: "task",
        title: "Renew passport",
        detail: "Expires in March.",
        prompt: "Find an appointment.",
        taskId: "task-1",
      },
      {
        kind: "mail",
        title: "Reply to Sam",
        detail: "Sam asked about Friday.",
        prompt: "Draft a reply to Sam.",
        taskId: null,
      },
    ],
  };
  const briefings = [{ briefing, at: Date.parse(time(30)) }];
  const saved = task({ id: AssistantTaskId.make("task-1"), prompt: "Book it." });

  it("opens the saved task, starting it with the task message", () => {
    const detail = resolveAssistantTaskDetail({
      search: { task: "task-1" },
      tasks: [saved],
      briefings,
    });
    expect(detail?.task).toBe(saved);
    expect(detail?.startMessage).toBe(
      '[agentdock-task:task-1] Start the task "Renew passport".\n\nBook it.',
    );
  });

  it("falls back to the suggestion when its task is not saved", () => {
    expect(
      resolveAssistantTaskDetail({ search: { task: "task-1" }, tasks: [], briefings }),
    ).toMatchObject({
      task: null,
      title: "Renew passport",
      description: "Expires in March.",
      startMessage: "Find an appointment.",
      noticedAt: time(30),
    });
    expect(
      resolveAssistantTaskDetail({ search: { suggestion: "Reply to Sam" }, tasks: [], briefings }),
    ).toMatchObject({ task: null, startMessage: "Draft a reply to Sam." });
  });

  it("finds nothing for an unknown task or no search", () => {
    expect(resolveAssistantTaskDetail({ search: { task: "gone" }, tasks: [], briefings })).toBe(
      null,
    );
    expect(resolveAssistantTaskDetail({ search: {}, tasks: [saved], briefings })).toBe(null);
  });
});

describe("groupAssistantTodos", () => {
  it("lists open tasks newest first, then the ten latest done, never dismissed ones", () => {
    const open = task({ id: AssistantTaskId.make("open"), updatedAt: time(5) });
    const started = task({
      id: AssistantTaskId.make("started"),
      status: "started",
      updatedAt: time(9),
    });
    const dismissed = task({ id: AssistantTaskId.make("dismissed"), status: "dismissed" });
    const done = Array.from({ length: 12 }, (_, index) =>
      task({
        id: AssistantTaskId.make(`done-${index}`),
        status: "done",
        completedAt: time(10 + index),
      }),
    );
    const groups = groupAssistantTodos([open, dismissed, ...done, started]);
    expect(groups.open.map((entry) => entry.id)).toEqual(["started", "open"]);
    expect(groups.done.map((entry) => entry.id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `done-${11 - index}`),
    );
  });
});

describe("assistantReplyAfter", () => {
  it("waits for the reply to finish, then reads everything after the anchor", () => {
    const streaming = feed([
      reply("old", 0, "Earlier."),
      user("ask", 1, "What's next?"),
      reply("part", 2, "First, **lunch**."),
      reply("rest", 3, "Then [the bank](https://bank.example).", true),
    ]);
    expect(assistantReplyAfter(streaming, "old")).toBe(null);
    const finished = streaming.map((row) =>
      row.kind === "assistant" ? { ...row, streaming: false } : row,
    );
    expect(assistantReplyAfter(finished, "old")).toEqual({
      id: "rest",
      text: "First, lunch.\nThen the bank.",
    });
    expect(assistantReplyAfter(finished, "rest")).toBe(null);
  });
});

describe("assistantSpeechText", () => {
  it("reads markdown as plain sentences", () => {
    expect(
      assistantSpeechText(
        "## Today\n\n- Call `Sam` about ~~Friday~~ Monday\n- See https://example.com\n\n```ts\nconst x = 1;\n```\n| a | b |\n| --- | --- |\n| 1 | 2 |",
      ),
    ).toBe("Today\nCall Sam about Friday Monday\nSee\na, b\n1, 2");
  });
});

describe("advanceAssistantVoice", () => {
  const asked = feed([reply("old", 0, "Earlier."), user("ask", 1, "What's next?")]);
  const answered = feed([
    reply("old", 0, "Earlier."),
    user("ask", 1, "What's next?"),
    reply("answer", 2, "Lunch at noon."),
  ]);
  const waiting = { phase: "waiting", turn: 1, after: "old", sawBusy: false } as const;
  const idle = { busy: false, waitingOnUser: false, canSpeak: true, captureFailed: false };

  it("waits for the Assistant to take the message, then reads its reply", () => {
    expect(advanceAssistantVoice(waiting, { ...idle, rows: asked })).toBe(waiting);
    const started = advanceAssistantVoice(waiting, { ...idle, rows: asked, busy: true });
    expect(started).toEqual({ ...waiting, sawBusy: true });
    expect(advanceAssistantVoice(started, { ...idle, rows: answered, busy: true })).toBe(started);
    expect(advanceAssistantVoice(started, { ...idle, rows: answered })).toEqual({
      phase: "speaking",
      turn: 1,
      replyId: "answer",
      text: "Lunch at noon.",
    });
  });

  it("listens again when there is nothing to read", () => {
    const started = { ...waiting, sawBusy: true };
    expect(advanceAssistantVoice(started, { ...idle, rows: asked })).toEqual({
      phase: "listening",
      turn: 2,
    });
    expect(advanceAssistantVoice(started, { ...idle, rows: answered, canSpeak: false })).toEqual({
      phase: "listening",
      turn: 2,
    });
  });

  it("reads the reply before an approval while the run waits on the user", () => {
    const started = { ...waiting, sawBusy: true };
    const paused = { ...idle, busy: true, waitingOnUser: true };
    expect(advanceAssistantVoice(started, { ...paused, rows: asked })).toBe(started);
    expect(advanceAssistantVoice(started, { ...paused, rows: answered })).toMatchObject({
      phase: "speaking",
      replyId: "answer",
    });
  });

  it("ends when the microphone fails", () => {
    expect(
      advanceAssistantVoice(
        { phase: "listening", turn: 3 },
        { ...idle, rows: asked, captureFailed: true },
      ),
    ).toEqual({ phase: "off" });
  });
});

describe("assistantSpeechChunks", () => {
  it("keeps sentences whole and each utterance short", () => {
    const sentence = "This sentence is about forty characters. ";
    const chunks = assistantSpeechChunks(sentence.repeat(12));
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(220);
      expect(chunk.endsWith(".")).toBe(true);
    }
    expect(assistantSpeechChunks("안녕하세요. 점심은 12시예요")).toEqual([
      "안녕하세요. 점심은 12시예요",
    ]);
  });
});

describe("assistantFeedRowsEqual", () => {
  it("matches rebuilt unchanged rows while rejecting streamed text updates", () => {
    const base = feed([
      user("u1", 0, "Hi"),
      reply("a1", 1, "Hello"),
      reply("a2", 2, "Stream", true),
    ]);
    const rebuilt = feed([
      user("u1", 0, "Hi"),
      reply("a1", 1, "Hello"),
      reply("a2", 2, "Stream", true),
    ]);
    const streamed = feed([
      user("u1", 0, "Hi"),
      reply("a1", 1, "Hello"),
      reply("a2", 2, "Stream more", true),
    ]);

    expect(assistantFeedRowsEqual(base[0]!, rebuilt[0]!)).toBe(true);
    expect(assistantFeedRowsEqual(base[1]!, rebuilt[1]!)).toBe(true);
    expect(assistantFeedRowsEqual(base[2]!, rebuilt[2]!)).toBe(true);
    expect(assistantFeedRowsEqual(base[2]!, streamed[2]!)).toBe(false);
  });
});

describe("validateAssistantSearch", () => {
  it("keeps trimmed task and suggestion keys and drops anything else", () => {
    expect(validateAssistantSearch({ task: "  task-1 ", other: "x" })).toEqual({ task: "task-1" });
    expect(validateAssistantSearch({ suggestion: "Reply", task: "  " })).toEqual({
      suggestion: "Reply",
    });
    expect(validateAssistantSearch({ task: 4 })).toEqual({});
  });
});
