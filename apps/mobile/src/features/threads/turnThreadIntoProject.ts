import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentProjects, projectEnvironment } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";

const nullScratchSetAtom = Atom.make<ReadonlySet<ProjectId> | null>(null);

const scratchProjectIdsByEnvironmentAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): ReadonlySet<ProjectId> | null => {
    const config = get(environmentServerConfigsAtom).get(environmentId);
    if (config?.environment.capabilities.threadProjectFromScratch !== true) return null;
    const scratchIds = new Set<ProjectId>();
    for (const project of get(environmentProjects.projectsAtom)) {
      if (
        project.environmentId === environmentId &&
        isScratchProject(project, config.scratchWorkspaceRoot)
      ) {
        scratchIds.add(project.id);
      }
    }
    return scratchIds;
  }),
);

/** Reactive check: a No project thread that has its own folder, on a server that can promote it. */
export function useCanTurnThreadIntoProject(thread: EnvironmentThreadShell | null): boolean {
  const scratchProjectIds = useAtomValue(
    thread !== null ? scratchProjectIdsByEnvironmentAtom(thread.environmentId) : nullScratchSetAtom,
  );
  if (thread === null || thread.worktreePath === null || scratchProjectIds === null) {
    return false;
  }
  return scratchProjectIds.has(thread.projectId);
}

/** A No project thread that already has its own folder, on a server that can promote it. */
export function canTurnThreadIntoProject(thread: EnvironmentThreadShell): boolean {
  if (thread.worktreePath === null) return false;
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(thread.environmentId);
  if (config?.environment.capabilities.threadProjectFromScratch !== true) return false;
  const project = appAtomRegistry.get(
    environmentProjects.projectAtom({
      environmentId: thread.environmentId,
      projectId: thread.projectId,
    }),
  );
  return project !== null && isScratchProject(project, config.scratchWorkspaceRoot);
}

export async function turnThreadIntoProject(thread: EnvironmentThreadShell): Promise<void> {
  const title = m(msg("Could not turn thread into a project"));
  if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) {
    Dialog.alert(title, m(msg("This connection cannot change threads.")));
    return;
  }
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  const result = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.createFromThread,
    { environmentId: thread.environmentId, input: { threadId: thread.id } },
    { reportFailure: false },
  );
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    const error = squashAtomCommandFailure(result);
    Dialog.alert(title, errorDisplayMessage(error, m) ?? m(msg("Try again.")));
  }
}
