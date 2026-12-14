import type { AssistantTask, AssistantTaskId, AssistantTaskStatus } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

export const REMINDERS_LIST_NAME = "AgentDock";

export interface ReminderStepLine {
  readonly id: string;
  /** The checklist line after its box: the step text, then ` (date)` when the step has one. */
  readonly line: string;
  readonly done: boolean;
}

/** What a task's reminder holds. EventKit has no subtasks, so steps are lines in the notes. */
export interface ReminderContent {
  readonly title: string;
  readonly notes: string;
  /** YYYY-MM-DD, or an ISO instant for a due time. */
  readonly due: string | null;
  readonly completed: boolean;
  readonly steps: ReadonlyArray<ReminderStepLine>;
}

/** What the server last wrote to a task's reminder: the base both sides' changes are measured from. */
export interface ReminderRecord extends ReminderContent {
  readonly reminderId: string;
}

/** A linked reminder as the helper read it. */
export interface ReminderSnapshot {
  readonly exists: boolean;
  /** Differs from the link when EventKit gave the reminder a new id and its marker line found it. */
  readonly reminderId?: string | undefined;
  readonly title?: string | undefined;
  readonly notes?: string | undefined;
  readonly completed?: boolean | undefined;
  readonly completionDate?: string | undefined;
  readonly due?: string | undefined;
}

export interface TaskPatch {
  readonly taskId: AssistantTaskId;
  readonly status?: AssistantTaskStatus;
  /** null clears it. */
  readonly completedAt?: string | null;
  readonly steps?: ReadonlyArray<{ readonly id: string; readonly done: boolean }>;
  readonly reminderId?: string;
  /** The user deleted the reminder: drop the link and never create another. */
  readonly unlink?: true;
}

export interface ReminderWrite {
  readonly taskId: AssistantTaskId;
  /** null creates the reminder. */
  readonly reminderId: string | null;
  readonly content: ReminderContent;
}

