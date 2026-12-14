import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  ForwardCompatibleArray,
  IsoDateTime,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderOptionSelection } from "./model.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const AssistantTaskId = TrimmedNonEmptyString.pipe(Schema.brand("AssistantTaskId"));
export type AssistantTaskId = typeof AssistantTaskId.Type;

/**
 * suggested: the Assistant proposed it and the user has not started it.
 * started: the user (or the Assistant on their behalf) started it.
 */
export const AssistantTaskStatus = Schema.Literals(["suggested", "started", "done", "dismissed"]);
export type AssistantTaskStatus = typeof AssistantTaskStatus.Type;

export const AssistantTaskPriority = Schema.Literals(["important", "suggested"]);
export type AssistantTaskPriority = typeof AssistantTaskPriority.Type;

export const AssistantTaskStep = Schema.Struct({
  id: TrimmedNonEmptyString,
  text: TrimmedNonEmptyString,
  done: Schema.Boolean,
  /** YYYY-MM-DD or an ISO date-time the step is tied to. Clients offer it as a calendar event. */
  date: Schema.optional(TrimmedNonEmptyString),
});
export type AssistantTaskStep = typeof AssistantTaskStep.Type;

export const AssistantTaskUpdateKind = Schema.Literals([
  "mail",
  "calendar",
  "thread",
  "reminder",
  "decision",
  "note",
]);
export type AssistantTaskUpdateKind = typeof AssistantTaskUpdateKind.Type;

/** One entry in the task's "Decisions and updates" timeline. */
export const AssistantTaskUpdate = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: AssistantTaskUpdateKind,
  text: TrimmedNonEmptyString,
  /** Where it came from, shown after the text, such as "Dept office" or "Sent". */
  source: Schema.optional(TrimmedNonEmptyString),
  at: IsoDateTime,
});
export type AssistantTaskUpdate = typeof AssistantTaskUpdate.Type;

export const AssistantTaskResourceKind = Schema.Literals([
  "email",
  "event",
  "file",
  "thread",
  "link",
  "reminder",
]);
export type AssistantTaskResourceKind = typeof AssistantTaskResourceKind.Type;

export const AssistantTaskResource = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: AssistantTaskResourceKind,
  title: TrimmedNonEmptyString,
  /** A web link, such as a Gmail message or a Google Calendar event. */
  url: Schema.optional(TrimmedNonEmptyString),
  /** An absolute file path on the Assistant's host. */
  path: Schema.optional(TrimmedNonEmptyString),
  threadId: Schema.optional(ThreadId),
  projectId: Schema.optional(ProjectId),
});
export type AssistantTaskResource = typeof AssistantTaskResource.Type;

/** Server-managed link to the Apple Reminders item that mirrors the task. */
export const AssistantTaskReminderLink = Schema.Struct({
  reminderId: TrimmedNonEmptyString,
  syncedAt: IsoDateTime,
});
export type AssistantTaskReminderLink = typeof AssistantTaskReminderLink.Type;

export const AssistantTask = Schema.Struct({
  id: AssistantTaskId,
  title: TrimmedNonEmptyString,
  /** The one-line reason shown under the title in the briefing. */
  summary: Schema.optional(TrimmedNonEmptyString),
  description: Schema.String,
  status: AssistantTaskStatus,
  priority: Schema.optional(AssistantTaskPriority),
  /** When the Assistant noticed the need, such as the time of the email that raised it. */
  noticedAt: IsoDateTime,
  /** YYYY-MM-DD or an ISO date-time. Becomes the reminder's due date. */
  dueAt: Schema.optional(TrimmedNonEmptyString),
  steps: ForwardCompatibleArray(AssistantTaskStep),
  updates: ForwardCompatibleArray(AssistantTaskUpdate),
  resources: ForwardCompatibleArray(AssistantTaskResource),
  /** The message the Assistant receives when the user starts the task. */
  prompt: Schema.optional(TrimmedNonEmptyString),
  /** The Assistant conversation the task was started in. */
  threadId: Schema.optional(ThreadId),
  /** The Assistant message id the user saved this task from, if added from chat. */
  sourceMessageId: Schema.optional(TrimmedNonEmptyString),
  reminder: Schema.optional(AssistantTaskReminderLink),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  completedAt: Schema.optional(IsoDateTime),
});
export type AssistantTask = typeof AssistantTask.Type;

export const AssistantRemindersSyncStatus = Schema.Literals([
  /** This server does not run the Assistant, or is not a Mac. */
  "unavailable",
  /** Waiting for the first sync, or for the macOS permission prompt to be answered. */
  "pending",
  "ok",
  "permission_denied",
  "error",
]);
export type AssistantRemindersSyncStatus = typeof AssistantRemindersSyncStatus.Type;

export const AssistantRemindersSyncState = Schema.Struct({
  status: AssistantRemindersSyncStatus,
  /** The Reminders list tasks are written to. */
  listName: TrimmedNonEmptyString,
  message: Schema.optional(Schema.String),
  lastSyncedAt: Schema.optional(IsoDateTime),
});
export type AssistantRemindersSyncState = typeof AssistantRemindersSyncState.Type;

export const AssistantModelPickId = TrimmedNonEmptyString.pipe(
  Schema.brand("AssistantModelPickId"),
);
export type AssistantModelPickId = typeof AssistantModelPickId.Type;

