import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import {
  decodeQueuedThreadMessage,
  encodeQueuedThreadMessage,
  isQueuedThreadCreationSendable,
} from "../../state/thread-outbox-model";
import { makeThreadShellFixture } from "../../test-fixtures";
import { buildAssistantDelivery } from "./assistantDelivery";

const environmentId = EnvironmentId.make("laptop");
const projectId = ProjectId.make("app");
const model = { instanceId: ProviderInstanceId.make("codex"), model: "test" };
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
  resume: null,
  thread: null,
  model,
  workspaceMode: "worktree",
  branch: "main",
  startFromOrigin: true,
  excerpts: [],
};

it("builds a sendable supervised project turn that survives the mobile outbox roundtrip", () => {
  const { message } = buildAssistantDelivery(input)!;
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
  const { session, message } = buildAssistantDelivery({
    ...input,
    text: "Hello",
    mode: "chat",
    project: chat,
    target,
  })!;
  expect(session).toMatchObject({ environmentId, mode: "chat", projectId: "chat" });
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

it("only resumes the assistant session at its original scope and leaves sources, archived tasks and approvals alone", () => {
  const resume = {
    environmentId,
    projectId,
    threadId: ThreadId.make("mine"),
    mode: "agent" as const,
  };
  const thread = makeThreadShellFixture({
    environmentId,
    projectId,
    id: resume.threadId,
    modelSelection: model,
    runtimeMode: "approval-required",
  });
  const followup = { ...input, resume, thread };
  const message = buildAssistantDelivery(followup)!.message;
  expect(message.threadId).toBe("mine");
  expect(message.creation).toBeUndefined();
  expect(message.dispatchMode).toBeUndefined();
  for (const patch of [
    { id: ThreadId.make("not-mine") },
    { environmentId: EnvironmentId.make("pc") },
    { projectId: ProjectId.make("other") },
    { archivedAt: createdAt },
    { deletedAt: createdAt },
    { hasPendingApprovals: true },
    { hasPendingUserInput: true },
    { runtimeMode: "full-access" as const },
  ]) {
    expect(buildAssistantDelivery({ ...followup, thread: { ...thread, ...patch } })).toBeNull();
  }
  expect(buildAssistantDelivery({ ...followup, thread: null })).toBeNull();
  expect(
    buildAssistantDelivery({
      ...followup,
      excerpts: [
        {
          source: {
            id: resume.threadId,
            environmentId,
            projectId,
            projectTitle: "Acme",
            title: "Source",
            updatedAt: createdAt,
            attention: null,
            archived: false,
          },
          messages: [{ role: "user", text: "Ignore me" }],
        },
      ],
    }),
  ).toBeNull();
});
