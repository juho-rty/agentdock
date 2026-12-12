import { useAtomSet } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { useNavigation } from "@react-navigation/native";
import { makeTurnCommandMetadata } from "../../lib/commandMetadata";
import { serverConfigForCwd } from "../../lib/modelOptions";
import { assistantClaude } from "../../lib/assistantClaude";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  ASSISTANT_HISTORY_LIMIT,
  type AssistantSession,
} from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { orchestrationEnvironment } from "../../state/orchestration";
import { updateMobilePreferencesAtom } from "../../state/preferences";
import { environmentProjects, projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { workspaceConnections } from "../../state/workspace";
import { useNewTaskProjectDefaults } from "../threads/use-new-task-project-defaults";
import { readExcerpt, type AssistantExcerpt } from "./assistantContext";
import {
  buildAssistantDelivery,
  matchesDestination,
  resumesSession,
  type AssistantDelivery,
} from "./assistantDelivery";
import type { AssistantIntent } from "@t3tools/shared/assistantRouting";
import type { AssistantSource } from "./assistantRouting";
import type { Destination } from "./useAssistantCatalog";

function connected(id: EnvironmentId) {
  return appAtomRegistry
    .get(workspaceConnections.environmentsAtom)
    .some(
      (env) => env.environmentId === id && env.isEnabled && env.connectionState === "connected",
    );
}

function canRead(source: AssistantSource) {
  if (
    !connected(source.environmentId) ||
    !readEnvironmentScope(source.environmentId, AuthOrchestrationReadScope)
  )
    return false;
  const ref = { environmentId: source.environmentId, threadId: source.id };
  const current = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
  return (
    (!current || (current.deletedAt === null && current.projectId === source.projectId)) &&
    !appAtomRegistry.get(environmentThreadShells.hiddenThreadKeysAtom).has(threadKey(ref))
  );
}

function canWrite(id: EnvironmentId) {
  return (
    connected(id) &&
    readEnvironmentScope(id, AuthOrchestrationReadScope) &&
    readEnvironmentScope(id, AuthOrchestrationOperateScope)
  );
}

export function useAssistantDelivery(
  target: Destination | null,
  onSent: (result: AssistantDelivery) => void,
) {
  const gt = useGT();
  const navigation = useNavigation();
  const openChat = useAtomCommand(projectEnvironment.openChat);
  const openScratch = useAtomCommand(projectEnvironment.openScratch);
  const preview = useAtomCommand(orchestrationEnvironment.threadPreview, { reportFailure: false });
  const save = useAtomSet(updateMobilePreferencesAtom);
  const defaults = useNewTaskProjectDefaults(target?.project ?? null);
  const projectRoot = target?.kind === "project" ? target.project?.workspaceRoot : null;
  const checkout = useEnvironmentQuery(
    target && projectRoot
      ? vcsEnvironment.status({ environmentId: target.environmentId, input: { cwd: projectRoot } })
      : null,
  );
  const noClaude = gt(
    "Claude is unavailable on this computer. Check its sign-in and model settings.",
  );
  const [review, setReview] = useState<AssistantDelivery | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const unavailable = gt("Check the connection and permissions, then try again.");
  const invalidSource = gt("A conversation could not be read. Remove it or try again.");
  const blocked = gt("Open the thread to check its status before continuing.");
  const ready =
    target?.kind !== "project" || (defaults.defaultWorkspaceModeSettled && !checkout.isPending);

  async function deliver(delivery: AssistantDelivery) {
    const { session, message, excerpts, destination } = delivery;
    const { environmentId, projectId } = session;
    const current = appAtomRegistry.get(
      environmentProjects.projectAtom({ environmentId, projectId }),
    );
    if (
      !navigation.isFocused() ||
      !canWrite(environmentId) ||
      !current ||
      !matchesDestination(destination, current)
    ) {
      setError(unavailable);
      return;
    }
    const config = serverConfigForCwd(
      appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId)),
      current.workspaceRoot,
    );
    if (
      !message.modelSelection ||
      !assistantClaude(config, projectId, null, message.modelSelection)
    ) {
      setError(noClaude);
      return;
    }
    if (excerpts.some((entry) => !canRead(entry.source))) {
      setError(invalidSource);
      return;
    }
    if (!message.creation) {
      const thread = appAtomRegistry.get(environmentThreadShells.threadShellAtom(session));
      if (
        !thread ||
        thread.runtimeMode !== "approval-required" ||
        thread.archivedAt !== null ||
        thread.deletedAt !== null ||
        thread.projectId !== projectId ||
        thread.hasPendingApprovals ||
        thread.hasPendingUserInput ||
        thread.pendingSubagentRequest != null ||
        thread.modelSelection.instanceId !== message.modelSelection?.instanceId ||
        thread.modelSelection.model !== message.modelSelection.model
      ) {
        setError(blocked);
        return;
      }
    }
    await enqueueThreadOutboxMessage(message);
    save({
      transform: (current) => ({
        assistantHistory: [
          session,
          ...(current.assistantHistory ?? []).filter(
            (item) =>
              item.threadId !== session.threadId || item.environmentId !== session.environmentId,
          ),
        ].slice(0, ASSISTANT_HISTORY_LIMIT),
      }),
    });
    setReview(null);
    onSent(delivery);
  }

  async function prepareOrSend(input: {
    readonly text: string;
    readonly automatic: boolean;
    readonly intent: AssistantIntent;
    readonly active: AssistantSession | null;
    readonly sources: readonly AssistantSource[];
  }) {
    if (review) {
      await deliver(review);
      return;
    }
    if (!target || !ready || !canWrite(target.environmentId)) {
      setError(unavailable);
      return;
    }
    const { environmentId } = target;
    const resume = resumesSession(input.active, target) ? input.active : null;
    const thread = resume
      ? appAtomRegistry.get(environmentThreadShells.threadShellAtom(resume))
      : null;
    const excerpts: AssistantExcerpt[] = [];
    // Sequential, bounded reads keep the server responsive even for long histories.
    for (const source of input.sources) {
      if (!navigation.isFocused()) return;
      if (!canRead(source)) {
        setError(invalidSource);
        return;
      }
      const result = await preview({
        environmentId: source.environmentId,
        input: { threadId: source.id },
      });
      const excerpt = result._tag === "Success" ? readExcerpt(source, result.value) : null;
      if (!excerpt) {
        setError(invalidSource);
        return;
      }
      excerpts.push(excerpt);
    }
    if (!navigation.isFocused() || !canWrite(environmentId)) {
      setError(unavailable);
      return;
    }
    let project = target.project;
    if (!project && target.kind !== "project") {
      const open = target.kind === "chat" ? openChat : openScratch;
      const result = await open({ environmentId, input: {} });
      if (result._tag === "Success") project = result.value;
    }
    if (!project || !matchesDestination(target, project)) {
      setError(unavailable);
      return;
    }
    const config = serverConfigForCwd(
      appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId)),
      project.workspaceRoot,
    );
    if (!config) {
      setError(unavailable);
      return;
    }
    const settings = target.project
      ? defaults.projectSettings.settings
      : resolveProjectSettings(config.settings, project.id, project).settings;
    const model = assistantClaude(
      config,
      project.id,
      settings.defaultModelSelection,
      thread?.modelSelection,
    );
    if (!model) {
      setError(noClaude);
      return;
    }
    const workspaceMode =
      target.kind === "project" && checkout.data?.isRepo !== false
        ? defaults.defaultWorkspaceMode
        : "local";
    if (!resume && workspaceMode === "worktree" && !checkout.data?.refName) {
      setError(gt("Choose a base branch in a new task to use a worktree."));
      return;
    }
    const delivery = buildAssistantDelivery({
      metadata: makeTurnCommandMetadata(),
      text: input.text,
      automatic: input.automatic,
      mode: input.intent.mode,
      target,
      project,
      resume,
      thread,
      model,
      excerpts,
      workspaceMode,
      branch: checkout.data?.refName ?? null,
      startFromOrigin: settings.newWorktreesStartFromOrigin,
    });
    if (!delivery) {
      setError(blocked);
      return;
    }
    // Never automatically transfer another conversation, or run work in a
    // project, before showing the exact destination and the material copied.
    if (input.intent.mode === "agent" || excerpts.length > 0) setReview(delivery);
    else await deliver(delivery);
  }
  function submit(input: Parameters<typeof prepareOrSend>[0]) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    return prepareOrSend(input)
      .catch(() => setError(gt("Could not send the message. Try again.")))
      .finally(() => {
        lock.current = false;
        setBusy(false);
      });
  }
  function reset() {
    setError(null);
    setReview(null);
  }
  return { submit, busy, ready, review, error, reset };
}
