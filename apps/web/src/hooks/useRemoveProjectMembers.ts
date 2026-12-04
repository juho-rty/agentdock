import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import { mapAtomCommandResult, settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";

import { useComposerDraftStore } from "../composerDraftStore";
import { m as resolveMessage } from "../i18n/messages";
import { releaseProjectDraftUploads } from "../lib/composerDraftUploads";
import { readLocalApi } from "../localApi";
import type { SidebarProjectGroupMember, SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { useThreadShells, waitForProjectRemoval } from "../state/entities";
import { readUnloadedThreadCount } from "../state/olderSettledShelf";
import { projectEnvironment } from "../state/projects";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { checkProjectAccess, reportProjectFailure } from "./useProjectGroupUpdate";
import { useStableCallback } from "./useStableCallback";

export interface RemoveProjectMembersInput {
  readonly group: SidebarProjectSnapshot;
  /** The checkouts to remove; all of the group's removes the project. */
  readonly members: ReadonlyArray<SidebarProjectGroupMember>;
  /** Every checkout of the project, so a draft can move to one that stays. */
  readonly allMembers: ReadonlyArray<SidebarProjectGroupMember>;
  /** True when the group shown is one machine's slice of a larger project. */
  readonly hasOtherMembers: boolean;
}

export type RemoveProjectMembersOutcome = "cancelled" | "failed" | "removed" | "removed-project";

/**
 * Removes projects or checkouts after one confirmation that counts their threads, deleting the
 * threads with them. Shared by Project settings and the sidebar's project menu.
 */
export function useRemoveProjectMembers() {
  const gt = useGT();
  const threads = useThreadShells();
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });

  return useStableCallback(
    async (input: RemoveProjectMembersInput): Promise<RemoveProjectMembersOutcome> => {
      const { group, members, allMembers, hasOtherMembers } = input;
      if (checkProjectAccess(members, gt("Failed to remove project"))) return "failed";
      const api = readLocalApi();
      if (!api) return "failed";

      const { projectThreads, isWholeGroup, confirmationMessage } = planProjectRemoval(
        {
          members,
          groupMemberCount: group.memberProjects.length,
          hasOtherMembers,
          displayName: group.displayName,
          threads,
          unloadedThreadCount: readUnloadedThreadCount(members, threads),
        },
        resolveMessage,
      );
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return "cancelled";
      if (checkProjectAccess(members, gt("Failed to remove project"))) return "failed";

      const draftStore = useComposerDraftStore.getState();
      const remainingMember = allMembers.find(
        (candidate) =>
          !members.some(
            (member) =>
              member.environmentId === candidate.environmentId && member.id === candidate.id,
          ),
      );
      for (const member of members) {
        if (checkProjectAccess([member], gt("Failed to remove project"))) return "failed";
        const memberThreads = projectThreads.filter(
          (thread) =>
            thread.environmentId === member.environmentId && thread.projectId === member.id,
        );
        const result = mapAtomCommandResult(
          await deleteProject({
            environmentId: member.environmentId,
            input: {
              projectId: member.id,
              force: true,
            },
          }),
          () => undefined,
        );
        if (result._tag === "Failure") {
          reportProjectFailure(gt('Failed to remove "{title}"', { title: member.title }), result);
          return "failed";
        }
        const projectRef = scopeProjectRef(member.environmentId, member.id);
        await waitForProjectRemoval(projectRef);
        releaseProjectDraftUploads(
          projectRef,
          memberThreads.map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
        );
        const projectDraftThread = draftStore.getDraftThreadByProjectRef(projectRef);
        if (projectDraftThread && remainingMember) {
          draftStore.setDraftThreadContext(projectDraftThread.draftId, {
            projectRef: scopeProjectRef(remainingMember.environmentId, remainingMember.id),
            environmentSelection: "manual",
            loadBalancedEnvironmentId: null,
          });
        } else if (projectDraftThread) {
          draftStore.clearDraftThread(projectDraftThread.draftId);
        }
        draftStore.clearProjectDraftThreadId(projectRef);
      }

      return isWholeGroup && !hasOtherMembers ? "removed-project" : "removed";
    },
  );
}
