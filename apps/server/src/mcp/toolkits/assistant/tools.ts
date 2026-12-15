import {
  AssistantRemindersSyncState,
  AssistantTask,
  AssistantTaskId,
  AssistantTaskPriority,
  AssistantTaskResourceKind,
  AssistantTaskUpdateKind,
  EnvironmentId,
  OrchestratorMcpFailure,
  OrchestratorMcpTargetOptions,
  ProjectId,
  ProviderInstanceId,
  ProviderOptionSelectionValue,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as AssistantTaskService from "../../../assistantTasks/AssistantTaskService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ManagedProjectFolders.ManagedProjectFolders,
    AssistantTaskService.AssistantTaskService,
  ],
};

const TaskSaveTool = Tool.make("assistant_task_save", {
  ...shared,
  description:
    "Save a task you propose to the user, or change one by `id`. It shows in the Assistant's Tasks and as a reminder in the user's AgentDock list in Apple Reminders. Keep `title` to the core action only (2–6 words, <=20 Korean chars, user's language, no dates/deadlines/filler; put due dates in `dueAt` and details in `description`/`steps`). A list you pass replaces the saved one; omit a field or list to keep it. Steps keep their done state unless you set `done`. Dates are YYYY-MM-DD or ISO date-times; `noticedAt` defaults to now. Only the user marks a task done.",
  parameters: Schema.Struct({
    id: Schema.optionalKey(AssistantTaskId),
    title: TrimmedNonEmptyString.annotate({
      description:
        "Core action only (2–6 words or <=20 Korean chars, e.g. '노출도 명단 제출', 'NML 리비전 계획'). No dates or filler.",
    }),
    summary: Schema.optionalKey(TrimmedNonEmptyString),
    description: Schema.String,
    noticedAt: Schema.optionalKey(TrimmedNonEmptyString),
    dueAt: Schema.optionalKey(TrimmedNonEmptyString),
    status: Schema.optionalKey(Schema.Literals(["suggested", "started", "dismissed"])),
    priority: Schema.optionalKey(AssistantTaskPriority),
    steps: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          id: Schema.optionalKey(TrimmedNonEmptyString),
          text: TrimmedNonEmptyString,
          done: Schema.optionalKey(Schema.Boolean),
          date: Schema.optionalKey(TrimmedNonEmptyString),
        }),
      ),
    ),
    updates: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          kind: AssistantTaskUpdateKind,
          text: TrimmedNonEmptyString,
          source: Schema.optionalKey(TrimmedNonEmptyString),
          at: Schema.optionalKey(TrimmedNonEmptyString),
        }),
      ).annotate({ description: "Decisions and updates, oldest first." }),
    ),
    resources: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          kind: AssistantTaskResourceKind,
          title: TrimmedNonEmptyString,
          url: Schema.optionalKey(TrimmedNonEmptyString),
          path: Schema.optionalKey(TrimmedNonEmptyString),
          threadId: Schema.optionalKey(ThreadId),
          projectId: Schema.optionalKey(ProjectId),
        }),
      ),
    ),
    prompt: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  success: Schema.Struct({ task: AssistantTask }),
})
  .annotate(Tool.Title, "Save an Assistant task")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TaskListTool = Tool.make("assistant_task_list", {
  ...shared,
  description:
    "List the Assistant's saved tasks that are suggested or started, with the Apple Reminders sync state. `includeDone` adds done and dismissed tasks, so you don't propose them again.",
  parameters: Schema.Struct({
    includeDone: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Struct({
    tasks: Schema.Array(AssistantTask),
    reminders: AssistantRemindersSyncState,
  }),
})
  .annotate(Tool.Title, "List Assistant tasks")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const RemindersDueTool = Tool.make("assistant_reminders_due", {
  ...shared,
  description:
    "Read the user's own incomplete Apple Reminders that are overdue or due within `days` (default 7), from every list except AgentDock. When none come back, `sync` says whether Reminders is reachable.",
  parameters: Schema.Struct({
    days: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }))),
  }),
  success: Schema.Struct({
    reminders: Schema.Array(
      Schema.Struct({
        title: Schema.String,
        list: Schema.String,
        due: Schema.optional(Schema.String),
        notes: Schema.optional(Schema.String),
      }),
    ),
    sync: AssistantRemindersSyncState,
  }),
})
  .annotate(Tool.Title, "Read due reminders")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const PickModelTool = Tool.make("assistant_pick_model", {
  ...shared,
  description:
    "Show an inline model and effort picker card in Assistant chat before delegating work (`delegate_task`, `t3_thread_send`, or `t3_thread_launch`). Waits for the user to pick and returns `target` ready for `delegate_task`.",
  parameters: Schema.Struct({
    summary: TrimmedNonEmptyString.annotate({
      description: "Short one-line summary of the job to delegate.",
    }),
    recommended: Schema.optionalKey(
      Schema.Struct({
        providerInstanceId: Schema.optionalKey(ProviderInstanceId),
        model: Schema.optionalKey(TrimmedNonEmptyString),
        options: Schema.optionalKey(OrchestratorMcpTargetOptions),
      }),
    ),
    targetEnvironmentId: Schema.optionalKey(EnvironmentId),
    projectId: Schema.optionalKey(ProjectId),
  }),
  success: Schema.Struct({
    status: Schema.Literals(["picked", "cancelled", "timed_out"]),
    target: Schema.optional(
      Schema.Struct({
        providerInstanceId: ProviderInstanceId,
        model: Schema.String,
        options: Schema.optional(Schema.Record(Schema.String, ProviderOptionSelectionValue)),
      }),
    ),
  }),
})
  .annotate(Tool.Title, "Pick model and effort for delegation")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const TaskDeleteTool = Tool.make("assistant_task_delete", {
  ...shared,
  description:
    "Delete a suggested or saved Assistant task by `id`. Leave `deleteReminder` false unless the user explicitly asked to delete the linked Apple Reminder too.",
  parameters: Schema.Struct({
    id: AssistantTaskId.annotate({
      description: "Id of the task to delete, from `assistant_task_list` or `assistant_task_save`.",
    }),
    deleteReminder: Schema.optionalKey(Schema.Boolean).annotate({
      description: "Also delete the linked Apple Reminder. Defaults to false.",
    }),
  }),
  success: Schema.Struct({ id: AssistantTaskId }),
})
  .annotate(Tool.Title, "Delete an Assistant task")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const AssistantToolkit = Toolkit.make(
  TaskSaveTool,
  TaskListTool,
  TaskDeleteTool,
  RemindersDueTool,
  PickModelTool,
);
