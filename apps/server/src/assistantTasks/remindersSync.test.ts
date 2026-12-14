import { assert, describe, it } from "@effect/vitest";
import { AssistantTaskId, ThreadId, type AssistantTask } from "@t3tools/contracts";

import {
  parseReminderSteps,
  planRemindersSync,
  renderReminder,
  type ReminderRecord,
  type ReminderSnapshot,
} from "./remindersSync.ts";

const NOW = "2026-12-14T09:00:00.000Z";
const TASK_ID = AssistantTaskId.make("t1");

const makeTask = (overrides: Partial<AssistantTask> = {}): AssistantTask => ({
  id: TASK_ID,
  title: "Renew passport",
  description: "The passport expires in March.",
  status: "started",
  noticedAt: "2026-12-10T08:00:00.000Z",
  dueAt: "2026-12-22",
  steps: [
    { id: "s1", text: "Book appointment", done: false, date: "2026-12-20" },
    { id: "s2", text: "Bring photos", done: false },
  ],
  updates: [],
  resources: [],
  threadId: ThreadId.make("thread:passport"),
  reminder: { reminderId: "r1", syncedAt: NOW },
  createdAt: "2026-12-10T08:00:00.000Z",
  updatedAt: "2026-12-10T08:00:00.000Z",
  ...overrides,
});

const recordOf = (task: AssistantTask, reminderId = "r1"): ReminderRecord => ({
  reminderId,
  ...renderReminder(task),
});

/** The reminder exactly as the server last wrote it, with the user's edits on top. */
const snapshotOf = (
  task: AssistantTask,
  edits: Partial<ReminderSnapshot> = {},
): ReminderSnapshot => {
  const content = renderReminder(task);
  return {
    exists: true,
    reminderId: "r1",
    title: content.title,
    notes: content.notes,
    completed: content.completed,
    ...(content.due === null ? {} : { due: content.due }),
    ...edits,
  };
};

const plan = (input: {
  readonly tasks: ReadonlyArray<AssistantTask>;
  readonly records?: ReadonlyArray<[string, ReminderRecord]>;
  readonly snapshots?: ReadonlyArray<[string, ReminderSnapshot]>;
  readonly deleted?: ReadonlyArray<string>;
}) =>
  planRemindersSync({
    tasks: input.tasks,
    records: new Map(input.records),
    snapshots: new Map(input.snapshots),
    deleted: new Set(input.deleted),
    now: NOW,
  });

describe("renderReminder", () => {
  it("writes the description, a checklist and the task marker last", () => {
    const content = renderReminder(
      makeTask({ steps: [{ id: "s1", text: "Book appointment", done: true, date: "2026-12-20" }] }),
    );
    assert.strictEqual(content.title, "Renew passport");
    assert.strictEqual(
      content.notes,
      "The passport expires in March.\n\n☑ Book appointment (2026-12-20)\n\nAgentDock task t1",
    );
    assert.strictEqual(content.due, "2026-12-22");
    assert.isFalse(content.completed);
  });

  it("keeps date-only due dates and turns date-times into instants", () => {
    assert.strictEqual(renderReminder(makeTask({ dueAt: "2026-12-22" })).due, "2026-12-22");
    assert.strictEqual(
      renderReminder(makeTask({ dueAt: "2026-12-22T18:30:00+09:00" })).due,
      "2026-12-22T09:30:00.000Z",
    );
    const { dueAt: _dueAt, ...undated } = makeTask();
    assert.isNull(renderReminder(undated).due);
  });

  it("round trips checklist lines through the notes", () => {
    const task = makeTask({
      steps: [
        { id: "s1", text: "Book appointment", done: true, date: "2026-12-20" },
        { id: "s2", text: "Bring photos", done: false },
      ],
    });
    assert.deepStrictEqual(parseReminderSteps(renderReminder(task).notes), [
      { line: "Book appointment (2026-12-20)", done: true },
      { line: "Bring photos", done: false },
    ]);
  });

  it("reads boxes the user typed by hand", () => {
    assert.deepStrictEqual(parseReminderSteps("Intro\n- [x] Call\n[ ] Pay\n✅ Mail\nplain line"), [
      { line: "Call", done: true },
      { line: "Pay", done: false },
      { line: "Mail", done: true },
    ]);
  });
});

