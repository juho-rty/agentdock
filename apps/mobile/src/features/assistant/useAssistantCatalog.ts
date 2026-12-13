import { useAtomValue } from "@effect/atom-react";
import { useMemo } from "react";
import {
  ASSISTANT_MAX_PROJECTS,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { availableScratchWorkspaceRoot } from "@t3tools/client-runtime/operations/projects";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useProjects, useServerConfigs } from "../../state/entities";
import { useEnvironmentsWithScope } from "../../state/session";
import { useThreadSearch } from "../../state/queries";
import { environmentThreadShells } from "../../state/threads";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { useArchivedThreadSnapshots } from "../archive/useArchivedThreadSnapshots";
import { buildArchivedThreadGroups } from "../archive/archivedThreadList";
import { sourceKey, rankSources, type AssistantSource } from "./assistantRouting";

export interface Destination {
  readonly environmentId: EnvironmentId;
  readonly kind: "assistant" | "chat" | "scratch" | "project";
  readonly label: string;
  readonly project: EnvironmentProject | null;
}

/** A project the Assistant may suggest for a handoff, with what was last done in it. */
export interface AssistantProjectChoice {
  readonly destination: Destination;
  readonly title: string;
  readonly computer: string;
  readonly recent: readonly string[];
  readonly activeAt: string;
}

export function destinationKey(target: Destination) {
  return JSON.stringify([
    target.kind,
    target.environmentId,
    target.kind === "project" ? target.project?.id : null,
  ]);
}

function asSource(shell: EnvironmentThreadShell, projectTitle: string): AssistantSource {
  return {
    environmentId: shell.environmentId,
    id: shell.id,
    projectId: shell.projectId,
    title: shell.title,
    projectTitle,
    archived: shell.archivedAt !== null,
    attention: shell.hasPendingApprovals
      ? "approval"
      : shell.hasPendingUserInput
        ? "user_input"
        : (shell.pendingSubagentRequest ?? null),
    updatedAt: shell.updatedAt,
  };
}

export function useAssistantCatalog(
  query: string,
  includeArchive: boolean,
  scratchLabel: string,
  searchMessages: boolean,
) {
  const environments = useWorkspaceEnvironments();
  const connected = useMemo(
    () => environments.filter((e) => e.isEnabled && e.connectionState === "connected"),
    [environments],
  );
  const readable = useEnvironmentsWithScope(connected, AuthOrchestrationReadScope);
  const writable = useEnvironmentsWithScope(connected, AuthOrchestrationOperateScope);
  const ids = useMemo(
    () => connected.filter((e) => readable.has(e.environmentId)).map((e) => e.environmentId),
    [connected, readable],
  );
  const labels = useMemo(
    () => Object.fromEntries(connected.map((e) => [e.environmentId, e.environmentLabel])),
    [connected],
  );
  // Every enabled computer, so a pinned one that dropped can be named.
  const computers = useMemo(
    () =>
      new Map(
        environments
          .filter((e) => e.isEnabled)
          .map((e) => [e.environmentId, { label: e.environmentLabel, phase: e.connectionState }]),
      ),
    [environments],
  );
  const projects = useProjects();
  const configs = useServerConfigs();
  const shells = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const archive = useArchivedThreadSnapshots(includeArchive ? ids : []);
  // Unsent drafts may only match titles locally. A device lookup starts on Send or in the search picker.
  const search = useThreadSearch(ids, searchMessages ? query : "");
  const destinations = useMemo(() => {
    const result: Destination[] = [];
    for (const env of connected) {
      const { environmentId, environmentLabel } = env;
      if (!writable.has(environmentId) || !readable.has(environmentId)) continue;
      result.push({ kind: "assistant", environmentId, label: environmentLabel, project: null });
      const available = projects.filter(
        (p) => p.environmentId === environmentId && p.archivedAt == null,
      );
      const chat = available.find((p) => p.isChat);
      if (chat || configs.get(environmentId)?.chatWorkspaceRoot) {
        result.push({
          kind: "chat",
          environmentId,
          project: chat ?? null,
          label: environmentLabel,
        });
      }
      for (const project of available) {
        if (project.isChat || project.isScratch) continue;
        result.push({
          kind: "project",
          environmentId,
          project,
          label: project.title + " · " + environmentLabel,
        });
      }
      const scratch = available.find((p) => p.isScratch);
      if (
        scratch ||
        availableScratchWorkspaceRoot(env.connectionState, configs.get(environmentId))
      ) {
        result.push({
          kind: "scratch",
          environmentId,
          project: scratch ?? null,
          label: scratchLabel + " · " + environmentLabel,
        });
      }
    }
    return result;
  }, [connected, writable, readable, projects, configs, scratchLabel]);

  // Most recently active first, so the list the model sees leads with current work.
  const projectChoices = useMemo(() => {
    const threads = new Map<string, EnvironmentThreadShell[]>();
    for (const shell of shells) {
      if (shell.deletedAt !== null || shell.archivedAt !== null) continue;
      const key = scopedProjectKey(shell.environmentId, shell.projectId);
      threads.set(key, [...(threads.get(key) ?? []), shell]);
    }
    const choices: AssistantProjectChoice[] = [];
    for (const destination of destinations) {
      const { project } = destination;
      if (destination.kind !== "project" || !project) continue;
      const latest = [...(threads.get(scopedProjectKey(project.environmentId, project.id)) ?? [])]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 3);
      choices.push({
        destination,
        title: project.title,
        computer: labels[project.environmentId] ?? "",
        recent: latest.map((shell) => shell.title),
        activeAt: latest[0]?.updatedAt ?? "",
      });
    }
    return choices
      .sort((a, b) => b.activeAt.localeCompare(a.activeAt))
      .slice(0, ASSISTANT_MAX_PROJECTS);
  }, [destinations, shells, labels]);

  const catalog = useMemo(() => {
    const byKey = new Map<string, AssistantSource>();
    const titles = new Map(projects.map((p) => [scopedProjectKey(p.environmentId, p.id), p.title]));
    for (const shell of shells) {
      if (
        !readable.has(shell.environmentId) ||
        shell.deletedAt !== null ||
        shell.archivedAt !== null
      )
        continue;
      const title = titles.get(scopedProjectKey(shell.environmentId, shell.projectId));
      byKey.set(sourceKey(shell), asSource(shell, title ?? ""));
    }
    const groups = buildArchivedThreadGroups({
      snapshots: archive.snapshots,
      environmentLabels: labels,
      environmentId: null,
      searchQuery: "",
      sortOrder: "newest",
    });
    for (const group of groups) {
      if (!readable.has(group.project.environmentId)) continue;
      for (const shell of group.threads) {
        const key = sourceKey(shell);
        if (!byKey.has(key) && shell.deletedAt === null)
          byKey.set(key, asSource(shell, group.project.title));
      }
    }
    return byKey;
  }, [projects, shells, readable, archive.snapshots, labels]);
  const matches = useMemo(
    () =>
      rankSources(
        [...catalog.values()],
        query,
        search.query === query.trim() ? search.matches : [],
      ),
    [catalog, query, search.matches, search.query],
  );

  return {
    catalog,
    configs,
    computers,
    matches,
    destinations,
    projectChoices,
    labels,
    readable,
    writable,
    searchPending: search.isPending,
    searchFailed: search.failed || Boolean(archive.error),
    archiveLoading: archive.isLoading,
    disconnected: environments.some((env) => env.isEnabled && env.connectionState !== "connected"),
  };
}
