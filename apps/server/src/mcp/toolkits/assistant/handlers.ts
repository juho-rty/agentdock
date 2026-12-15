import { type AssistantTaskError, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as AssistantTaskService from "../../../assistantTasks/AssistantTaskService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { AssistantToolkit } from "./tools.ts";

const notAssistant = new OrchestratorMcpFailure({
  code: "capability_denied",
  message: "Only the Assistant's own conversations can use this tool.",
});

/** The tasks belong to the Assistant; its threads live in the Assistant project. */
const requireAssistantContext = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  if (scope.thread === undefined) return yield* notAssistant;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const shell = yield* threads
    .getThreadShell(scope.thread.threadId)
    .pipe(Effect.mapError(unavailable));
  if (shell === null || !(yield* folders.isAssistantProject(shell.projectId))) {
    return yield* notAssistant;
  }
  const tasks = yield* AssistantTaskService.AssistantTaskService;
  return { tasks, threadId: scope.thread.threadId };
});

const requireAssistantThread = requireAssistantContext.pipe(Effect.map(({ tasks }) => tasks));

const taskFailure = (error: AssistantTaskError) =>
  error.cause === undefined
    ? new OrchestratorMcpFailure({ code: "invalid_request", message: error.message })
    : unavailable();

const handlers = {
  assistant_task_save: McpToolAccess.actsAsCaller((input) =>
    requireAssistantThread.pipe(
      Effect.flatMap((tasks) => tasks.save(input)),
      Effect.map((task) => ({ task })),
      Effect.catchTags({ AssistantTaskError: (error) => Effect.fail(taskFailure(error)) }),
    ),
  ),
  assistant_task_list: McpToolAccess.readsAsCaller(({ includeDone }) =>
    requireAssistantThread.pipe(
      Effect.flatMap((tasks) => tasks.list),
      Effect.map(({ tasks, reminders }) => ({
        tasks:
          includeDone === true
            ? tasks
            : tasks.filter((task) => task.status === "suggested" || task.status === "started"),
        reminders,
      })),
    ),
  ),
  assistant_task_delete: McpToolAccess.actsAsCaller((input) =>
    requireAssistantThread.pipe(
      Effect.flatMap((tasks) =>
        tasks.delete({ id: input.id, deleteReminder: input.deleteReminder === true }),
      ),
      Effect.catchTags({ AssistantTaskError: (error) => Effect.fail(taskFailure(error)) }),
    ),
  ),
  assistant_reminders_due: McpToolAccess.readsAsCaller(({ days }) =>
    requireAssistantThread.pipe(Effect.flatMap((tasks) => tasks.remindersDue(days ?? 7))),
  ),
  assistant_pick_model: McpToolAccess.readsAsCaller((input) =>
    requireAssistantContext.pipe(
      Effect.flatMap(({ tasks, threadId }) =>
        tasks.requestModelPick({
          threadId,
          summary: input.summary,
          ...(input.recommended
            ? {
                recommended: {
                  ...(input.recommended.providerInstanceId
                    ? { providerInstanceId: input.recommended.providerInstanceId }
                    : {}),
                  ...(input.recommended.model ? { model: input.recommended.model } : {}),
                  ...(input.recommended.options ? { options: input.recommended.options } : {}),
                },
              }
            : {}),
          ...(input.targetEnvironmentId ? { targetEnvironmentId: input.targetEnvironmentId } : {}),
          ...(input.projectId ? { projectId: input.projectId } : {}),
        }),
      ),
    ),
  ),
} satisfies McpToolAccess.Handlers<typeof AssistantToolkit.tools>;

export const layer = McpToolAccess.toLayer(AssistantToolkit, handlers);