describe("planRemindersSync", () => {
  it("creates a reminder for a new task", () => {
    const { reminder: _reminder, ...task } = makeTask({ status: "suggested" });
    const result = plan({ tasks: [task] });
    assert.deepStrictEqual(result.writes, [
      { taskId: TASK_ID, reminderId: null, content: renderReminder(task) },
    ]);
    assert.deepStrictEqual(result.patches, []);
  });

  it("does not create reminders for dismissed, done or user-deleted tasks", () => {
    const { reminder: _reminder, ...task } = makeTask();
    const result = plan({
      tasks: [
        { ...task, id: AssistantTaskId.make("dismissed"), status: "dismissed" },
        { ...task, id: AssistantTaskId.make("done"), status: "done" },
        { ...task, id: AssistantTaskId.make("deleted") },
      ],
      deleted: ["deleted"],
    });
    assert.deepStrictEqual(result, { patches: [], writes: [], records: [] });
  });

  it("does nothing when neither side changed", () => {
    const task = makeTask();
    const result = plan({
      tasks: [task],
      records: [[TASK_ID, recordOf(task)]],
      snapshots: [[TASK_ID, snapshotOf(task)]],
    });
    assert.deepStrictEqual(result, { patches: [], writes: [], records: [] });
  });

  it("updates the reminder when the task changed since the last write", () => {
    const before = makeTask();
    const after = makeTask({ title: "Renew passport and visa", dueAt: "2026-12-23" });
    const result = plan({
      tasks: [after],
      records: [[TASK_ID, recordOf(before)]],
      snapshots: [[TASK_ID, snapshotOf(before)]],
    });
    assert.deepStrictEqual(result.writes, [
      { taskId: TASK_ID, reminderId: "r1", content: renderReminder(after) },
    ]);
    assert.deepStrictEqual(result.patches, []);
  });

  it("marks the task done when the user completes the reminder", () => {
    const task = makeTask();
    const result = plan({
      tasks: [task],
      records: [[TASK_ID, recordOf(task)]],
      snapshots: [
        [TASK_ID, snapshotOf(task, { completed: true, completionDate: "2026-12-13T20:00:00Z" })],
      ],
    });
    assert.deepStrictEqual(result.patches, [
      { taskId: TASK_ID, status: "done", completedAt: "2026-12-13T20:00:00.000Z" },
    ]);
    assert.deepStrictEqual(result.writes, []);
    assert.deepStrictEqual(
      result.records.map((record) => record.completed),
      [true],
    );
  });

  it("reopens the task as started, or suggested when it never started", () => {
    const started = makeTask({ status: "done", completedAt: NOW });
    const { threadId: _threadId, ...neverStarted } = started;
    for (const [task, status] of [
      [started, "started"],
      [neverStarted, "suggested"],
    ] as const) {
      const result = plan({
        tasks: [task],
        records: [[TASK_ID, recordOf(task)]],
        snapshots: [[TASK_ID, snapshotOf(task, { completed: false })]],
      });
      assert.deepStrictEqual(result.patches, [{ taskId: TASK_ID, status, completedAt: null }]);
      assert.deepStrictEqual(result.writes, []);
    }
  });

  it("toggles a step the user ticked in Reminders", () => {
    const task = makeTask();
    const ticked = renderReminder(task).notes.replace("☐ Bring photos", "☑ Bring photos");
    const result = plan({
      tasks: [task],
      records: [[TASK_ID, recordOf(task)]],
      snapshots: [[TASK_ID, snapshotOf(task, { notes: ticked })]],
    });
    assert.deepStrictEqual(result.patches, [
      { taskId: TASK_ID, steps: [{ id: "s2", done: true }] },
    ]);
    assert.deepStrictEqual(result.writes, []);
    assert.strictEqual(result.records[0]?.notes, ticked);
  });

  it("unlinks a task whose reminder the user deleted and never recreates it", () => {
    const task = makeTask();
    const result = plan({
      tasks: [task],
      records: [[TASK_ID, recordOf(task)]],
      snapshots: [[TASK_ID, { exists: false }]],
    });
    assert.deepStrictEqual(result, {
      patches: [{ taskId: TASK_ID, unlink: true }],
      writes: [],
      records: [],
    });
  });

  it("leaves the reminder of a dismissed task alone", () => {
    const task = makeTask({ status: "dismissed", title: "Changed" });
    const result = plan({
      tasks: [task],
      records: [[TASK_ID, recordOf(makeTask())]],
      snapshots: [[TASK_ID, snapshotOf(makeTask(), { completed: true })]],
    });
    assert.deepStrictEqual(result, { patches: [], writes: [], records: [] });
  });

  it("keeps the user's own title edit until the task changes", () => {
    const task = makeTask();
    const result = plan({
      tasks: [task],
      records: [[TASK_ID, recordOf(task)]],
      snapshots: [[TASK_ID, snapshotOf(task, { title: "Passport!!" })]],
    });
    assert.deepStrictEqual(result, { patches: [], writes: [], records: [] });
  });

  it("lets Reminders win completion and steps while AgentDock wins title and notes", () => {
    const before = makeTask();
    const after = makeTask({
      title: "Renew passport and visa",
      description: "Both expire in March.",
      steps: [
        { id: "s1", text: "Book an appointment online", done: false, date: "2026-12-20" },
        { id: "s2", text: "Bring photos", done: false },
      ],
    });
    const userNotes = renderReminder(before)
      .notes.replace("☐ Book appointment", "☑ Book appointment")
      .replace("The passport expires in March.", "My own words");
    const result = plan({
      tasks: [after],
      records: [[TASK_ID, recordOf(before)]],
      snapshots: [
        [
          TASK_ID,
          snapshotOf(before, {
            title: "My title",
            notes: userNotes,
            completed: true,
            completionDate: "2026-12-13T20:00:00Z",
          }),
        ],
      ],
    });
    assert.deepStrictEqual(result.patches, [
      {
        taskId: TASK_ID,
        status: "done",
        completedAt: "2026-12-13T20:00:00.000Z",
        steps: [{ id: "s1", done: true }],
      },
    ]);
    const written = result.writes[0]?.content;
    assert.strictEqual(written?.title, "Renew passport and visa");
    assert.isTrue(written?.completed);
    assert.strictEqual(
      written?.notes,
      "Both expire in March.\n\n☑ Book an appointment online (2026-12-20)\n☐ Bring photos\n\nAgentDock task t1",
    );
  });

  it("follows a reminder EventKit gave a new id", () => {
    const task = makeTask();
    const result = plan({
      tasks: [task],
      records: [[TASK_ID, recordOf(task)]],
      snapshots: [[TASK_ID, snapshotOf(task, { reminderId: "r2" })]],
    });
    assert.deepStrictEqual(result.patches, [{ taskId: TASK_ID, reminderId: "r2" }]);
    assert.deepStrictEqual(result.writes, []);
    assert.deepStrictEqual(
      result.records.map((record) => record.reminderId),
      ["r2"],
    );
  });
});
