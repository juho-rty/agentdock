import {
  assistantTaskStartMessage,
  cleanAssistantUserMessageText,
  latestAssistantTaskItemIds,
  parseAssistantTaskMessage,
  type AssistantPendingMessage,
} from "@t3tools/client-runtime/assistant-feed";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type {
  AssistantTask,
  AssistantTaskResource,
  AssistantTaskStep,
  AssistantTaskUpdate,
  ChatAttachment,
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2RemoteTaskChild,
  OrchestrationV2Subagent,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import {
  splitAssistantBriefing,
  type AssistantBriefing,
  type AssistantBriefingSuggestion,
} from "@t3tools/shared/assistantBriefing";
import { routinePresetFromPrompt } from "@t3tools/shared/assistantRoutines";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { htmlRenderReferencesEqual } from "@t3tools/shared/htmlRender";
import {
  htmlRenderFromToolItem,
  savedAssistantTaskFromToolItem,
  sentMessageFromToolItem,
} from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";

export type AssistantViewTab = "chat" | "tasks";

export type AssistantSubagentSummary = Pick<
  OrchestrationV2Subagent,
  | "id"
  | "threadId"
  | "childThreadId"
  | "model"
  | "modelSelection"
  | "driver"
  | "providerInstanceId"
  | "title"
  | "prompt"
  | "status"
  | "progress"
  | "result"
  | "startedAt"
  | "completedAt"
  | "remoteChild"
>;

export interface WebAssistantTaskEntry {
  readonly subagent: AssistantSubagentSummary;
  readonly childApproval: ChildThreadApproval | null;
  readonly isActive: boolean;
  readonly needsAttention: boolean;
  readonly targetProjectName: string | null;
  readonly targetEnvironmentLabel: string | null;
  readonly targetThreadRef: ScopedThreadRef | null;
}

export type AssistantRoutineKind = "morning_brief" | "periodic_checkin" | "scheduled";

export type AssistantFeedRow =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<ChatAttachment>;
      /** Delivered into the running turn, as the regular chat's "Steer" marker shows. */
      readonly steer: boolean;
    }
  | { readonly kind: "routine"; readonly id: string; readonly routine: AssistantRoutineKind }
  | {
      readonly kind: "task-start";
      readonly id: string;
      readonly taskId: string;
      readonly title: string;
    }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly text: string;
      readonly briefing: AssistantBriefing | null;
      /** When the message was written, for its briefing's greeting. */
      readonly at: number | null;
      readonly streaming: boolean;
    }
  | { readonly kind: "task"; readonly id: string; readonly entry: WebAssistantTaskEntry }
  | {
      readonly kind: "saved-task";
      readonly id: string;
      readonly taskId: string;
      readonly title: string;
    }
  | { readonly kind: "html"; readonly id: string; readonly render: HtmlRenderReference }
  | {
      readonly kind: "pending";
      readonly id: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<ChatAttachment>;
      readonly previewUrls?: Readonly<Record<string, string>> | undefined;
      readonly status: AssistantPendingMessage["status"];
      readonly held: boolean;
    };

/** One card per target thread: the remote thread's key, or the local child thread's. */
function assistantTaskChildKey(
  task: {
    readonly remoteChild?:
      | Pick<OrchestrationV2RemoteTaskChild, "environmentId" | "threadId">
      | undefined;
    readonly childThreadId: ThreadId | null;
  },
  environmentId: EnvironmentId | null,
): string | null {
  if (task.remoteChild) {
    return scopedThreadKey(
      scopeThreadRef(task.remoteChild.environmentId, task.remoteChild.threadId),
    );
  }
  return task.childThreadId && environmentId
    ? scopedThreadKey(scopeThreadRef(environmentId, task.childThreadId))
    : null;
}

function epochMillis(value: DateTime.Utc | null): number | null {
  return value === null ? null : DateTime.toEpochMillis(value);
}

/** Text a user message shows: a task marker is the app's, not the user's words. */
function userMessageText(text: string): string {
  const task = parseAssistantTaskMessage(text);
  if (!task) return text;
  return task.startedTitle === null ? task.body : (task.body.split("\n")[0] ?? task.body);
}