export interface RemindersSyncPlan {
  readonly patches: ReadonlyArray<TaskPatch>;
  readonly writes: ReadonlyArray<ReminderWrite>;
  /** Reminders that already hold their task's content; their records are stored without a write. */
  readonly records: ReadonlyArray<ReminderRecord & { readonly taskId: AssistantTaskId }>;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const OPEN_BOX = "☐";
const DONE_BOX = "☑";
const CHECKLIST_LINE = /^\s*(?:[-*]\s+)?(☐|☑|☒|✅|✔|✓|\[ \]|\[[xX]\])\s*(.*)$/u;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const comparableNotes = (notes: string) =>
  notes
    .replace(/\r\n?/g, "\n")
    .replace(/\uFE0F/g, "")
    .replace(/[ \t]+$/gm, "")
    .trim();

const reminderMarker = (taskId: string) => `AgentDock task ${taskId}`;

const isoInstant = (value: string | undefined) =>
  value === undefined
    ? undefined
    : Option.getOrUndefined(Option.map(DateTime.make(value), DateTime.formatIso));

/** The due date a reminder gets: a date stays a date, a date-time becomes an ISO instant. */
function reminderDue(dueAt: string | undefined): string | null {
  const value = dueAt?.trim();
  if (value === undefined || value === "") return null;
  return DATE_ONLY.test(value) ? value : (isoInstant(value) ?? null);
}

/** Reminders keeps due times to the minute and reports them in its own format. */
function sameDue(actual: string | null, wanted: string | null): boolean {
  if (actual === null || wanted === null) return actual === wanted;
  if (DATE_ONLY.test(wanted) || DATE_ONLY.test(actual)) return actual === wanted;
  const difference = Math.abs(Date.parse(actual) - Date.parse(wanted));
  return Number.isFinite(difference) && difference < 60_000;
}

export function renderReminder(task: AssistantTask): ReminderContent {
  const steps = task.steps.map((step) => ({
    id: step.id,
    line: oneLine(step.date === undefined ? step.text : `${step.text} (${step.date})`),
    done: step.done,
  }));
  const notes = [
    task.description.trim(),
    steps.map((step) => `${step.done ? DONE_BOX : OPEN_BOX} ${step.line}`).join("\n"),
    reminderMarker(task.id),
  ]
    .filter((section) => section.length > 0)
    .join("\n\n");
  return {
    title: oneLine(task.title),
    notes,
    due: reminderDue(task.dueAt),
    completed: task.status === "done",
    steps,
  };
}

/** Checklist lines in a reminder's notes, including boxes the user typed or ticked by hand. */
export function parseReminderSteps(
  notes: string,
): ReadonlyArray<{ readonly line: string; readonly done: boolean }> {
  const steps: Array<{ readonly line: string; readonly done: boolean }> = [];
  for (const raw of notes.replace(/\uFE0F/g, "").split(/\r\n?|\n/)) {
    const match = CHECKLIST_LINE.exec(raw);
    if (match === null) continue;
    const box = match[1]!;
    steps.push({ line: oneLine(match[2]!), done: box !== OPEN_BOX && box !== "[ ]" });
  }
  return steps;
}

export function applyTaskPatch(task: AssistantTask, patch: TaskPatch): AssistantTask {
  const { completedAt: _completedAt, ...rest } = task;
  const completedAt = patch.completedAt === undefined ? task.completedAt : patch.completedAt;
  const toggled = new Map(patch.steps?.map((step) => [step.id, step.done]));
  return {
    ...rest,
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(completedAt === null || completedAt === undefined ? {} : { completedAt }),
    steps:
      toggled.size === 0
        ? task.steps
        : task.steps.map((step) =>
            toggled.has(step.id) ? { ...step, done: toggled.get(step.id)! } : step,
          ),
  };
}

const sameContent = (left: ReminderContent, right: ReminderContent) =>
  left.title === right.title &&
  left.notes === right.notes &&
  left.due === right.due &&
  left.completed === right.completed;

const holds = (snapshot: ReminderSnapshot, content: ReminderContent) =>
  oneLine(snapshot.title ?? "") === content.title &&
  comparableNotes(snapshot.notes ?? "") === comparableNotes(content.notes) &&
  (snapshot.completed ?? false) === content.completed &&
  sameDue(snapshot.due ?? null, content.due);

/** Boxes the user ticked or cleared in Reminders since the last write, as task step changes. */
function stepToggles(
  task: AssistantTask,
  written: ReadonlyArray<ReminderStepLine>,
  current: ReadonlyArray<{ readonly line: string; readonly done: boolean }>,
) {
  const unmatched = [...written];
  const toggles: Array<{ readonly id: string; readonly done: boolean }> = [];
  for (const line of current) {
    const index = unmatched.findIndex((step) => step.line === line.line);
    if (index === -1) continue;
    const [base] = unmatched.splice(index, 1);
    if (base === undefined || base.done === line.done) continue;
    const step = task.steps.find((candidate) => candidate.id === base.id);
    if (step !== undefined && step.done !== line.done) {
      toggles.push({ id: step.id, done: line.done });
    }
  }
  return toggles;
}

/**
 * Two-way rules: Reminders wins for completion and checklist boxes it changed since the last
 * write, AgentDock wins for title, notes text and due date, and a reminder the user deleted
 * unlinks its task for good. Dismissed tasks and their reminders are left alone.
 */
export function planRemindersSync(input: {
  readonly tasks: ReadonlyArray<AssistantTask>;
  readonly records: ReadonlyMap<string, ReminderRecord>;
  readonly snapshots: ReadonlyMap<string, ReminderSnapshot>;
  readonly deleted: ReadonlySet<string>;
  readonly now: string;
}): RemindersSyncPlan {
  const patches: Array<TaskPatch> = [];
  const writes: Array<ReminderWrite> = [];
  const records: Array<ReminderRecord & { readonly taskId: AssistantTaskId }> = [];
  for (const task of input.tasks) {
    if (task.status === "dismissed") continue;
    if (task.reminder === undefined) {
      if (!input.deleted.has(task.id) && task.status !== "done") {
        writes.push({ taskId: task.id, reminderId: null, content: renderReminder(task) });
      }
      continue;
    }
    const snapshot = input.snapshots.get(task.id);
    if (snapshot === undefined) continue;
    if (!snapshot.exists) {
      patches.push({ taskId: task.id, unlink: true });
      continue;
    }
    const record = input.records.get(task.id);
    const reminderId = snapshot.reminderId ?? task.reminder.reminderId;
    let patch: TaskPatch = { taskId: task.id };
    if (record !== undefined) {
      const completed = snapshot.completed ?? record.completed;
      if (completed !== record.completed && completed !== (task.status === "done")) {
        patch = completed
          ? {
              ...patch,
              status: "done",
              completedAt: isoInstant(snapshot.completionDate) ?? input.now,
            }
          : {
              ...patch,
              status: task.threadId === undefined ? "suggested" : "started",
              completedAt: null,
            };
      }
      const toggles = stepToggles(task, record.steps, parseReminderSteps(snapshot.notes ?? ""));
      if (toggles.length > 0) patch = { ...patch, steps: toggles };
    }
    if (reminderId !== task.reminder.reminderId) patch = { ...patch, reminderId };
    if (Object.keys(patch).length > 1) patches.push(patch);

    const content = renderReminder(applyTaskPatch(task, patch));
    if (holds(snapshot, content)) {
      if (
        record === undefined ||
        record.reminderId !== reminderId ||
        !sameContent(record, content)
      ) {
        records.push({ taskId: task.id, reminderId, ...content });
      }
    } else if (record === undefined || !sameContent(record, content)) {
      writes.push({ taskId: task.id, reminderId, content });
    } else if (record.reminderId !== reminderId) {
      records.push({ ...record, taskId: task.id, reminderId });
    }
  }
  return { patches, writes, records };
}
