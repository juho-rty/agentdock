import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { threadMoveTargetProjects } from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, type ProjectId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg } from "gt-react-native";
import { useMemo } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";

/** The projects a thread can move to; none where its server cannot move threads. */
export function useThreadMoveTargets(thread: EnvironmentThreadShell) {
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const { environmentId, projectId, worktreePath } = thread;
  const supported = useAtomValue(
    environmentServerConfigsAtom,
    (configs) => configs.get(environmentId)?.environment.capabilities.threadProjectMove === true,
  );
  return useMemo(
    () =>
      supported
        ? threadMoveTargetProjects(projects, { environmentId, projectId, worktreePath })
        : [],
    [environmentId, projectId, projects, supported, worktreePath],
  );
}

export async function moveThreadToProject(
  thread: EnvironmentThreadShell,
  projectId: ProjectId,
): Promise<void> {
  const title = m(msg("Could not move thread"));
  if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) {
    Dialog.alert(title, m(msg("This connection cannot change threads.")));
    return;
  }
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.moveToProject,
    { environmentId: thread.environmentId, input: { threadId: thread.id, projectId } },
    { reportFailure: false },
  );
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    // The server explains a refusal, such as a thread that is still working.
    const error = squashAtomCommandFailure(result);
    Dialog.alert(title, errorDisplayMessage(error, m) ?? m(msg("Try again.")));
  }
}