/** The Assistant chat's rows: the conversation, then what the user sent that is not in it yet. */
export function buildAssistantFeedRows(input: {
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly environmentId: EnvironmentId | null;
  readonly taskByChildKey: ReadonlyMap<string, WebAssistantTaskEntry>;
  readonly pending: ReadonlyArray<AssistantPendingMessage>;
}): ReadonlyArray<AssistantFeedRow> {
  const { environmentId } = input;
  const keptTaskItemIds = latestAssistantTaskItemIds(
    input.items.flatMap((projected) => {
      if (projected.visibility === "synthetic" || projected.item.type !== "subagent") return [];
      const childKey = assistantTaskChildKey(projected.item, environmentId);
      const known =
        (childKey ? input.taskByChildKey.get(childKey) : undefined) ??
        input.taskByChildKey.get(projected.item.subagentId);
      return [
        {
          id: projected.item.id,
          childKey,
          active: known ? known.isActive : isActiveSubagentStatus(projected.item.status),
        },
      ];
    }),
  );
  const rows: AssistantFeedRow[] = [];

  for (const projected of input.items) {
    if (projected.visibility === "synthetic") continue;
    const item = projected.item;

    if (item.type === "user_message") {
      if (item.senderThreadId || item.linkedSender || item.idleCompaction || item.workflowScript) {
        continue;
      }
      const text = item.text.trim();
      const preset = routinePresetFromPrompt(text);
      if (preset) {
        rows.push({ kind: "routine", id: item.id, routine: preset.id });
        continue;
      }
      if (item.scheduledTaskId) {
        rows.push({ kind: "routine", id: item.id, routine: "scheduled" });
        continue;
      }
      const task = parseAssistantTaskMessage(text);
      if (task?.startedTitle != null) {
        rows.push({
          kind: "task-start",
          id: item.id,
          taskId: task.taskId,
          title: task.startedTitle,
        });
        continue;
      }
      const shown = cleanAssistantUserMessageText({
        text: task ? task.body.trim() : text,
        attachments: item.attachments,
        context: item.context,
      });
      if (shown.length > 0 || item.attachments.length > 0) {
        rows.push({
          kind: "user",
          id: item.id,
          text: shown,
          attachments: item.attachments,
          steer: item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer",
        });
      }
      continue;
    }

    if (item.type === "assistant_message") {
      if (item.phase === "commentary") continue;
      const { text, briefing } = splitAssistantBriefing(item.text.trim());
      if (!text && !briefing) continue;
      rows.push({
        kind: "assistant",
        id: item.id,
        text,
        briefing,
        at: epochMillis(item.startedAt) ?? epochMillis(item.updatedAt),
        streaming: item.streaming === true,
      });
      continue;
    }

    if (item.type === "subagent") {
      if (!keptTaskItemIds.has(item.id)) continue;
      const childKey = assistantTaskChildKey(item, environmentId);
      const known =
        (childKey ? input.taskByChildKey.get(childKey) : undefined) ??
        input.taskByChildKey.get(item.subagentId);
      if (known) {
        rows.push({ kind: "task", id: item.id, entry: known });
        continue;
      }
      rows.push({
        kind: "task",
        id: item.id,
        entry: {
          subagent: {
            id: item.subagentId,
            threadId: item.threadId,
            childThreadId: item.childThreadId,
            model: null,
            driver: item.driver,
            providerInstanceId: item.providerInstanceId,
            title: item.title,
            prompt: item.prompt,
            status: item.status,
            progress: item.progress,
            result: item.result,
            startedAt: item.startedAt,
            completedAt: item.completedAt,
            remoteChild: item.remoteChild,
          },
          childApproval: null,
          isActive: isActiveSubagentStatus(item.status),
          needsAttention: false,
          targetProjectName: null,
          targetEnvironmentLabel: item.remoteChild?.label ?? null,
          targetThreadRef: item.remoteChild
            ? scopeThreadRef(item.remoteChild.environmentId, item.remoteChild.threadId)
            : item.childThreadId && environmentId
              ? scopeThreadRef(environmentId, item.childThreadId)
              : null,
        },
      });
      continue;
    }

    if (item.type === "dynamic_tool") {
      const sent = sentMessageFromToolItem(item)?.trim();
      if (sent) {
        rows.push({
          kind: "assistant",
          id: `${item.id}:sent`,
          text: sent,
          briefing: null,
          at: epochMillis(item.startedAt) ?? epochMillis(item.updatedAt),
          streaming: false,
        });
      }
      const savedTask = savedAssistantTaskFromToolItem(item);
      if (savedTask) {
        rows.push({
          kind: "saved-task",
          id: `${item.id}:saved-task`,
          taskId: savedTask.id,
          title: savedTask.title,
        });
      }
      const render = htmlRenderFromToolItem(item);
      if (render) rows.push({ kind: "html", id: `${item.id}:html`, render });
    }
  }

  // Deduplicate saved-task rows: keep the latest row per taskId, and skip tasks already
  // surfaced inside a briefing card in the feed so a briefing never shows the same task twice.
  const briefingTaskIds = new Set<string>();
  const latestSavedTaskRowId = new Map<string, string>();
  for (const row of rows) {
    if (row.kind === "assistant" && row.briefing) {
      for (const suggestion of row.briefing.suggestions) {
        if (suggestion.taskId) briefingTaskIds.add(suggestion.taskId);
      }
    } else if (row.kind === "saved-task") {
      latestSavedTaskRowId.set(row.taskId, row.id);
    }
  }
  const visibleRows = rows.filter(
    (row) =>
      row.kind !== "saved-task" ||
      (!briefingTaskIds.has(row.taskId) && latestSavedTaskRowId.get(row.taskId) === row.id),
  );

  for (const message of input.pending) {
    const attachments = message.attachments ?? [];
    const cleaned = cleanAssistantUserMessageText({
      text: userMessageText(message.text),
      attachments,
    });
    if (!cleaned && attachments.length === 0) continue;
    visibleRows.push({
      kind: "pending",
      id: `pending:${message.key}`,
      text: cleaned,
      attachments,
      ...(message.previewUrls ? { previewUrls: message.previewUrls } : {}),
      status: message.status,
      held: message.held,
    });
  }
  return visibleRows;
}

