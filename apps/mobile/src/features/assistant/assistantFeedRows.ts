import {
  assistantPendingMessages,
  cleanAssistantUserMessageText,
  latestAssistantTaskItemIds,
  parseAssistantTaskMessage,
  type AssistantLocalMessageInput,
  type AssistantQueuedRunInput,
} from "@t3tools/client-runtime/assistant-feed";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type {
  ChatAttachment,
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2Subagent,
  OrchestrationV2UserMessageInputIntent,
} from "@t3tools/contracts";
import { splitAssistantBriefing, type AssistantBriefing } from "@t3tools/shared/assistantBriefing";
import { routinePresetFromPrompt } from "@t3tools/shared/assistantRoutines";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import {
  htmlRenderFromToolItem,
  savedAssistantTaskFromToolItem,
  sentMessageFromToolItem,
} from "@t3tools/shared/toolOutput";
import * as DateTime from "effect/DateTime";

import { scopedThreadKey } from "../../lib/scopedEntities";
import type { AssistantSubagent } from "./AssistantTaskCard";

export type AssistantFeedRow =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<ChatAttachment>;
      readonly intent: OrchestrationV2UserMessageInputIntent | undefined;
    }
  | {
      readonly kind: "routine";
      readonly id: string;
      readonly routine: "morning_brief" | "periodic_checkin" | "scheduled";
    }
  | {
      readonly kind: "task-start";
      readonly id: string;
      readonly taskId: string;
      readonly title: string;
    }
  | {
      readonly kind: "pending";
      readonly id: string;
      readonly text: string;
      readonly attachments: ReadonlyArray<ChatAttachment>;
      readonly previewUrls?: Readonly<Record<string, string>> | undefined;
      readonly status: "sending" | "queued";
      readonly held: boolean;
    }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly text: string;
      readonly briefing: AssistantBriefing | null;
      readonly streaming: boolean;
      /** When the message started, for a briefing's greeting. */
      readonly at: number | null;
    }
  | {
      readonly kind: "task";
      readonly id: string;
      readonly subagent: AssistantSubagent;
      readonly childApproval: ChildThreadApproval | null;
    }
  | {
      readonly kind: "saved-task";
      readonly id: string;
      readonly taskId: string;
      readonly title: string;
    }
  | { readonly kind: "html"; readonly id: string; readonly render: HtmlRenderReference }
  | { readonly kind: "status"; readonly id: string };

