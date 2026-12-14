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
const requireAssistantThread = Effect.gen(function* () {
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
  return yield* AssistantTaskService.AssistantTaskService;
});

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
  assistant_reminders_due: McpToolAccess.readsAsCaller(({ days }) =>
    requireAssistantThread.pipe(Effect.flatMap((tasks) => tasks.remindersDue(days ?? 7))),
  ),
} satisfies McpToolAccess.Handlers<typeof AssistantToolkit.tools>;

export const layer = McpToolAccess.toLayer(AssistantToolkit, handlers);
