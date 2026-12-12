import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  ThreadId,
  type ModelSelection,
} from "@t3tools/contracts";
import { isAssistantSonnet } from "@t3tools/shared/assistantRouting";
import type { TurnCommandMetadata } from "../../lib/commandMetadata";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import type { Destination } from "./useAssistantCatalog";

export function matchesDestination(target: Destination, project: EnvironmentProject) {
  return (
    target.environmentId === project.environmentId &&
    project.archivedAt == null &&
    (target.project === null ||
      (target.project.id === project.id &&
        target.project.workspaceRoot === project.workspaceRoot)) &&
    (project.isChat ? "chat" : project.isScratch ? "scratch" : "project") === target.kind
  );
}

// The private assistant never has a project, thread id, or outbox message.
// Every confirmed transfer starts a fresh thread, even for repeated requests.
export function buildAssistantDelivery(input: {
  readonly metadata: TurnCommandMetadata;
  readonly text: string;
  readonly attachments?: QueuedThreadMessage["attachments"];
  readonly context?: QueuedThreadMessage["context"];
  readonly mode: "agent" | "chat";
  readonly target: Destination;
  readonly project: EnvironmentProject;
  readonly model: ModelSelection;
  readonly workspaceMode: "local" | "worktree";
  readonly branch: string | null;
  readonly startFromOrigin: boolean;
}): QueuedThreadMessage | null {
  const { metadata, mode, project, target } = input;
  if (
    !input.text.trim() ||
    !matchesDestination(target, project) ||
    !isAssistantSonnet(input.model.model) ||
    (mode === "chat") !== (project.isChat === true)
  )
    return null;
  const workspaceMode = project.isChat || project.isScratch ? "local" : input.workspaceMode;
  if (workspaceMode === "worktree" && !input.branch) return null;
  return {
    environmentId: project.environmentId,
    threadId: ThreadId.make(metadata.threadId),
    commandId: CommandId.make(metadata.commandId),
    messageId: MessageId.make(metadata.messageId),
    assistant: true,
    text: input.text.trim(),
    attachments: input.attachments ?? [],
    ...(input.context ? { context: input.context } : {}),
    createdAt: metadata.createdAt,
    modelSelection: input.model,
    runtimeMode: "approval-required",
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    creation: {
      projectId: project.id,
      projectTitle: project.title,
      projectCwd: project.workspaceRoot,
      workspaceMode,
      branch: project.isChat || project.isScratch ? null : input.branch,
      worktreePath: null,
      ...(workspaceMode === "worktree" && input.startFromOrigin ? { startFromOrigin: true } : {}),
    },
  };
}
