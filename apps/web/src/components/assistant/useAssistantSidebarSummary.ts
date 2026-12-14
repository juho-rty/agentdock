import { isAssistantBackgroundThread } from "@t3tools/client-runtime/assistant-feed";
import type { OrchestrationV2RunStatus } from "@t3tools/contracts";

import { useProjects, useQuietThreadShells } from "../../state/entities";

function isActiveStatus(status: OrchestrationV2RunStatus | string | null | undefined): boolean {
  return (
    status === "queued" ||
    status === "preparing" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

/**
 * Lightweight badge summary for the top-level Sidebar Assistant button.
 * Reads only quiet thread shells (no heavy detail subscriptions).
 */
export function useAssistantSidebarSummary(): {
  readonly attentionCount: number;
  readonly activeCount: number;
} {
  const projects = useProjects();
  const shells = useQuietThreadShells();

  const assistantProjectKeys = new Set<string>();
  for (const project of projects) {
    if (project.isAssistant === true && project.archivedAt == null) {
      assistantProjectKeys.add(`${project.environmentId}:${project.id}`);
    }
  }
  if (assistantProjectKeys.size === 0) {
    return { attentionCount: 0, activeCount: 0 };
  }

  const assistantThreadKeys = new Set<string>();
  let attentionCount = 0;
  let activeCount = 0;

  for (const shell of shells) {
    if (shell.deletedAt !== null || shell.archivedAt !== null) continue;
    if (!assistantProjectKeys.has(`${shell.environmentId}:${shell.projectId}`)) continue;
    assistantThreadKeys.add(`${shell.environmentId}:${shell.id}`);
    if (shell.hasPendingApprovals || shell.hasPendingUserInput) {
      attentionCount += 1;
    }
    if (
      !isAssistantBackgroundThread(shell) &&
      (isActiveStatus(shell.source.activityRunStatus) || isActiveStatus(shell.source.status))
    ) {
      activeCount += 1;
    }
  }

  for (const shell of shells) {
    if (
      shell.deletedAt !== null ||
      shell.archivedAt !== null ||
      shell.lineage.relationshipToParent !== "subagent" ||
      shell.lineage.parentThreadId === null
    ) {
      continue;
    }
    if (!assistantThreadKeys.has(`${shell.environmentId}:${shell.lineage.parentThreadId}`)) {
      continue;
    }
    if (shell.hasPendingApprovals || shell.hasPendingUserInput) {
      attentionCount += 1;
    }
    if (isActiveStatus(shell.source.activityRunStatus) || isActiveStatus(shell.source.status)) {
      activeCount += 1;
    }
  }

  return { attentionCount, activeCount };
}