export const AssistantModelPickRecommended = Schema.Struct({
  providerInstanceId: Schema.optional(ProviderInstanceId),
  model: Schema.optional(TrimmedNonEmptyString),
  options: Schema.optional(Schema.Array(ProviderOptionSelection)),
});
export type AssistantModelPickRecommended = typeof AssistantModelPickRecommended.Type;

/** Pending inline model & effort picker requested by the Assistant before delegating work. */
export const AssistantModelPickRequest = Schema.Struct({
  id: AssistantModelPickId,
  threadId: ThreadId,
  summary: TrimmedNonEmptyString,
  recommended: Schema.optional(AssistantModelPickRecommended),
  /** Optional target environment when delegating to a linked machine. */
  targetEnvironmentId: Schema.optional(EnvironmentId),
  /** Optional target project so project-level provider overrides are applied. */
  projectId: Schema.optional(ProjectId),
  createdAt: IsoDateTime,
});
export type AssistantModelPickRequest = typeof AssistantModelPickRequest.Type;

export const AssistantModelPickAnswerInput = Schema.Struct({
  id: AssistantModelPickId,
  decision: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("pick"),
      providerInstanceId: ProviderInstanceId,
      model: TrimmedNonEmptyString,
      options: Schema.optional(Schema.Array(ProviderOptionSelection)),
    }),
    Schema.Struct({
      type: Schema.Literal("cancel"),
    }),
  ]),
});
export type AssistantModelPickAnswerInput = typeof AssistantModelPickAnswerInput.Type;

export const AssistantModelPickAnswerResult = Schema.Struct({
  accepted: Schema.Boolean,
});
export type AssistantModelPickAnswerResult = typeof AssistantModelPickAnswerResult.Type;

export const AssistantTaskListInput = Schema.Struct({});
export type AssistantTaskListInput = typeof AssistantTaskListInput.Type;

export const AssistantTaskListResult = Schema.Struct({
  tasks: ForwardCompatibleArray(AssistantTask),
  reminders: AssistantRemindersSyncState,
  pendingModelPicks: Schema.optional(ForwardCompatibleArray(AssistantModelPickRequest)),
});
export type AssistantTaskListResult = typeof AssistantTaskListResult.Type;

/** A task the user adds themselves, such as from a conversation message or the Tasks view. */
export const AssistantTaskCreateInput = Schema.Struct({
  title: TrimmedNonEmptyString,
  summary: Schema.optional(TrimmedNonEmptyString),
  description: Schema.optional(Schema.String),
  status: Schema.optional(AssistantTaskStatus),
  priority: Schema.optional(AssistantTaskPriority),
  dueAt: Schema.optional(TrimmedNonEmptyString),
  steps: Schema.optional(
    Schema.Array(
      Schema.Struct({
        text: TrimmedNonEmptyString,
        date: Schema.optional(TrimmedNonEmptyString),
      }),
    ),
  ),
  updates: Schema.optional(
    Schema.Array(
      Schema.Struct({
        kind: AssistantTaskUpdateKind,
        text: TrimmedNonEmptyString,
        source: Schema.optional(TrimmedNonEmptyString),
      }),
    ),
  ),
  prompt: Schema.optional(TrimmedNonEmptyString),
  threadId: Schema.optional(ThreadId),
  sourceMessageId: Schema.optional(TrimmedNonEmptyString),
});
export type AssistantTaskCreateInput = typeof AssistantTaskCreateInput.Type;

export const AssistantTaskUpdateInput = Schema.Struct({
  id: AssistantTaskId,
  status: Schema.optional(AssistantTaskStatus),
  step: Schema.optional(Schema.Struct({ id: TrimmedNonEmptyString, done: Schema.Boolean })),
  threadId: Schema.optional(ThreadId),
});
export type AssistantTaskUpdateInput = typeof AssistantTaskUpdateInput.Type;

export const AssistantTaskDeleteInput = Schema.Struct({
  id: AssistantTaskId,
  /** Also delete the mirrored Apple Reminders item. Clients ask the user first. */
  deleteReminder: Schema.Boolean,
});
export type AssistantTaskDeleteInput = typeof AssistantTaskDeleteInput.Type;

export const AssistantTaskMutationResult = Schema.Struct({
  task: AssistantTask,
});
export type AssistantTaskMutationResult = typeof AssistantTaskMutationResult.Type;

export const AssistantTaskDeleteResult = Schema.Struct({
  id: AssistantTaskId,
});
export type AssistantTaskDeleteResult = typeof AssistantTaskDeleteResult.Type;

export const AssistantRemindersSyncInput = Schema.Struct({});
export type AssistantRemindersSyncInput = typeof AssistantRemindersSyncInput.Type;

export const AssistantTaskTitleSuggestItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
});
export type AssistantTaskTitleSuggestItem = typeof AssistantTaskTitleSuggestItem.Type;

export const AssistantTaskSuggestTitlesInput = Schema.Struct({
  items: Schema.Array(AssistantTaskTitleSuggestItem),
});
export type AssistantTaskSuggestTitlesInput = typeof AssistantTaskSuggestTitlesInput.Type;

export const AssistantTaskSuggestTitlesResult = Schema.Struct({
  titles: Schema.Record(Schema.String, TrimmedNonEmptyString),
});
export type AssistantTaskSuggestTitlesResult = typeof AssistantTaskSuggestTitlesResult.Type;

export class AssistantTaskError extends Schema.TaggedError<AssistantTaskError>()(
  "AssistantTaskError",
  {
    message: Schema.String,
    taskId: Schema.optional(AssistantTaskId),
    cause: Schema.optional(Schema.Defect()),
  },
) {}
