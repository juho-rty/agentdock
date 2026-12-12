import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import {
  decodeQueuedThreadMessage,
  encodeQueuedThreadMessage,
  isQueuedThreadCreationSendable,
} from "../../state/thread-outbox-model";
import { buildAssistantDelivery } from "./assistantDelivery";

const environmentId = EnvironmentId.make("laptop");
const projectId = ProjectId.make("app");
const model = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-sonnet-5-5" };
const createdAt = "2026-10-01T12:00:00.000Z";
const project: EnvironmentProject = {
  environmentId,
  id: projectId,
  title: "Acme",
  workspaceRoot: "/home/user/app",
  scripts: [],
  createdAt,
  updatedAt: createdAt,
  defaultModelSelection: null,
};
const input: Parameters<typeof buildAssistantDelivery>[0] = {
  metadata: { threadId: "new", commandId: "command", messageId: "message", createdAt },
  text: "Fix the bug",
  mode: "agent",
  project,
  target: { kind: "project", environmentId, project, label: "App" },
  model,
  workspaceMode: "worktree",
  branch: "main",
  startFromOrigin: true,
};

it("builds a sendable supervised project turn that survives the mobile outbox roundtrip", () => {
  const message = buildAssistantDelivery(input)!;
  expect(isQueuedThreadCreationSendable(message)).toBe(true);
  expect(decodeQueuedThreadMessage(encodeQueuedThreadMessage(message))).toEqual(message);
  expect(message).toMatchObject({
    threadId: "new",
    runtimeMode: "approval-required",
    interactionMode: "default",
    creation: { projectId, workspaceMode: "worktree", branch: "main", startFromOrigin: true },
  });
  expect(buildAssistantDelivery({ ...input, branch: null })).toBeNull();
});

it("uses a genuine Chat workspace with no branch or checkout and never confuses it with a project", () => {
  const chat = { ...project, id: ProjectId.make("chat"), isChat: true as const };
  const target = { kind: "chat" as const, environmentId, label: "Laptop", project: null };
  const message = buildAssistantDelivery({
    ...input,
    text: "Hello",
    mode: "chat",
    project: chat,
    target,
  })!;
  expect(message).toMatchObject({ environmentId, text: "Hello", attachments: [] });
  expect(message.creation).toMatchObject({
    workspaceMode: "local",
    projectId: "chat",
    branch: null,
    worktreePath: null,
  });
  expect(message.creation?.startFromOrigin).toBeUndefined();
  expect(buildAssistantDelivery({ ...input, mode: "chat" })).toBeNull();
  expect(buildAssistantDelivery({ ...input, project: chat, target })).toBeNull();
  expect(
    buildAssistantDelivery({
      ...input,
      target: { ...input.target, environmentId: EnvironmentId.make("pc") },
    }),
  ).toBeNull();
  expect(
    buildAssistantDelivery({
      ...input,
      project: { ...project, workspaceRoot: "/home/user/changed" },
    }),
  ).toBeNull();
});

it("cannot target the private assistant or substitute another model for a new task", () => {
  expect(
    buildAssistantDelivery({ ...input, target: { ...input.target, kind: "assistant" } }),
  ).toBeNull();
  expect(
    buildAssistantDelivery({ ...input, model: { ...input.model, model: "claude-opus-5-5" } }),
  ).toBeNull();
  expect(
    buildAssistantDelivery({ ...input, project: { ...project, archivedAt: createdAt } }),
  ).toBeNull();
});
