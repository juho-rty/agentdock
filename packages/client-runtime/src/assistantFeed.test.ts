import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  assistantPendingMessages,
  assistantTaskCalendarMessage,
  assistantTaskSourceKind,
  assistantTaskStartMessage,
  cleanAssistantUserMessageText,
  compareAssistantBackgroundTasks,
  groupAssistantTasksForDuetView,
  isAssistantBackgroundThread,
  isAssistantRunActiveStatus,
  isAssistantShellActive,
  isAssistantThreadParkedOnBackgroundWork,
  latestAssistantTaskItemIds,
  parseAssistantTaskMessage,
  savedTaskGroupTailRowIds,
  selectAssistantConversationThreads,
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
  it("keeps the newest card per thread and every card without a thread, preferring active cards over settled ones", () => {
    expect(
      latestAssistantTaskItemIds([
        { id: "send-1", childKey: "thread-a" },
        { id: "delegate", childKey: "thread-b" },
        { id: "pending", childKey: null },
        { id: "send-2", childKey: "thread-a" },
      ]),
    ).toEqual(new Set(["send-2", "delegate", "pending"]));

    expect(
      latestAssistantTaskItemIds([
        { id: "active-run", childKey: "thread-a", active: true },
        { id: "cancelled-follow-up", childKey: "thread-a", active: false },
      ]),
    ).toEqual(new Set(["active-run"]));
  });
});