export const ASSISTANT_FEED_INITIAL_WINDOW = 40;
export const ASSISTANT_FEED_WINDOW_STEP = 40;

export interface StableAssistantFeedRowsState {
  readonly rows: ReadonlyArray<AssistantFeedRow>;
  readonly byId: ReadonlyMap<string, AssistantFeedRow>;
}

function sameChatAttachments(
  left: ReadonlyArray<ChatAttachment>,
  right: ReadonlyArray<ChatAttachment>,
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a !== b &&
      (a.id !== b.id ||
        a.type !== b.type ||
        a.name !== b.name ||
        a.mimeType !== b.mimeType ||
        a.sizeBytes !== b.sizeBytes ||
        ("source" in a ? a.source : undefined) !== ("source" in b ? b.source : undefined))
    ) {
      return false;
    }
  }
  return true;
}

function sameStringRecord(
  left: Readonly<Record<string, string>> | undefined,
  right: Readonly<Record<string, string>> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => left[key] === right[key]);
}

function sameBriefing(left: AssistantBriefing | null, right: AssistantBriefing | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (
    left.name !== right.name ||
    left.summary !== right.summary ||
    left.suggestions.length !== right.suggestions.length
  ) {
    return false;
  }
  for (let i = 0; i < left.suggestions.length; i++) {
    const a = left.suggestions[i]!;
    const b = right.suggestions[i]!;
    if (
      a !== b &&
      (a.kind !== b.kind ||
        a.title !== b.title ||
        a.detail !== b.detail ||
        a.prompt !== b.prompt ||
        a.taskId !== b.taskId)
    ) {
      return false;
    }
  }
  return true;
}

function sameThreadRef(left: ScopedThreadRef | null, right: ScopedThreadRef | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.environmentId === right.environmentId && left.threadId === right.threadId;
}

function sameChildApproval(
  left: ChildThreadApproval | null,
  right: ChildThreadApproval | null,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.thread.environmentId === right.thread.environmentId &&
    left.thread.threadId === right.thread.threadId &&
    left.approval.requestId === right.approval.requestId &&
    left.approval.requestKind === right.approval.requestKind &&
    left.approval.detail === right.approval.detail &&
    left.approval.responseCapability === right.approval.responseCapability
  );
}

