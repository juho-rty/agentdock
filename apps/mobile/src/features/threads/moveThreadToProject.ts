import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { threadMoveTargetProjects } from "@t3tools/client-runtime/state/projects";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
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
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { showThreadUndoNotice } from "../home/thread-undo-notice";

const EMPTY_MOVE_TARGETS: ReadonlyArray<EnvironmentProject> = [];

type MoveTargetResolver = (
  projectId: ProjectId,
  worktreePath: string | null,
) => ReadonlyArray<EnvironmentProject>;

const emptyMoveTargetResolver: MoveTargetResolver = () => EMPTY_MOVE_TARGETS;
const emptyMoveTargetResolverAtom = Atom.make(emptyMoveTargetResolver);

const environmentMoveTargetResolverAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): MoveTargetResolver => {
    const supported =
      get(environmentServerConfigsAtom).get(environmentId)?.environment.capabilities
        .threadProjectMove === true;
    if (!supported) {
      return emptyMoveTargetResolver;
    }
    const envProjects = get(environmentProjects.projectsAtom).filter(
      (project) => project.environmentId === environmentId,
    );
    const cache = new Map<string, ReadonlyArray<EnvironmentProject>>();
    return (projectId: ProjectId, worktreePath: string | null) => {
      const key = `${projectId}\0${worktreePath ?? ""}`;
      const cached = cache.get(key);
      if (cached !== undefined) return cached;
      const targets = threadMoveTargetProjects(envProjects, {
        environmentId,
        projectId,
        worktreePath,
      });
      cache.set(key, targets);
      return targets;
    };
  }),
);

/** The projects a thread can move to; none where its server cannot move threads. */
export function useThreadMoveTargets(
  thread: EnvironmentThreadShell | null,
): ReadonlyArray<EnvironmentProject> {
  const resolver = useAtomValue(
    thread !== null
      ? environmentMoveTargetResolverAtom(thread.environmentId)
      : emptyMoveTargetResolverAtom,
  );
  if (thread === null) return EMPTY_MOVE_TARGETS;
  return resolver(thread.projectId, thread.worktreePath);
}

export async function moveThreadToProject(
  thread: EnvironmentThreadShell,
  projectId: ProjectId,
  options?: { readonly isUndo?: boolean },
): Promise<void> {
  const title = m(msg("Could not move thread"));
  if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) {
    Dialog.alert(title, m(msg("This connection cannot change threads.")));
    return;
  }
  const previousProjectId = thread.projectId;
  const key = scopedThreadKey(thread.environmentId, thread.id);
  const targetProject = appAtomRegistry.get(
    environmentProjects.projectAtom({
      environmentId: thread.environmentId,
      projectId,
    }),
  );
  const previousProject = appAtomRegistry.get(
    environmentProjects.projectAtom({
      environmentId: thread.environmentId,
      projectId: previousProjectId,
    }),
  );
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  const claim = options?.isUndo ? null : ThreadUndo.begin("move-project", key);
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.moveToProject,
    { environmentId: thread.environmentId, input: { threadId: thread.id, projectId } },
    { reportFailure: false },
  );
  if (result._tag === "Failure") {
    claim?.finish();
    if (!isAtomCommandInterrupted(result)) {
      // The server explains a refusal, such as a thread that is still working.
      const error = squashAtomCommandFailure(result);
      Dialog.alert(title, errorDisplayMessage(error, m) ?? m(msg("Try again.")));
    }
    return;
  }
  if (claim) {
    const canUndoMove =
      previousProject !== null &&
      previousProjectId !== projectId &&
      threadMoveTargetProjects([previousProject], {
        environmentId: thread.environmentId,
        projectId,
        worktreePath: thread.worktreePath,
      }).length > 0;
    showThreadUndoNotice({
      action: "MovedToProject",
      projectTitle: targetProject?.title ?? "",
      claim,
      showUndoAction: canUndoMove,
      undo: async () => {
        if (!canUndoMove) return;
        await moveThreadToProject({ ...thread, projectId }, previousProjectId, {
          isUndo: true,
        });
      },
    });
  }
}
