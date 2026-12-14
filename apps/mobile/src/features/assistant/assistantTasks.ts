import { assistantTaskStartMessage } from "@t3tools/client-runtime/assistant-feed";
import type {
  AssistantTask,
  AssistantTaskResource,
  AssistantTaskStep,
  AssistantTaskUpdate,
} from "@t3tools/contracts";
import type { AssistantBriefingSuggestion } from "@t3tools/shared/assistantBriefing";

/** What the task detail page shows: a saved task, or a briefing suggestion not saved as one. */
export type AssistantTaskTarget =
  | { readonly kind: "task"; readonly taskId: string; readonly title: string | null }
  | { readonly kind: "suggestion"; readonly suggestion: AssistantBriefingSuggestion };

export interface AssistantTaskDetail {
  /** Null for an unsaved suggestion, which has no done state, steps or delete. */
  readonly task: AssistantTask | null;
  readonly title: string;
  readonly description: string;
  readonly noticedAt: string | null;
  readonly done: boolean;
  readonly steps: ReadonlyArray<AssistantTaskStep>;
  readonly updates: ReadonlyArray<AssistantTaskUpdate>;
  readonly resources: ReadonlyArray<AssistantTaskResource>;
  /** The bottom button; null hides it. */
  readonly action: "start" | "open-chat" | null;
  /** What Start task sends the Assistant. */
  readonly startMessage: string | null;
}

const NO_STEPS: ReadonlyArray<AssistantTaskStep> = [];
const NO_UPDATES: ReadonlyArray<AssistantTaskUpdate> = [];
const NO_RESOURCES: ReadonlyArray<AssistantTaskResource> = [];

export function assistantTaskDetail(
  target: AssistantTaskTarget,
  tasks: ReadonlyArray<AssistantTask>,
): AssistantTaskDetail {
  const taskId = target.kind === "task" ? target.taskId : target.suggestion.taskId;
  const task = taskId === null ? undefined : tasks.find((candidate) => candidate.id === taskId);
  if (task) {
    return {
      task,
      title: task.title,
      description: task.description.trim() || task.summary || "",
      noticedAt: task.noticedAt,
      done: task.status === "done",
      steps: task.steps,
      updates: task.updates,
      resources: task.resources,
      action: task.status === "done" ? null : task.status === "started" ? "open-chat" : "start",
      startMessage: assistantTaskStartMessage(task),
    };
  }
  const empty = {
    task: null,
    noticedAt: null,
    done: false,
    steps: NO_STEPS,
    updates: NO_UPDATES,
    resources: NO_RESOURCES,
  };
  if (target.kind === "suggestion") {
    const { suggestion } = target;
    return {
      ...empty,
      title: suggestion.title,
      description: suggestion.detail,
      action: "start",
      startMessage: suggestion.prompt,
    };
  }
  // A start chip whose task is gone or not loaded: the conversation is all there is to open.
  return {
    ...empty,
    title: target.title ?? "",
    description: "",
    action: "open-chat",
    startMessage: null,
  };
}

function timestamp(value: string | undefined): number {
  return value === undefined ? 0 : Date.parse(value) || 0;
}

const DONE_SHOWN = 10;

/** The Tasks view's to-dos: open tasks, newest activity first, then the latest done ones. */
export function assistantTodoGroups(tasks: ReadonlyArray<AssistantTask>): {
  readonly open: ReadonlyArray<AssistantTask>;
  readonly done: ReadonlyArray<AssistantTask>;
} {
  const open = tasks
    .filter((task) => task.status === "suggested" || task.status === "started")
    .sort((a, b) => timestamp(b.updatedAt) - timestamp(a.updatedAt));
  const done = tasks
    .filter((task) => task.status === "done")
    .sort(
      (a, b) => timestamp(b.completedAt ?? b.updatedAt) - timestamp(a.completedAt ?? a.updatedAt),
    )
    .slice(0, DONE_SHOWN);
  return { open, done };
}

/** The status a reopened task goes back to. */
export function reopenedAssistantTaskStatus(task: AssistantTask): "started" | "suggested" {
  return task.threadId === undefined ? "suggested" : "started";
}

/** Groups non-dismissed user-created tasks by the Assistant message id they came from. */
export function assistantTasksBySourceMessage(
  tasks: ReadonlyArray<AssistantTask>,
): ReadonlyMap<string, ReadonlyArray<AssistantTask>> {
  const byMessage = new Map<string, Array<AssistantTask>>();
  for (const task of tasks) {
    if (!task.sourceMessageId || task.status === "dismissed") continue;
    const list = byMessage.get(task.sourceMessageId);
    if (list) list.push(task);
    else byMessage.set(task.sourceMessageId, [task]);
  }
  return byMessage;
}

/** A host file name for an image that could not load, from its Markdown destination. */
export function markdownImageFileName(href: string): string {
  const path = href.split(/[?#]/, 1)[0] ?? href;
  const name = path.split(/[\\/]/).findLast((part) => part.length > 0) ?? path;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