function sameSubagentSummary(
  left: AssistantSubagentSummary,
  right: AssistantSubagentSummary,
): boolean {
  if (left === right) return true;
  return (
    left.id === right.id &&
    left.status === right.status &&
    left.title === right.title &&
    left.prompt === right.prompt &&
    left.progress === right.progress &&
    left.result === right.result &&
    left.model === right.model &&
    left.driver === right.driver &&
    left.providerInstanceId === right.providerInstanceId &&
    left.childThreadId === right.childThreadId &&
    left.remoteChild?.environmentId === right.remoteChild?.environmentId &&
    left.remoteChild?.threadId === right.remoteChild?.threadId &&
    left.remoteChild?.label === right.remoteChild?.label &&
    String(left.startedAt ?? "") === String(right.startedAt ?? "") &&
    String(left.completedAt ?? "") === String(right.completedAt ?? "")
  );
}

function assistantFeedRowsEqual(left: AssistantFeedRow, right: AssistantFeedRow): boolean {
  if (left === right) return true;
  if (left.kind !== right.kind || left.id !== right.id) return false;
  switch (left.kind) {
    case "routine":
      return right.kind === "routine" && left.routine === right.routine;
    case "task-start":
      return (
        right.kind === "task-start" && left.taskId === right.taskId && left.title === right.title
      );
    case "saved-task":
      return (
        right.kind === "saved-task" && left.taskId === right.taskId && left.title === right.title
      );
    case "user":
      return (
        right.kind === "user" &&
        left.text === right.text &&
        left.steer === right.steer &&
        sameChatAttachments(left.attachments, right.attachments)
      );
    case "pending":
      return (
        right.kind === "pending" &&
        left.text === right.text &&
        left.status === right.status &&
        left.held === right.held &&
        sameChatAttachments(left.attachments, right.attachments) &&
        sameStringRecord(left.previewUrls, right.previewUrls)
      );
    case "assistant":
      return (
        right.kind === "assistant" &&
        left.text === right.text &&
        left.at === right.at &&
        left.streaming === right.streaming &&
        sameBriefing(left.briefing, right.briefing)
      );
    case "task": {
      if (right.kind !== "task") return false;
      const a = left.entry;
      const b = right.entry;
      return (
        a === b ||
        (a.isActive === b.isActive &&
          a.needsAttention === b.needsAttention &&
          a.targetProjectName === b.targetProjectName &&
          a.targetEnvironmentLabel === b.targetEnvironmentLabel &&
          sameThreadRef(a.targetThreadRef, b.targetThreadRef) &&
          sameChildApproval(a.childApproval, b.childApproval) &&
          sameSubagentSummary(a.subagent, b.subagent))
      );
    }
    case "html":
      return right.kind === "html" && htmlRenderReferencesEqual(left.render, right.render);
  }
}

/** Reuses unchanged row objects across renders so memoized feed rows bail out cleanly. */
export function stabilizeAssistantFeedRows(
  nextRows: ReadonlyArray<AssistantFeedRow>,
  previous: StableAssistantFeedRowsState,
): StableAssistantFeedRowsState {
  const byId = new Map<string, AssistantFeedRow>();
  const rows: AssistantFeedRow[] = new Array(nextRows.length);
  for (let i = 0; i < nextRows.length; i++) {
    const candidate = nextRows[i]!;
    const prev = previous.byId.get(candidate.id);
    const stable = prev && assistantFeedRowsEqual(prev, candidate) ? prev : candidate;
    rows[i] = stable;
    byId.set(stable.id, stable);
  }
  if (
    rows.length === previous.rows.length &&
    rows.every((row, index) => row === previous.rows[index])
  ) {
    return previous;
  }
  return { rows, byId };
}

export interface AssistantBriefingAt {
  readonly briefing: AssistantBriefing;
  readonly at: number | null;
}

/** The briefings the feed shows, newest first. */
export function assistantFeedBriefings(
  rows: ReadonlyArray<AssistantFeedRow>,
): ReadonlyArray<AssistantBriefingAt> {
  const briefings: AssistantBriefingAt[] = [];
  for (const row of rows) {
    if (row.kind === "assistant" && row.briefing) {
      briefings.unshift({ briefing: row.briefing, at: row.at });
    }
  }
  return briefings;
}

export interface AssistantTaskSearch {
  readonly task?: string | undefined;
  readonly suggestion?: string | undefined;
}

