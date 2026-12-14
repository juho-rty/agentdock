export type AssistantPendingMessageStatus = "sending" | "queued";

export interface AssistantPendingMessage {
  /** The server message id, or the local id of a message the server has not accepted yet. */
  readonly key: string;
  readonly text: string;
  readonly status: AssistantPendingMessageStatus;
  /** The queue is held, such as after the user stopped the Assistant. */
  readonly held: boolean;
}

export interface AssistantQueuedRunInput {
  readonly messageId: string;
  readonly text: string;
  readonly run: { readonly queueHeld?: boolean | undefined };
}

export interface AssistantLocalMessageInput {
  readonly key: string;
  /** Set once the client knows the id the server will store the message under. */
  readonly messageId: string | null;
  readonly text: string;
}

/**
 * The user's messages that are not in the conversation yet, in the order they will be read:
 * runs the server has queued (from any device), then messages this client is still sending.
 * Once the server knows a message its state decides: a delivered or steered message is a
 * normal turn item, a queued one is a queued run, and a cancelled one disappears.
 */
export function assistantPendingMessages(input: {
  readonly queuedRuns: ReadonlyArray<AssistantQueuedRunInput>;
  readonly local: ReadonlyArray<AssistantLocalMessageInput>;
  readonly knownMessageIds: ReadonlySet<string>;
}): ReadonlyArray<AssistantPendingMessage> {
  const pending: AssistantPendingMessage[] = input.queuedRuns.map((queued) => ({
    key: queued.messageId,
    text: queued.text,
    status: "queued",
    held: queued.run.queueHeld === true,
  }));
  const seen = new Set(pending.map((message) => message.key));
  for (const message of input.local) {
    if (message.messageId !== null) {
      if (input.knownMessageIds.has(message.messageId) || seen.has(message.messageId)) continue;
      seen.add(message.messageId);
    }
    pending.push({ key: message.key, text: message.text, status: "sending", held: false });
  }
  return pending;
}

/**
 * Which subagent cards the Assistant chat shows. Repeated runs in the same thread, such as
 * several messages the Assistant sent to one thread, collapse into the newest card.
 */
export function latestAssistantTaskItemIds(
  items: ReadonlyArray<{ readonly id: string; readonly childKey: string | null }>,
): ReadonlySet<string> {
  const latestByChild = new Map<string, string>();
  const kept = new Set<string>();
  for (const item of items) {
    if (item.childKey === null) {
      kept.add(item.id);
      continue;
    }
    latestByChild.set(item.childKey, item.id);
  }
  for (const id of latestByChild.values()) kept.add(id);
  return kept;
}

const TASK_MARKER = /^\[agentdock-task:([^\]\s]+)\]\s*/;
const START_LINE = /^Start the task "([\s\S]*?)"\.(?:\n|$)/;

/** The message that starts a saved Assistant task. The server's Assistant instructions read the marker. */
export function assistantTaskStartMessage(task: {
  readonly id: string;
  readonly title: string;
  readonly prompt?: string | undefined;
}): string {
  const head = `[agentdock-task:${task.id}] Start the task "${task.title}".`;
  return task.prompt ? `${head}\n\n${task.prompt}` : head;
}

export function assistantTaskCalendarMessage(
  task: { readonly id: string },
  step: { readonly text: string; readonly date: string },
): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a request to the Assistant, not UI copy
  return `[agentdock-task:${task.id}] Add "${step.text}" on ${step.date} to my Google Calendar.`;
}

/** Reads a task marker off a user message so the feed can hide it or show a start chip. */
export function parseAssistantTaskMessage(text: string): {
  readonly taskId: string;
  readonly body: string;
  readonly startedTitle: string | null;
} | null {
  const marker = TASK_MARKER.exec(text);
  if (!marker) return null;
  const body = text.slice(marker[0].length);
  const start = START_LINE.exec(body);
  return { taskId: marker[1]!, body, startedTitle: start ? start[1]! : null };
}

export interface AssistantConversationThreadCandidate {
  readonly id: string;
  readonly createdBy?: string | undefined;
  readonly source?: { readonly createdBy?: string | undefined } | undefined;
  readonly updatedAt: string;
  readonly deletedAt: unknown;
  readonly archivedAt: unknown;
  readonly lineage: {
    readonly relationshipToParent: string | null;
    readonly sideChat?: boolean | undefined;
  };
}

export interface AssistantScheduledRoutineBinding {
  readonly threadId: string | null;
  readonly threadMode?: "new_thread" | "continue" | "fresh_session" | undefined;
}

/**
 * True for threads inside the Assistant project created by an agent/automation rather than
 * by the user (e.g. a dedicated background mail-triage cron thread).
 */
export function isAssistantBackgroundThread(thread: {
  readonly createdBy?: string | undefined;
  readonly source?: { readonly createdBy?: string | undefined } | undefined;
}): boolean {
  const createdBy = thread.createdBy ?? thread.source?.createdBy;
  return createdBy !== undefined && createdBy !== "user";
}

/**
 * Picks eligible Assistant conversation threads, newest first, preferring the user's primary
 * conversation over background scheduled-task worker threads (agent-created or bound to
 * `fresh_session` routines) so periodic background jobs never hijack the Assistant view.
 */
export function selectAssistantConversationThreads<T extends AssistantConversationThreadCandidate>(
  threads: ReadonlyArray<T>,
  routines: ReadonlyArray<AssistantScheduledRoutineBinding> = [],
): ReadonlyArray<T> {
  const eligible = threads
    .filter(
      (thread) =>
        thread.deletedAt === null &&
        thread.archivedAt === null &&
        thread.lineage.relationshipToParent !== "subagent" &&
        thread.lineage.sideChat !== true,
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (eligible.length <= 1) return eligible;

  const freshSessionThreadIds = new Set<string>();
  for (const routine of routines) {
    if (routine.threadId !== null && routine.threadMode === "fresh_session") {
      freshSessionThreadIds.add(routine.threadId);
    }
  }

  const primaryUser = eligible.filter(
    (thread) => !isAssistantBackgroundThread(thread) && !freshSessionThreadIds.has(thread.id),
  );
  if (primaryUser.length > 0) return primaryUser;

  const userThreads = eligible.filter((thread) => !isAssistantBackgroundThread(thread));
  if (userThreads.length > 0) return userThreads;

  const nonFresh = eligible.filter((thread) => !freshSessionThreadIds.has(thread.id));
  if (nonFresh.length > 0) return nonFresh;

  return eligible;
}
