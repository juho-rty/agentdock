import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { ThreadListMode } from "@t3tools/client-runtime/state/projects";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  ThreadId,
  type ModelSelection,
} from "@t3tools/contracts";

import type { TurnCommandMetadata } from "../../lib/commandMetadata";
import type { AssistantSession } from "../../persistence/mobile-preferences";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { assistantRequest, type AssistantExcerpt } from "./assistantContext";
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

export function resumesSession(active: AssistantSession | null, target: Destination) {
  return (
    active !== null &&
    active.environmentId === target.environmentId &&
    active.projectId === target.project?.id &&
    active.mode === (target.kind === "chat" ? "chat" : "agent")
  );
}

export interface AssistantDelivery {
  readonly session: AssistantSession;
  readonly request: string;
  readonly message: QueuedThreadMessage;
  readonly excerpts: readonly AssistantExcerpt[];
  readonly destination: Destination;
}

export function buildAssistantDelivery(input: {
  readonly metadata: TurnCommandMetadata;
  readonly text: string;
  readonly mode: ThreadListMode;
  readonly automatic?: boolean;
  readonly target: Destination;
  readonly project: EnvironmentProject;
  readonly resume: AssistantSession | null;
  readonly thread: EnvironmentThreadShell | null;
  readonly model: ModelSelection;
  readonly workspaceMode: "local" | "worktree";
  readonly branch: string | null;
  readonly startFromOrigin: boolean;
  readonly excerpts: readonly AssistantExcerpt[];
}): AssistantDelivery | null {
  const { metadata, mode, project, target, excerpts, resume, thread } = input;
  if (
    !input.text.trim() ||
    !matchesDestination(target, project) ||
    (mode === "chat") !== (project.isChat === true)
  )
    return null;
  if (resume !== null) {
    // A chosen source is read-only. A follow-up may write only to the
    // assistant thread this phone created, on its original host and project.
    if (
      !resumesSession(resume, target) ||
      !thread ||
      thread.environmentId !== resume.environmentId ||
      thread.id !== resume.threadId ||
      thread.projectId !== resume.projectId ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      thread.hasPendingApprovals ||
      thread.hasPendingUserInput ||
      thread.pendingSubagentRequest != null ||
      thread.runtimeMode !== "approval-required"
    )
      return null;
  }
  const session: AssistantSession = {
    environmentId: project.environmentId,
    projectId: project.id,
    threadId: resume?.threadId ?? ThreadId.make(metadata.threadId),
    mode,
    ...(input.automatic && mode === "chat"
      ? { autoMessageId: MessageId.make(metadata.messageId) }
      : {}),
  };
  if (
    excerpts.some(
      ({ source }) =>
        source.environmentId === session.environmentId && source.id === session.threadId,
    )
  )
    return null;
  const workspaceMode = project.isChat || project.isScratch ? "local" : input.workspaceMode;
  if (!resume && workspaceMode === "worktree" && !input.branch) return null;
  const message: QueuedThreadMessage = {
    environmentId: session.environmentId,
    threadId: session.threadId,
    commandId: CommandId.make(metadata.commandId),
    messageId: MessageId.make(metadata.messageId),
    assistant: true,
    text: assistantRequest(input.text, excerpts, session.autoMessageId !== undefined),
    attachments: [],
    createdAt: metadata.createdAt,
    modelSelection: input.model,
    runtimeMode: "approval-required",
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    ...(resume
      ? threadRuntimeIsActive(thread?.runtime)
        ? { dispatchMode: "queue" as const }
        : {}
      : {
          creation: {
            projectId: project.id,
            projectTitle: project.title,
            projectCwd: project.workspaceRoot,
            workspaceMode,
            branch: project.isChat || project.isScratch ? null : input.branch,
            worktreePath: null,
            ...(workspaceMode === "worktree" && input.startFromOrigin
              ? { startFromOrigin: true }
              : {}),
          },
        }),
  };
  return {
    session,
    request: input.text.trim(),
    message,
    excerpts,
    destination: { ...target, project },
  };
}