export function validateAssistantSearch(raw: Record<string, unknown>): AssistantTaskSearch {
  return {
    ...(typeof raw.task === "string" && raw.task.trim()
      ? { task: raw.task.trim().slice(0, 200) }
      : {}),
    ...(typeof raw.suggestion === "string" && raw.suggestion.trim()
      ? { suggestion: raw.suggestion.trim().slice(0, 300) }
      : {}),
  };
}

/** Where a briefing suggestion's title leads: its saved task, else a view of the suggestion. */
export function assistantSuggestionSearch(
  suggestion: Pick<AssistantBriefingSuggestion, "taskId" | "title">,
): AssistantTaskSearch {
  return suggestion.taskId ? { task: suggestion.taskId } : { suggestion: suggestion.title };
}

export interface AssistantTaskDetail {
  /** The saved task, or null for a suggestion that has none. */
  readonly task: AssistantTask | null;
  readonly title: string;
  readonly description: string;
  readonly noticedAt: string | null;
  readonly done: boolean;
  readonly started: boolean;
  readonly steps: ReadonlyArray<AssistantTaskStep>;
  readonly updates: ReadonlyArray<AssistantTaskUpdate>;
  readonly resources: ReadonlyArray<AssistantTaskResource>;
  /** What "Start task" sends the Assistant. */
  readonly startMessage: string;
}

export function assistantTaskDetailFromTask(task: AssistantTask): AssistantTaskDetail {
  return {
    task,
    title: task.title,
    description: task.description.trim() || task.summary || "",
    noticedAt: task.noticedAt,
    done: task.status === "done",
    started: task.status === "started",
    steps: task.steps,
    updates: task.updates,
    resources: task.resources,
    startMessage: assistantTaskStartMessage(task),
  };
}

function suggestionDetail(
  suggestion: AssistantBriefingSuggestion,
  at: number | null,
): AssistantTaskDetail {
  return {
    task: null,
    title: suggestion.title,
    description: suggestion.detail,
    noticedAt: at === null ? null : new Date(at).toISOString(),
    done: false,
    started: false,
    steps: [],
    updates: [],
    resources: [],
    startMessage: suggestion.prompt,
  };
}

/** The task detail page for the URL: a saved task, or a briefing suggestion without one. */
export function resolveAssistantTaskDetail(input: {
  readonly search: AssistantTaskSearch;
  readonly tasks: ReadonlyArray<AssistantTask>;
  readonly briefings: ReadonlyArray<AssistantBriefingAt>;
}): AssistantTaskDetail | null {
  const { task: taskId, suggestion: title } = input.search;
  const matches = (suggestion: AssistantBriefingSuggestion) =>
    taskId !== undefined ? suggestion.taskId === taskId : suggestion.title === title;
  if (taskId !== undefined) {
    const saved = input.tasks.find((task) => task.id === taskId);
    if (saved) return assistantTaskDetailFromTask(saved);
  } else if (title === undefined) {
    return null;
  }
  for (const { briefing, at } of input.briefings) {
    const suggestion = briefing.suggestions.find(matches);
    if (suggestion) return suggestionDetail(suggestion, at);
  }
  return null;
}

const DONE_TODOS_SHOWN = 10;

/** The Tasks view's To-dos: open tasks, newest first, then the latest done ones. */
export function groupAssistantTodos(tasks: ReadonlyArray<AssistantTask>): {
  readonly open: ReadonlyArray<AssistantTask>;
  readonly done: ReadonlyArray<AssistantTask>;
} {
  const open = tasks
    .filter((task) => task.status === "suggested" || task.status === "started")
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const done = tasks
    .filter((task) => task.status === "done")
    .toSorted((a, b) => (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt))
    .slice(0, DONE_TODOS_SHOWN);
  return { open, done };
}

/** The id of the newest Assistant message, so voice mode reads only what comes after it. */
export function latestAssistantRowId(rows: ReadonlyArray<AssistantFeedRow>): string | null {
  return rows.findLast((row) => row.kind === "assistant")?.id ?? null;
}

