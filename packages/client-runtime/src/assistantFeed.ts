import type {
  ChatAttachment,
  ComposerContextId,
  OrchestrationMessageContext,
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2RunStatus,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { resolveUserMessagePresentation } from "./userMessage.ts";

export type AssistantPendingMessageStatus = "sending" | "queued";

export interface AssistantPendingMessage {
  /** The server message id, or the local id of a message the server has not accepted yet. */
  readonly key: string;
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly previewUrls?: Readonly<Record<string, string>> | undefined;
  readonly status: AssistantPendingMessageStatus;
  /** The queue is held, such as after the user stopped the Assistant. */
  readonly held: boolean;
}

export interface AssistantQueuedRunInput {
  readonly messageId: string;
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly run: { readonly queueHeld?: boolean | undefined };
}

export interface AssistantLocalMessageInput {
  readonly key: string;
  /** Set once the client knows the id the server will store the message under. */
  readonly messageId: string | null;
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly previewUrls?: Readonly<Record<string, string>> | undefined;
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
    ...(queued.attachments && queued.attachments.length > 0
      ? { attachments: queued.attachments }
      : {}),
    status: "queued",
    held: queued.run.queueHeld === true,
  }));
  const seen = new Set(pending.map((message) => message.key));
  for (const message of input.local) {
    if (message.messageId !== null) {
      if (input.knownMessageIds.has(message.messageId) || seen.has(message.messageId)) continue;
      seen.add(message.messageId);
    }
    pending.push({
      key: message.key,
      text: message.text,
      ...(message.attachments && message.attachments.length > 0
        ? { attachments: message.attachments }
        : {}),
      ...(message.previewUrls ? { previewUrls: message.previewUrls } : {}),
      status: "sending",
      held: false,
    });
  }
  return pending;
}

/**
 * Which subagent cards the Assistant chat shows. Repeated runs in the same thread collapse
 * into one card, always preferring an active run over a superseded/cancelled sibling.
 */
export function latestAssistantTaskItemIds(
  items: ReadonlyArray<{
    readonly id: string;
    readonly childKey: string | null;
    readonly active?: boolean | undefined;
  }>,
): ReadonlySet<string> {
  const latestByChild = new Map<string, { readonly id: string; readonly active: boolean }>();
  const kept = new Set<string>();
  for (const item of items) {
    if (item.childKey === null) {
      kept.add(item.id);
      continue;
    }
    const active = item.active === true;
    const previous = latestByChild.get(item.childKey);
    if (previous === undefined || active || !previous.active) {
      latestByChild.set(item.childKey, { id: item.id, active });
    }
  }
  for (const entry of latestByChild.values()) kept.add(entry.id);
  return kept;
}

const T3_CONTEXT_BLOCK = /\s*<t3_context\b[\s\S]*?<\/t3_context>\s*/g;
const PROVIDER_ATTACHMENT_MARKER = /\[(Image|File):\s*[^;\r\n]+;\s*ref=([a-z0-9_-]{1,128})\]/gi;
const PROVIDER_ATTACHMENT_PATH_LINE =
  /^\[Attached (?:image|file) "[\s\S]*?" is (?:saved at|unavailable):[^\r\n]*\]$/gm;
const PROVIDER_CAPTURE_TRUNCATED_LINE =
  /^\[Optional captured-window context was truncated to fit the prompt budget\. Attachments are listed above\.\]$/gm;

/**
 * Strips raw `<t3_context>`, inline attachment chip tokens, bootstrap attachment prompts, and
 * server-injected `[Attached image ...]` path notices so user bubbles show clean prose beside
 * rendered attachment thumbnails.
 */
