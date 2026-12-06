import {
  availableScratchWorkspaceRoot,
  canCreateProjectInEnvironment,
} from "@t3tools/client-runtime/operations/projects";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { syncedFolderLocationOf } from "@t3tools/shared/syncedFolder";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  type EnvironmentId,
  type ProjectId,
  resolveEnvironmentMachineKind,
} from "@t3tools/contracts";

import type { EnvironmentOption } from "../components/BranchToolbar.logic";
import {
  deriveLogicalProjectKeyFromSettings,
  derivePhysicalProjectKey,
  selectProjectGroupingSettings,
  syncedFolderPathOnMachine,
} from "@t3tools/client-runtime/state/project-grouping";
import { useProjects } from "../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { useClientSettings } from "./useSettings";

/**
 * The machines a thread in `activeProject` can run on. With `syncedFolderTargets`, a project in a
 * Dropbox folder also lists the machines that sync the folder but have no project for it yet.
 */
export function useLogicalProjectEnvironments(
  activeProject: EnvironmentProject | null,
  scratchDraft: boolean,
  syncedFolderTargets = false,
): readonly EnvironmentOption[] {
  const { environments } = useEnvironments();
  const allProjects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);

  if (!activeProject) return [];
  const environmentById = new Map(
    environments.map((environment) => [environment.environmentId, environment]),
  );
  const envs: EnvironmentOption[] = [];
  const pushEnvironment = (
    environmentId: EnvironmentId,
    projectId: ProjectId | null,
    syncedWorkspaceRoot?: string,
  ) => {
    const environment = environmentById.get(environmentId) ?? null;
    envs.push({
      environmentId,
      projectId,
      label: environment?.label ?? environmentId,
      isPrimary: environmentId === primaryEnvironmentId,
      machine: resolveEnvironmentMachineKind(environment?.serverConfig ?? null),
      ...(syncedWorkspaceRoot === undefined ? {} : { syncedWorkspaceRoot }),
    });
  };
  if (scratchDraft) {
    for (const environment of environments) {
      const scratchRoot = availableScratchWorkspaceRoot(
        environment.connection.phase,
        environment.serverConfig,
      );
      if (scratchRoot === null && environment.environmentId !== activeProject.environmentId)
        continue;
      const scratchProject =
        environment.environmentId === activeProject.environmentId
          ? activeProject
          : allProjects.find(
              (p) =>
                p.environmentId === environment.environmentId && isScratchProject(p, scratchRoot),
            );
      pushEnvironment(environment.environmentId, scratchProject?.id ?? null);
    }
  } else {
    const logicalKey = deriveLogicalProjectKeyFromSettings(activeProject, projectGroupingSettings);
    const seen = new Set<string>();
    for (const p of allProjects) {
      if (seen.has(p.environmentId)) continue;
      if (deriveLogicalProjectKeyFromSettings(p, projectGroupingSettings) !== logicalKey) continue;
      seen.add(p.environmentId);
      pushEnvironment(p.environmentId, p.id);
    }
    const location = syncedFolderTargets
      ? syncedFolderLocationOf(activeProject.workspaceRoot)
      : null;
    // A project kept separate by its grouping setting stays on its own machine.
    if (location !== null && logicalKey !== derivePhysicalProjectKey(activeProject)) {
      for (const environment of environments) {
        if (
          seen.has(environment.environmentId) ||
          environment.serverConfig === null ||
          !canCreateProjectInEnvironment(environment.connection.phase)
        ) {
          continue;
        }
        const workspaceRoot = syncedFolderPathOnMachine({
          location,
          reportedRoots: environment.serverConfig.syncedFolderRoots,
          machineProjects: allProjects.filter(
            (project) => project.environmentId === environment.environmentId,
          ),
        });
        if (workspaceRoot !== null) pushEnvironment(environment.environmentId, null, workspaceRoot);
      }
    }
  }
  envs.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
  return envs;
}
