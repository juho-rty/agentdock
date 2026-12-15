import { expect, it } from "@effect/vitest";
import {
  AssistantTaskId,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  type AssistantTask,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as AssistantTaskService from "../../../assistantTasks/AssistantTaskService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as AssistantHandlers from "./handlers.ts";
import { AssistantToolkit } from "./tools.ts";

const threadId = ThreadId.make("thread:assistant");
const TASK: AssistantTask = {
  id: AssistantTaskId.make("t1"),
  title: "Renew passport",
  description: "",
  status: "suggested",
  noticedAt: "2026-12-14T00:00:00.000Z",
  steps: [],
  updates: [],
  resources: [],
  createdAt: "2026-12-14T00:00:00.000Z",
  updatedAt: "2026-12-14T00:00:00.000Z",
};

const saveAs = (inAssistantProject: boolean) =>
  Effect.gen(function* () {
    const toolkit = yield* AssistantToolkit;
    return yield* toolkit
      .handle("assistant_task_save", { title: "Renew passport", description: "" })
      .pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
      );
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(AssistantHandlers.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(McpInvocationContext.McpInvocationContext, {
              environmentId: EnvironmentId.make("environment:assistant"),
              requestNamespace: "provider:assistant",
              thread: {
                threadId,
                providerSessionId: "provider:assistant",
                providerInstanceId: ProviderInstanceId.make("codex"),
              },
              client: undefined,
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
            }),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              namedProjectsRoot: "",
              isAssistantProject: () => Effect.succeed(inAssistantProject),
            }),
            Layer.mock(AssistantTaskService.AssistantTaskService)({
              save: () => Effect.succeed(TASK),
              delete: (input) => Effect.succeed({ id: input.id }),
            }),
          ),
        ),
      ),
    ),
  );

const deleteAs = (inAssistantProject: boolean, deleteReminder?: boolean) =>
  Effect.gen(function* () {
    const toolkit = yield* AssistantToolkit;
    return yield* toolkit
      .handle("assistant_task_delete", {
        id: TASK.id,
        ...(deleteReminder === undefined ? {} : { deleteReminder }),
      })
      .pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
      );
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(AssistantHandlers.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(McpInvocationContext.McpInvocationContext, {
              environmentId: EnvironmentId.make("environment:assistant"),
              requestNamespace: "provider:assistant",
              thread: {
                threadId,
                providerSessionId: "provider:assistant",
                providerInstanceId: ProviderInstanceId.make("codex"),
              },
              client: undefined,
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
            }),
            Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
              namedProjectsRoot: "",
              isAssistantProject: () => Effect.succeed(inAssistantProject),
            }),
            Layer.mock(AssistantTaskService.AssistantTaskService)({
              save: () => Effect.succeed(TASK),
              delete: (input) => Effect.succeed({ id: input.id }),
            }),
          ),
        ),
      ),
    ),
  );

it.effect("saves and deletes tasks only from the Assistant's own threads", () =>
  Effect.gen(function* () {
    expect(yield* saveAs(true)).toEqual({ task: TASK });
    expect(yield* saveAs(false)).toMatchObject({ code: "capability_denied" });
    expect(yield* deleteAs(true)).toEqual({ id: TASK.id });
    expect(yield* deleteAs(false)).toMatchObject({ code: "capability_denied" });
  }),
);