export function cleanAssistantUserMessageText(input: {
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly context?: OrchestrationMessageContext | undefined;
}): string {
  const presented = resolveUserMessagePresentation({ role: "user", text: input.text }).text;
  const attachmentIds = new Set((input.attachments ?? []).map((attachment) => attachment.id));
  const attachedContextIds = new Set(
    (input.context?.records ?? [])
      .filter(
        (record) =>
          (record.kind === "image" || record.kind === "file") &&
          "attachmentId" in record &&
          (attachmentIds.size === 0 || attachmentIds.has(record.attachmentId)),
      )
      .map((record) => record.contextId),
  );
  const withoutChips = replaceComposerContextReferences(presented, (reference) => {
    if (attachedContextIds.has(reference.contextId)) return "";
    if ((reference.kind === "image" || reference.kind === "file") && attachmentIds.size > 0) {
      return "";
    }
    return reference.label;
  }).replace(PROVIDER_ATTACHMENT_MARKER, (fullMatch, _kind, refId: string) =>
    attachedContextIds.has(refId as ComposerContextId) || attachmentIds.size > 0 ? "" : fullMatch,
  );
  return withoutChips
    .replace(T3_CONTEXT_BLOCK, "\n\n")
    .replace(PROVIDER_ATTACHMENT_PATH_LINE, "")
    .replace(PROVIDER_CAPTURE_TRUNCATED_LINE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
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

export function isAssistantRunActiveStatus(
  status: OrchestrationV2RunStatus | string | null | undefined,
): boolean {
  return (
    status === "queued" ||
    status === "preparing" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

/**
 * True when an idle-like Assistant run is only parked waiting on background subagents/tasks
 * that hold completion, matching `shellRuntime`'s `parkAtIdle`.
 */
export function isAssistantThreadParkedOnBackgroundWork(source: {
  readonly status: string;
  readonly pendingBackgroundTasks?:
    | ReadonlyArray<Pick<OrchestrationV2PendingBackgroundTask, "kind" | "awaited">>
    | undefined;
}): boolean {
  return (
    backgroundWorkHoldsCompletion(source.pendingBackgroundTasks ?? []) && source.status !== "failed"
  );
}

/**
 * Whether an Assistant or child thread shell represents actively running work.
 * Matches `shellRuntime` so parked background-wait shells stop reporting as busy.
 */
export function isAssistantShellActive(shell: {
  readonly source: {
    readonly activityRunStatus?: OrchestrationV2RunStatus | null | undefined;
    readonly status: string;
    readonly pendingBackgroundTasks?:
      | ReadonlyArray<Pick<OrchestrationV2PendingBackgroundTask, "kind" | "awaited">>
      | undefined;
  };
}): boolean {
  if (isAssistantThreadParkedOnBackgroundWork(shell.source)) return false;
  if (shell.source.activityRunStatus !== undefined) {
    return (
      isAssistantRunActiveStatus(shell.source.activityRunStatus) || shell.source.status === "queued"
    );
  }
  return isAssistantRunActiveStatus(shell.source.status);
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

interface AssistantBackgroundTask {
  readonly needsAttention: boolean;
  readonly isActive: boolean;
  readonly subagent: { readonly startedAt: DateTime.Utc | null };
}

export function compareAssistantBackgroundTasks(
  a: AssistantBackgroundTask,
  b: AssistantBackgroundTask,
): number {
  if (a.needsAttention !== b.needsAttention) return a.needsAttention ? -1 : 1;
  if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
  const startA = a.subagent.startedAt;
  const startB = b.subagent.startedAt;
  if (startA === startB) return 0;
  if (!startA) return 1;
  if (!startB) return -1;
  return DateTime.toEpochMillis(startB) - DateTime.toEpochMillis(startA);
}

export type AssistantTaskSourceBadgeKind =
  | "email"
  | "calendar"
  | "thread"
  | "reminder"
  | "file"
  | "link"
  | "task";

export type AssistantTasksFilterMode = "all" | "important" | "suggested" | "done";

export interface AssistantDuetTaskLike {
  readonly id: string;
  readonly title: string;
  readonly summary?: string | undefined;
  readonly description: string;
  readonly status: string;
  readonly priority?: "important" | "suggested" | undefined;
  readonly dueAt?: string | undefined;
  readonly steps: ReadonlyArray<{ readonly text: string }>;
  readonly updates: ReadonlyArray<{ readonly kind: string }>;
  readonly resources: ReadonlyArray<{ readonly kind: string }>;
  readonly updatedAt: string;
  readonly completedAt?: string | undefined;
}

/** Picks the primary source icon shown beside a task row in the Claude Duet Tasks list. */
export function assistantTaskSourceKind(
  task: Pick<AssistantDuetTaskLike, "resources" | "updates">,
): AssistantTaskSourceBadgeKind {
  const resourceKind = task.resources[0]?.kind;
  if (resourceKind === "email") return "email";
  if (resourceKind === "event") return "calendar";
  if (resourceKind === "thread") return "thread";
  if (resourceKind === "reminder") return "reminder";
  if (resourceKind === "file") return "file";
  if (resourceKind === "link") return "link";

  const updateKind = task.updates[0]?.kind;
  if (updateKind === "mail") return "email";
  if (updateKind === "calendar") return "calendar";
  if (updateKind === "thread") return "thread";
  if (updateKind === "reminder") return "reminder";
  return "task";
}

function parseDueAtEpochMs(dueAt: string | undefined): number | null {
  if (!dueAt) return null;
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueAt.trim());
  if (plain) {
    return Date.UTC(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3]), 23, 59, 59);
  }
  const parsed = Date.parse(dueAt);
  return Number.isNaN(parsed) ? null : parsed;
}

const IMPORTANT_DUE_WINDOW_MS = 48 * 60 * 60 * 1000;

/**
 * Classifies an open Assistant task as "Important" vs "Suggested" for the Duet Tasks view:
 * explicit `priority === "important"`, already started, or due within 48 hours / overdue.
 */
function isImportantAssistantTask(
  task: Pick<AssistantDuetTaskLike, "status" | "priority" | "dueAt">,
  nowMs: number,
): boolean {
  if (task.priority === "important") return true;
  if (task.priority === "suggested") return false;
  if (task.status === "started") return true;
  const dueMs = parseDueAtEpochMs(task.dueAt);
  return dueMs !== null && dueMs - nowMs <= IMPORTANT_DUE_WINDOW_MS;
}

function newestTasksFirst<T extends AssistantDuetTaskLike>(tasks: T[], limit = tasks.length): T[] {
  if (tasks.length < 2) return tasks.slice(0, limit);
  return tasks
    .map((task) => ({
      task,
      timestamp:
        Date.parse(
          task.status === "done" ? (task.completedAt ?? task.updatedAt) : task.updatedAt,
        ) || 0,
    }))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit)
    .map(({ task }) => task);
}

function matchesTaskQuery(task: AssistantDuetTaskLike, query: string): boolean {
  if (!query) return true;
  if (task.title.toLowerCase().includes(query)) return true;
  if (task.summary?.toLowerCase().includes(query)) return true;
  if (task.description.toLowerCase().includes(query)) return true;
  return task.steps.some((step) => step.text.toLowerCase().includes(query));
}

/**
 * Groups Assistant tasks into Claude Duet's `Important`, `Suggested`, and `Done` sections,
 * applying search and filter controls identically on mobile and web.
 */
export function groupAssistantTasksForDuetView<T extends AssistantDuetTaskLike>(input: {
  readonly tasks: ReadonlyArray<T>;
  readonly query?: string | undefined;
  readonly filter?: AssistantTasksFilterMode | undefined;
  readonly nowMs: number;
  readonly doneLimit?: number | undefined;
}): {
  readonly important: ReadonlyArray<T>;
  readonly suggested: ReadonlyArray<T>;
  readonly done: ReadonlyArray<T>;
} {
  const query = (input.query ?? "").trim().toLowerCase();
  const filter = input.filter ?? "all";
  const doneLimit = input.doneLimit ?? 15;

  const important: T[] = [];
  const suggested: T[] = [];
  const done: T[] = [];
  for (const task of input.tasks) {
    if (task.status === "done") {
      if ((filter === "all" || filter === "done") && matchesTaskQuery(task, query)) done.push(task);
      continue;
    }
    if (filter === "done" || (task.status !== "suggested" && task.status !== "started")) continue;
    const group = isImportantAssistantTask(task, input.nowMs) ? "important" : "suggested";
    if (filter !== "all" && filter !== group) continue;
    if (matchesTaskQuery(task, query)) (group === "important" ? important : suggested).push(task);
  }
  return {
    important: newestTasksFirst(important),
    suggested: newestTasksFirst(suggested),
    done: newestTasksFirst(done, doneLimit),
  };
}

export interface AssistantSavedTaskGroupCandidateRow {
  readonly id: string;
  readonly kind: string;
  readonly taskId?: string | undefined;
  readonly hasText?: boolean | undefined;
  readonly hasBriefing?: boolean | undefined;
}

/**
 * Row IDs that finish a consecutive run of visible saved-task cards in the Assistant chat feed,
 * so "View all tasks" renders once at the end of each single card or multi-card bundle.
 */
export function savedTaskGroupTailRowIds(
  rows: ReadonlyArray<AssistantSavedTaskGroupCandidateRow>,
  options: {
    readonly tasksLoaded: boolean;
    readonly savedTaskById: ReadonlyMap<string, { readonly status: string }>;
    readonly linkedTaskCountByMessageId: ReadonlyMap<string, number>;
  },
): ReadonlySet<string> {
  const isVisibleSavedTaskRow = (row: AssistantSavedTaskGroupCandidateRow): boolean => {
    if (row.kind !== "saved-task" || !row.taskId) return false;
    const live = options.savedTaskById.get(row.taskId);
    return !(live?.status === "dismissed" || (options.tasksLoaded && !live));
  };

  const linkedCount = (row: AssistantSavedTaskGroupCandidateRow): number =>
    row.kind === "assistant" ? (options.linkedTaskCountByMessageId.get(row.id) ?? 0) : 0;

  const isInvisibleRow = (row: AssistantSavedTaskGroupCandidateRow): boolean =>
    (row.kind === "saved-task" && !isVisibleSavedTaskRow(row)) ||
    (row.kind === "assistant" && !row.hasText && !row.hasBriefing && linkedCount(row) === 0);

  const nextRenderedRowAfter = (startIndex: number): AssistantSavedTaskGroupCandidateRow | null => {
    for (let index = startIndex + 1; index < rows.length; index++) {
      const candidate = rows[index]!;
      if (!isInvisibleRow(candidate)) return candidate;
    }
    return null;
  };

  const continuesSavedTaskBundle = (row: AssistantSavedTaskGroupCandidateRow | null): boolean => {
    if (row === null) return false;
    if (isVisibleSavedTaskRow(row)) return true;
    return row.kind === "assistant" && !row.hasText && linkedCount(row) > 0;
  };

  const tailIds = new Set<string>();
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]!;
    if (isVisibleSavedTaskRow(row)) {
      if (!continuesSavedTaskBundle(nextRenderedRowAfter(index))) {
        tailIds.add(row.id);
      }
      continue;
    }
    if (linkedCount(row) > 0) {
      if (row.hasBriefing || !continuesSavedTaskBundle(nextRenderedRowAfter(index))) {
        tailIds.add(row.id);
      }
    }
  }
  return tailIds;
}
