import {
  AssistantRemindersSyncState,
  AssistantTask,
  AssistantTaskId,
  AssistantTaskResourceKind,
  AssistantTaskUpdateKind,
  OrchestratorMcpFailure,
  ProjectId,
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
    "Save a task you propose to the user, or change one by `id`. It shows in the Assistant's Tasks and as a reminder in the user's AgentDock list in Apple Reminders. A list you pass replaces the saved one; omit a field or list to keep it. Steps keep their done state unless you set `done`. Dates are YYYY-MM-DD or ISO date-times; `noticedAt` defaults to now. Only the user marks a task done.",
  parameters: Schema.Struct({
    id: Schema.optionalKey(AssistantTaskId),
    title: TrimmedNonEmptyString,
    summary: Schema.optionalKey(TrimmedNonEmptyString),
    description: Schema.String,
    noticedAt: Schema.optionalKey(TrimmedNonEmptyString),
    dueAt: Schema.optionalKey(TrimmedNonEmptyString),
    status: Schema.optionalKey(Schema.Literals(["suggested", "started", "dismissed"])),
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

export const AssistantToolkit = Toolkit.make(TaskSaveTool, TaskListTool, RemindersDueTool);