/** The Assistant's finished reply after `afterRowId`, as text to read aloud. */
export function assistantReplyAfter(
  rows: ReadonlyArray<AssistantFeedRow>,
  afterRowId: string | null,
): { readonly id: string; readonly text: string } | null {
  const start = afterRowId === null ? 0 : rows.findIndex((row) => row.id === afterRowId) + 1;
  if (afterRowId !== null && start === 0) return null;
  const replies = rows
    .slice(start)
    .filter(
      (row): row is Extract<AssistantFeedRow, { kind: "assistant" }> => row.kind === "assistant",
    );
  const last = replies.at(-1);
  if (!last || replies.some((row) => row.streaming)) return null;
  const text = replies
    .map((row) => [row.text, row.briefing?.summary ?? ""].filter(Boolean).join("\n\n"))
    .join("\n\n");
  return { id: last.id, text: assistantSpeechText(text) };
}

/** Markdown as plain sentences for speech synthesis. */
export function assistantSpeechText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .split("\n")
    .map((line) =>
      line
        .replace(/^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/, "")
        .replace(/^[ \t]*\|?[ \t]*:?-{3,}.*$/, "")
        .replace(/^[ \t]*\|(.*?)\|?[ \t]*$/, "$1")
        .replace(/[ \t]*\|[ \t]*/g, ", ")
        .replace(/(^|\W)(\*\*|__|\*|_|~~)(?=\S)([^*_~]+?)\2(?!\w)/g, "$1$3")
        .replace(/[ \t]+/g, " ")
        .trim(),
    )
    .filter((line) => line.length > 0)
    .join("\n");
}

/** A voice for the reply's script; replies are often in another language than the app. */
export function assistantSpeechLang(text: string, fallback: string): string {
  if (/[가-힣]/.test(text)) return "ko-KR";
  if (/[぀-ヿ]/.test(text)) return "ja-JP";
  if (/[一-鿿]/.test(text)) return "zh-CN";
  if (/[Ѐ-ӿ]/.test(text)) return "ru-RU";
  return fallback;
}

/**
 * Voice mode: listen, send what was said, wait for the Assistant, read its reply aloud,
 * then listen again. `turn` changes each time listening starts over.
 */
export type AssistantVoiceState =
  | { readonly phase: "off" }
  | { readonly phase: "listening"; readonly turn: number }
  | { readonly phase: "sending"; readonly turn: number }
  | {
      readonly phase: "waiting";
      readonly turn: number;
      /** The newest Assistant message when the user spoke; the reply comes after it. */
      readonly after: string | null;
      /** The Assistant has started on the message, so a quiet thread means it finished. */
      readonly sawBusy: boolean;
    }
  | {
      readonly phase: "speaking";
      readonly turn: number;
      readonly replyId: string;
      readonly text: string;
    };

/** The state voice mode moves to for what the feed shows now, or `voice` unchanged. */
export function advanceAssistantVoice(
  voice: AssistantVoiceState,
  input: {
    readonly rows: ReadonlyArray<AssistantFeedRow>;
    readonly busy: boolean;
    /** An approval or question pauses the run until the user answers it. */
    readonly waitingOnUser: boolean;
    readonly canSpeak: boolean;
    readonly captureFailed: boolean;
  },
): AssistantVoiceState {
  if (input.captureFailed && (voice.phase === "listening" || voice.phase === "sending")) {
    return { phase: "off" };
  }
  if (voice.phase !== "waiting") return voice;
  if (input.busy && !voice.sawBusy) return { ...voice, sawBusy: true };
  if (!voice.sawBusy) return voice;
  const reply = assistantReplyAfter(input.rows, voice.after);
  // While the run is paused on the user, read what led up to it so they can answer by voice.
  if (input.busy && !(input.waitingOnUser && reply)) return voice;
  return reply && reply.text && input.canSpeak
    ? { phase: "speaking", turn: voice.turn, replyId: reply.id, text: reply.text }
    : { phase: "listening", turn: voice.turn + 1 };
}

const SPEECH_CHUNK_CHARS = 220;

/** Sentences grouped into utterances short enough that browsers read each one to the end. */
export function assistantSpeechChunks(text: string): ReadonlyArray<string> {
  const sentences = text.match(/[^.!?。！？\n]+(?:[.!?。！？]+|\n|$)/g) ?? [text];
  const chunks: string[] = [];
  let current = "";
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (current && current.length + sentence.length + 1 > SPEECH_CHUNK_CHARS) {
      chunks.push(current);
      current = "";
    }
    current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) chunks.push(current);
  return chunks;
}