function epochMillis(value: unknown): number | null {
  if (DateTime.isDateTime(value)) return DateTime.toEpochMillis(value);
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function childKeyOf(environmentId: EnvironmentId, subagent: AssistantSubagent): string | null {
  if (subagent.remoteChild) {
    return scopedThreadKey(subagent.remoteChild.environmentId, subagent.remoteChild.threadId);
  }
  return subagent.childThreadId ? scopedThreadKey(environmentId, subagent.childThreadId) : null;
}

/** A user message as the feed shows it: task markers become a start chip or disappear. */
function userMessageText(text: string):
  | { readonly text: string; readonly start: null }
  | {
      readonly text: string;
      readonly start: { readonly taskId: string; readonly title: string };
    } {
  const marker = parseAssistantTaskMessage(text);
  if (marker === null) return { text, start: null };
  if (marker.startedTitle !== null) {
    return {
      text: marker.startedTitle,
      start: { taskId: marker.taskId, title: marker.startedTitle },
    };
  }
  return { text: marker.body.trim(), start: null };
}

/**
 * The Assistant conversation as feed rows: the turn items, live subagents (one card per target
 * thread), the working status, then the user's messages that are not in the conversation yet.
 */
export function buildAssistantFeedRows(input: {
  readonly environmentId: EnvironmentId;
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly childApprovals: ReadonlyArray<ChildThreadApproval>;
  readonly queuedRuns: ReadonlyArray<AssistantQueuedRunInput>;
  readonly local: ReadonlyArray<AssistantLocalMessageInput>;
  readonly knownMessageIds: ReadonlySet<string>;
  /** A run is in progress, so the feed ends with the live status. */
  readonly working: boolean;
}): ReadonlyArray<AssistantFeedRow> {
  const subagentById = new Map(input.subagents.map((subagent) => [subagent.id, subagent] as const));
  const approvalByChildKey = new Map<string, ChildThreadApproval>();
  for (const entry of input.childApprovals) {
    approvalByChildKey.set(
      scopedThreadKey(entry.thread.environmentId, entry.thread.threadId),
      entry,
    );
  }
  const rows: AssistantFeedRow[] = [];
  const taskItems: Array<{
    readonly id: string;
    readonly childKey: string | null;
    readonly active: boolean;
  }> = [];
  const seenSubagentIds = new Set<string>();

  const pushTask = (id: string, subagent: AssistantSubagent) => {
    const childKey = childKeyOf(input.environmentId, subagent);
    taskItems.push({ id, childKey, active: isActiveSubagentStatus(subagent.status) });
    rows.push({
      kind: "task",
      id,
      subagent,
      childApproval: childKey ? (approvalByChildKey.get(childKey) ?? null) : null,
    });
  };

  for (const projected of input.items) {
    if (projected.visibility === "synthetic") continue;
    const item = projected.item;

    if (item.type === "user_message") {
      // Delegation wakeups, compaction triggers and workflow scripts are not the user's words.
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
      const message = userMessageText(text);
      if (message.start) {
        rows.push({ kind: "task-start", id: item.id, ...message.start });
        continue;
      }
      const cleaned = cleanAssistantUserMessageText({
        text: message.text,
        attachments: item.attachments,
        context: item.context,
      });
      if (cleaned.length > 0 || item.attachments.length > 0) {
        rows.push({
          kind: "user",
          id: item.id,
          text: cleaned,
          attachments: item.attachments,
          intent: item.inputIntent,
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
        streaming: item.streaming === true,
        at: briefing ? epochMillis(item.startedAt ?? item.updatedAt) : null,
      });
      continue;
    }

    if (item.type === "subagent") {
      const live = subagentById.get(item.subagentId);
      seenSubagentIds.add(item.subagentId);
      pushTask(item.id, {
        id: item.subagentId,
        threadId: item.threadId,
        childThreadId: live?.childThreadId ?? item.childThreadId,
        model: live?.model ?? null,
        modelSelection: live?.modelSelection,
        driver: live?.driver ?? item.driver,
        providerInstanceId: live?.providerInstanceId ?? item.providerInstanceId,
        title: live?.title ?? item.title,
        prompt: live?.prompt ?? item.prompt,
        status: live?.status ?? item.status,
        progress: live?.progress ?? item.progress,
        result: live?.result ?? item.result,
        startedAt: live?.startedAt ?? item.startedAt,
        completedAt: live?.completedAt ?? item.completedAt,
        remoteChild: live?.remoteChild ?? item.remoteChild,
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
          streaming: false,
          at: null,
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

  // Live subagents not yet mirrored into the turn items.
  for (const subagent of input.subagents) {
    if (!seenSubagentIds.has(subagent.id) && isActiveSubagentStatus(subagent.status)) {
      pushTask(`subagent:${subagent.id}`, subagent);
    }
  }

  const keptTaskIds = latestAssistantTaskItemIds(taskItems);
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
  const visible = rows.filter((row) => {
    if (row.kind === "task") return keptTaskIds.has(row.id);
    if (row.kind === "saved-task") {
      return !briefingTaskIds.has(row.taskId) && latestSavedTaskRowId.get(row.taskId) === row.id;
    }
    return true;
  });

  const last = visible.at(-1);
  if (input.working && !(last?.kind === "assistant" && last.streaming)) {
    visible.push({ kind: "status", id: "assistant-live-status" });
  }

  for (const pending of assistantPendingMessages(input)) {
    const attachments = pending.attachments ?? [];
    const text = cleanAssistantUserMessageText({
      text: userMessageText(pending.text.trim()).text,
      attachments,
    });
    if (!text && attachments.length === 0) continue;
    visible.push({
      kind: "pending",
      id: `pending:${pending.key}`,
      text,
      attachments,
      ...(pending.previewUrls ? { previewUrls: pending.previewUrls } : {}),
      status: pending.status,
      held: pending.held,
    });
  }
  return visible;
}