describe("cleanAssistantUserMessageText", () => {
  it("strips attachment bootstrap prompts, raw attachment path lines, and t3_context envelopes", () => {
    const attachment = {
      type: "image" as const,
      id: "att-1" as never,
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 123,
    };
    expect(
      cleanAssistantUserMessageText({
        text: 'Check this photo\n\n[Attached image "photo.png" is saved at: /tmp/photo.png]\n\n<t3_context version="1"><context kind="image" id="c1"/></t3_context>',
        attachments: [attachment],
      }),
    ).toBe("Check this photo");

    expect(
      cleanAssistantUserMessageText({
        text: '[Image: photo.png; ref=c1]\n\n[Attached image "photo.png" is saved at: /tmp/photo.png]',
        attachments: [attachment],
        context: {
          version: 1,
          records: [
            {
              kind: "image",
              contextId: "c1",
              label: "photo.png",
              attachmentId: attachment.id,
            } as never,
          ],
        },
      }),
    ).toBe("");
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

describe("selectAssistantConversationThreads", () => {
  const makeThread = (overrides: {
    id: string;
    updatedAt: string;
    createdBy?: "user" | "agent";
    relationshipToParent?: "subagent" | "fork" | null;
    sideChat?: boolean;
    deletedAt?: string | null;
    archivedAt?: string | null;
  }) => ({
    id: overrides.id,
    updatedAt: overrides.updatedAt,
    deletedAt: overrides.deletedAt ?? null,
    archivedAt: overrides.archivedAt ?? null,
    source: { createdBy: overrides.createdBy ?? "user" },
    lineage: {
      relationshipToParent: overrides.relationshipToParent ?? null,
      ...(overrides.sideChat ? { sideChat: true } : {}),
    },
  });

  it("keeps the user's primary conversation ahead of newer agent-created or fresh-session routine threads", () => {
    const main = makeThread({
      id: "main",
      updatedAt: "2026-12-14T12:02:00.000Z",
      createdBy: "user",
    });
    const mailCron = makeThread({
      id: "mail-cron",
      updatedAt: "2026-12-14T12:14:51.000Z",
      createdBy: "agent",
    });
    const userFreshCron = makeThread({
      id: "user-fresh-cron",
      updatedAt: "2026-12-14T12:15:00.000Z",
      createdBy: "user",
    });
    const subagent = makeThread({
      id: "subagent",
      updatedAt: "2026-12-14T12:16:00.000Z",
      createdBy: "agent",
      relationshipToParent: "subagent",
    });

    expect(
      selectAssistantConversationThreads(
        [mailCron, main, userFreshCron, subagent],
        [
          { threadId: "main", threadMode: "continue" },
          { threadId: "mail-cron", threadMode: "fresh_session" },
          { threadId: "user-fresh-cron", threadMode: "fresh_session" },
        ],
      ).map((thread) => thread.id),
    ).toEqual(["main"]);
    expect(isAssistantBackgroundThread(mailCron)).toBe(true);
    expect(isAssistantBackgroundThread(main)).toBe(false);
  });

  it("falls back cleanly when only one thread or only fresh-session threads exist", () => {
    const only = makeThread({
      id: "only",
      updatedAt: "2026-12-14T12:00:00.000Z",
      createdBy: "agent",
    });
    expect(
      selectAssistantConversationThreads(
        [only],
        [{ threadId: "only", threadMode: "fresh_session" }],
      ).map((thread) => thread.id),
    ).toEqual(["only"]);
  });
});

it("puts approvals before live tasks, then orders each group newest first with missing dates last", () => {
  const recent = {
    isActive: false,
    needsAttention: false,
    subagent: { startedAt: DateTime.makeUnsafe("2026-12-14T10:30:00Z") },
  };
  const old = { ...recent, subagent: { startedAt: DateTime.makeUnsafe("2026-12-14T10:10:00Z") } };
  const undated = { ...recent, subagent: { startedAt: null } };
  const live = { ...old, isActive: true };
  const approval = { ...undated, needsAttention: true };
  expect([undated, old, live, recent, approval].sort(compareAssistantBackgroundTasks)).toEqual([
    approval,
    live,
    recent,
    old,
    undated,
  ]);
});

describe("groupAssistantTasksForDuetView", () => {
  const nowMs = Date.parse("2026-12-14T10:00:00.000Z");
  const makeTask = (overrides: {
    id: string;
    title: string;
    status?: string;
    priority?: "important" | "suggested";
    dueAt?: string;
    summary?: string;
    resources?: ReadonlyArray<{ kind: string }>;
    updates?: ReadonlyArray<{ kind: string }>;
    updatedAt?: string;
  }) => ({
    id: overrides.id,
    title: overrides.title,
    summary: overrides.summary,
    description: "",
    status: overrides.status ?? "suggested",
    priority: overrides.priority,
    dueAt: overrides.dueAt,
    steps: [],
    updates: overrides.updates ?? [],
    resources: overrides.resources ?? [],
    updatedAt: overrides.updatedAt ?? "2026-12-14T09:00:00.000Z",
  });

  it("splits Important vs Suggested, detects source icons, and filters by search and mode", () => {
    const dueSoon = makeTask({
      id: "t-due",
      title: "노출도 명단 제출",
      dueAt: "2026-12-15",
      resources: [{ kind: "email" }],
      updatedAt: "2026-12-14T09:30:00.000Z",
    });
    const explicitImp = makeTask({
      id: "t-imp",
      title: "NML 리비전 계획",
      priority: "important",
      dueAt: "2026-12-31",
      updates: [{ kind: "mail" }],
      updatedAt: "2026-12-14T09:10:00.000Z",
    });
    const suggested = makeTask({
      id: "t-sug",
      title: "세미나 슬라이드 업로드",
      dueAt: "2026-12-21",
      resources: [{ kind: "event" }],
    });
    const done = makeTask({
      id: "t-done",
      title: "백업 디스크 정리",
      status: "done",
    });

    expect(assistantTaskSourceKind(dueSoon)).toBe("email");
    expect(assistantTaskSourceKind(explicitImp)).toBe("email");
    expect(assistantTaskSourceKind(suggested)).toBe("calendar");
    expect(assistantTaskSourceKind(done)).toBe("task");

    const grouped = groupAssistantTasksForDuetView({
      tasks: [suggested, explicitImp, dueSoon, done],
      nowMs,
    });
    expect(grouped.important.map((t) => t.id)).toEqual(["t-due", "t-imp"]);
    expect(grouped.suggested.map((t) => t.id)).toEqual(["t-sug"]);
    expect(grouped.done.map((t) => t.id)).toEqual(["t-done"]);

    const searched = groupAssistantTasksForDuetView({
      tasks: [suggested, explicitImp, dueSoon, done],
      query: "nml",
      nowMs,
    });
    expect(searched.important.map((t) => t.id)).toEqual(["t-imp"]);
    expect(searched.suggested).toEqual([]);

    const onlySuggested = groupAssistantTasksForDuetView({
      tasks: [suggested, explicitImp, dueSoon, done],
      filter: "suggested",
      nowMs,
    });
    expect(onlySuggested.important).toEqual([]);
    expect(onlySuggested.suggested.map((t) => t.id)).toEqual(["t-sug"]);
    expect(onlySuggested.done).toEqual([]);

    const latest = { ...done, id: "recent", completedAt: "2026-12-14T09:50:00.000Z" };
    const older = { ...done, id: "old", completedAt: "2026-12-01T09:00:00.000Z" };
    const dismissed = { ...suggested, status: "dismissed" };
    const started = { ...suggested, id: "started", status: "started" };
    const limited = groupAssistantTasksForDuetView({
      tasks: [older, explicitImp, dismissed, done, started, latest],
      nowMs,
      doneLimit: 2,
    });
    expect(limited.important).toEqual([explicitImp, started]);
    expect(limited.suggested).toEqual([]);
    expect(limited.done).toEqual([latest, done]);
    expect(
      groupAssistantTasksForDuetView({
        tasks: [started, latest, older, dueSoon],
        filter: "done",
        nowMs,
      }),
    ).toEqual({ important: [], suggested: [], done: [latest, older] });
  });
});

describe("isAssistantShellActive", () => {
  it("tracks active runs and treats background-wait parked shells as idle unless failed", () => {
    expect(isAssistantRunActiveStatus("running")).toBe(true);
    expect(isAssistantRunActiveStatus("waiting")).toBe(true);
    expect(isAssistantRunActiveStatus("completed")).toBe(false);

    expect(isAssistantShellActive({ source: { status: "idle", activityRunStatus: null } })).toBe(
      false,
    );
    expect(
      isAssistantShellActive({ source: { status: "waiting", activityRunStatus: "running" } }),
    ).toBe(true);
    expect(isAssistantShellActive({ source: { status: "queued", activityRunStatus: null } })).toBe(
      true,
    );
    // Legacy server omitting activityRunStatus falls back to source.status.
    expect(isAssistantShellActive({ source: { status: "running" } })).toBe(true);
    expect(isAssistantShellActive({ source: { status: "completed" } })).toBe(false);

    const parkedTasks = [{ kind: "subagent" as const }];
    expect(
      isAssistantThreadParkedOnBackgroundWork({
        status: "waiting",
        pendingBackgroundTasks: parkedTasks,
      }),
    ).toBe(true);
    expect(
      isAssistantShellActive({
        source: {
          status: "waiting",
          activityRunStatus: "waiting",
          pendingBackgroundTasks: parkedTasks,
        },
      }),
    ).toBe(false);
    expect(
      isAssistantThreadParkedOnBackgroundWork({
        status: "failed",
        pendingBackgroundTasks: parkedTasks,
      }),
    ).toBe(false);
    expect(
      isAssistantShellActive({
        source: {
          status: "failed",
          activityRunStatus: "waiting",
          pendingBackgroundTasks: parkedTasks,
        },
      }),
    ).toBe(true);
  });
});

describe("savedTaskGroupTailRowIds", () => {
  it("marks only the last visible card in each consecutive saved-task bundle", () => {
    const savedTaskById = new Map([
      ["t1", { status: "suggested" }],
      ["t2", { status: "suggested" }],
      ["t3", { status: "dismissed" }],
      ["t4", { status: "started" }],
    ]);

    const tails = savedTaskGroupTailRowIds(
      [
        { id: "a1", kind: "assistant", hasText: true, hasBriefing: false },
        { id: "st1", kind: "saved-task", taskId: "t1" },
        { id: "st2", kind: "saved-task", taskId: "t2" },
        { id: "st3", kind: "saved-task", taskId: "t3" },
        { id: "u1", kind: "user" },
        { id: "a2", kind: "assistant", hasText: true, hasBriefing: false },
        { id: "st4", kind: "saved-task", taskId: "t4" },
      ],
      {
        tasksLoaded: true,
        savedTaskById,
        linkedTaskCountByMessageId: new Map([["a2", 2]]),
      },
    );

    expect([...tails]).toEqual(["st2", "st4"]);
  });

  it("handles manual linked tasks alone and deleted trailing saved tasks", () => {
    const savedTaskById = new Map([
      ["t1", { status: "suggested" }],
      ["t2", { status: "suggested" }],
    ]);

    const tails = savedTaskGroupTailRowIds(
      [
        { id: "st1", kind: "saved-task", taskId: "t1" },
        { id: "st-missing", kind: "saved-task", taskId: "deleted" },
        { id: "u1", kind: "user" },
        { id: "a1", kind: "assistant", hasText: true, hasBriefing: false },
      ],
      {
        tasksLoaded: true,
        savedTaskById,
        linkedTaskCountByMessageId: new Map([["a1", 1]]),
      },
    );

    expect([...tails]).toEqual(["st1", "a1"]);
  });
});
