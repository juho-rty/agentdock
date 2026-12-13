import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
  type ChildThreadApproval,
  type PendingThreadRequests,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  EnvironmentId,
  MessageId,
  type ProjectId,
  ProviderDriverKind,
  ThreadId,
  type OrchestrationV2RunStatus,
  type ProviderApprovalDecision,
  type ProviderUserInputAnswers,
  type RuntimeRequestId,
  type ScheduledTask,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  ASSISTANT_ROUTINE_PRESETS,
  buildAssistantRoutineUpsertInput,
  type AssistantRoutinePresetId,
} from "@t3tools/shared/assistantRoutines";
import { latestAssistantBriefing } from "@t3tools/shared/assistantBriefing";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardController } from "react-native-keyboard-controller";

import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { assistantClaude } from "../../lib/assistantClaude";
import { handoffRuntimeMode } from "../../lib/assistantHandoff";
import { makeTurnCommandMetadata } from "../../lib/commandMetadata";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { uuidv4 } from "../../lib/uuid";
import { useProjects, useServerConfigs } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsDeniedScope } from "../../state/session";
import { shellCachesReadAtom } from "../../state/shell";
import { enqueueThreadOutboxMessage, threadOutboxManager } from "../../state/thread-outbox";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import {
  assistantDraftKey,
  clearComposerDraft,
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { useConnectionsReady, useWorkspaceEnvironments } from "../../state/workspace";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import type { AssistantSubagent } from "./AssistantTaskCard";
import type { AssistantTaskEntry } from "./AssistantTasksView";

export type AssistantViewMode = "chat" | "tasks" | "history";

const EMPTY_PENDING_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };
const EMPTY_THREAD_ATOM = Atom.make(null).pipe(Atom.withLabel("assistant:empty-thread"));
const EMPTY_REQUESTS_ATOM = Atom.make<PendingThreadRequests>(EMPTY_PENDING_REQUESTS).pipe(
  Atom.withLabel("assistant:empty-requests"),
);
const EMPTY_CHILD_APPROVALS_ATOM = Atom.make<ReadonlyArray<ChildThreadApproval>>([]).pipe(
  Atom.withLabel("assistant:empty-child-approvals"),
);
const EMPTY_QUEUED: ReadonlyArray<QueuedThreadMessage> = [];

const preferredHostEnv = process.env.EXPO_PUBLIC_AGENTDOCK_ASSISTANT_ENVIRONMENT;

// Brief reconnects after launch or app resume usually finish within this window, so cached
// Assistant conversations stay uninterrupted without flashing a reconnecting notice.
const QUIET_STATUS_DELAY_MS = 2_500;

function isRunActiveStatus(status: OrchestrationV2RunStatus | null | undefined): boolean {
  return (
    status === "queued" ||
    status === "preparing" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

function isShellActive(shell: {
  readonly source: {
    readonly activityRunStatus?: OrchestrationV2RunStatus | null | undefined;
    readonly status: string;
  };
}): boolean {
  if (isRunActiveStatus(shell.source.activityRunStatus)) return true;
  const status = shell.source.status;
  return (
    status === "queued" ||
    status === "preparing" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

function extractDraftText(draft: ReturnType<typeof getComposerDraftSnapshot>): string {
  const refs = new Set(
    draft.context?.records
      .filter((record) => record.kind === "image" || record.kind === "file")
      .map((record) => record.contextId),
  );
  return replaceComposerContextReferences(draft.text, (ref) =>
    refs.has(ref.contextId) ? "" : ref.source,
  ).trim();
}

export function usePersistentAssistant(_workspace: boolean, initialSource?: ScopedThreadRef) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const editorRef = useRef<ComposerEditorHandle | null>(null);
  const [view, setView] = useState<AssistantViewMode>("chat");
  const [draftKey] = useState(() => assistantDraftKey(uuidv4()));
  const draft = useComposerDraft(draftKey);
  const [pickedHostId, setPickedHostId] = useState<EnvironmentId | null>(null);
  // undefined = default to the latest ongoing Assistant thread; null = new side conversation.
  const [selectedThreadId, setSelectedThreadId] = useState<ThreadId | null | undefined>(
    initialSource ? null : undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [respondingApprovalId, setRespondingApprovalId] = useState<RuntimeRequestId | null>(null);
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);
  const [routineBusyId, setRoutineBusyId] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clean up temporary draft on unmount
  useEffect(() => () => clearComposerDraft(draftKey), [draftKey]);

  const environments = useWorkspaceEnvironments();
  const connectionsReady = useConnectionsReady();
  const shellCachesRead = useAtomValue(shellCachesReadAtom);
  const enabledEnvironments = useMemo(
    () => environments.filter((env) => env.isEnabled),
    [environments],
  );
  // Keep cached hosts active while reconnecting or waiting for `/session`; only drop a host
  // once the server explicitly denies read or operate permission.
  const readDenied = useEnvironmentsDeniedScope(enabledEnvironments, AuthOrchestrationReadScope);
  const operateDenied = useEnvironmentsDeniedScope(
    enabledEnvironments,
    AuthOrchestrationOperateScope,
  );
  const configs = useServerConfigs();
  const projects = useProjects();
  const allShells = useAtomValue(environmentThreadShells.quietThreadShellsAtom);

  // Computers whose cached or live config supports the persistent server-side Assistant
  // (or that already hold a cached Assistant workspace).
  const hosts = useMemo(
    () =>
      enabledEnvironments.filter((env) => {
        if (readDenied.has(env.environmentId) || operateDenied.has(env.environmentId)) {
          return false;
        }
        const config = configs.get(env.environmentId);
        if (config?.settings.assistantEnabled === false) return false;
        if (config?.assistantWorkspaceRoot && assistantClaude(config)) return true;
        return projects.some(
          (project) =>
            project.environmentId === env.environmentId &&
            project.isAssistant === true &&
            project.archivedAt == null,
        );
      }),
    [enabledEnvironments, readDenied, operateDenied, configs, projects],
  );

  // Track each host's most recent Assistant thread so default selection stays pinned to the
  // computer the user chats with instead of hopping when another machine reconnects first.
  const latestAssistantActivityByHost = useMemo(() => {
    const assistantProjectIds = new Map<EnvironmentId, ProjectId>();
    for (const project of projects) {
      if (project.isAssistant === true && project.archivedAt == null) {
        assistantProjectIds.set(project.environmentId, project.id);
      }
    }
    const latest = new Map<EnvironmentId, string>();
    for (const shell of allShells) {
      if (shell.deletedAt !== null || shell.archivedAt !== null) continue;
      if (assistantProjectIds.get(shell.environmentId) !== shell.projectId) continue;
      const previous = latest.get(shell.environmentId);
      if (!previous || shell.updatedAt.localeCompare(previous) > 0) {
        latest.set(shell.environmentId, shell.updatedAt);
      }
    }
    return latest;
  }, [projects, allShells]);

  const selectedHost = useMemo(() => {
    if (pickedHostId) {
      const match = hosts.find((env) => env.environmentId === pickedHostId);
      if (match) return match;
    }
    if (preferredHostEnv) {
      const preferred = hosts.find(
        (env) => env.environmentId === EnvironmentId.make(preferredHostEnv),
      );
      if (preferred) return preferred;
    }
    if (hosts.length <= 1) return hosts[0] ?? null;
    return (
      [...hosts].sort((a, b) => {
        const aTime = latestAssistantActivityByHost.get(a.environmentId) ?? "";
        const bTime = latestAssistantActivityByHost.get(b.environmentId) ?? "";
        if (aTime !== bTime) return bTime.localeCompare(aTime);
        const aConnected = a.connectionState === "connected" ? 1 : 0;
        const bConnected = b.connectionState === "connected" ? 1 : 0;
        return bConnected - aConnected;
      })[0] ?? null
    );
  }, [hosts, pickedHostId, latestAssistantActivityByHost]);

  const environmentId = selectedHost?.environmentId ?? null;
  const hostConnectionState: EnvironmentConnectionPhase =
    selectedHost?.connectionState ?? "available";
  const isHostConnected = hostConnectionState === "connected";
  const config = environmentId ? (configs.get(environmentId) ?? null) : null;
  const assistantModel = assistantClaude(config);
  const canSend = Boolean(environmentId && assistantModel && hostConnectionState !== "unsupported");
  const canOperate = Boolean(canSend && isHostConnected);

  const assistantProject = useMemo(
    () =>
      environmentId
        ? (projects.find(
            (project) =>
              project.environmentId === environmentId &&
              project.isAssistant === true &&
              project.archivedAt == null,
          ) ?? null)
        : null,
    [projects, environmentId],
  );

  const assistantThreads = useMemo(() => {
    if (!environmentId || !assistantProject) return [];
    return allShells
      .filter(
        (shell) =>
          shell.environmentId === environmentId &&
          shell.projectId === assistantProject.id &&
          shell.deletedAt === null &&
          shell.archivedAt === null,
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [allShells, environmentId, assistantProject]);

  const activeThreadId: ThreadId | null = useMemo(() => {
    if (selectedThreadId === null) return null;
    if (selectedThreadId !== undefined) return selectedThreadId;
    return assistantThreads[0]?.id ?? null;
  }, [selectedThreadId, assistantThreads]);

  const activeThreadShell = useMemo(
    () =>
      activeThreadId && environmentId
        ? (assistantThreads.find((t) => t.id === activeThreadId) ?? null)
        : null,
    [assistantThreads, activeThreadId, environmentId],
  );

  const activeThreadRef = useMemo<ScopedThreadRef | null>(
    () => (environmentId && activeThreadId ? scopeThreadRef(environmentId, activeThreadId) : null),
    [environmentId, activeThreadId],
  );

  // Mount the cached + live projection subscription for the active Assistant thread.
  const threadState = useEnvironmentThread(environmentId, activeThreadId);

  const threadDetail = useAtomValue(
    activeThreadRef ? environmentThreadDetails.threadAtom(activeThreadRef) : EMPTY_THREAD_ATOM,
  );
  const pendingRequests = useAtomValue(
    activeThreadRef
      ? environmentThreadDetails.pendingRequestsAtom(activeThreadRef)
      : EMPTY_REQUESTS_ATOM,
  );
  const childApprovals = useAtomValue(
    activeThreadRef ? childThreadApprovalsAtom(activeThreadRef) : EMPTY_CHILD_APPROVALS_ATOM,
  );
  const queuedByKey = useAtomValue(threadOutboxManager.queuedMessagesByThreadKeyAtom);
  const activeQueuedMessages = activeThreadRef
    ? (queuedByKey[scopedThreadKey(activeThreadRef.environmentId, activeThreadRef.threadId)] ??
      EMPTY_QUEUED)
    : EMPTY_QUEUED;

  // A fresh conversation shows the main thread's latest briefing when it is already cached.
  const mainThreadId = assistantThreads[0]?.id ?? null;
  const mainThreadRef =
    environmentId && mainThreadId && mainThreadId !== activeThreadId
      ? scopeThreadRef(environmentId, mainThreadId)
      : null;
  const mainThreadDetail = useAtomValue(
    mainThreadRef ? environmentThreadDetails.threadAtom(mainThreadRef) : EMPTY_THREAD_ATOM,
  );

  const projection = threadDetail?.projection ?? null;
  const isHydratingActiveThread =
    activeThreadId !== null &&
    threadDetail === null &&
    activeQueuedMessages.length === 0 &&
    threadState?.status !== "deleted" &&
    (threadState ? Option.isNone(threadState.error) : true);
  const visibleTurnItems = projection?.visibleTurnItems ?? [];
  const briefing =
    latestAssistantBriefing(visibleTurnItems) ??
    latestAssistantBriefing(mainThreadDetail?.projection?.visibleTurnItems ?? []);
  const subagents = projection?.subagents ?? [];
  const pendingApprovals = pendingRequests?.approvals ?? [];
  const pendingUserInputs = pendingRequests?.userInputs ?? [];

  const activeThreadBusy = useMemo(() => {
    if (activeQueuedMessages.length > 0) return true;
    if (activeThreadShell && isShellActive(activeThreadShell)) return true;
    if (projection?.runs.some((run) => isRunActiveStatus(run.status))) return true;
    return false;
  }, [activeQueuedMessages.length, activeThreadShell, projection]);

  // Build Duet Tasks list (combining active thread's subagents + any live child shells across Assistant threads).
  const tasks = useMemo<ReadonlyArray<AssistantTaskEntry>>(() => {
    if (!environmentId) return [];
    const approvalByChildKey = new Map<string, ChildThreadApproval>();
    for (const entry of childApprovals) {
      approvalByChildKey.set(
        scopedThreadKey(entry.thread.environmentId, entry.thread.threadId),
        entry,
      );
    }
    const shellByKey = new Map(
      allShells.map((shell) => [scopedThreadKey(shell.environmentId, shell.id), shell] as const),
    );
    const seen = new Set<string>();
    const entries: AssistantTaskEntry[] = [];

    const pushSubagent = (subagent: AssistantSubagent) => {
      const dedupeKey = subagent.remoteChild
        ? scopedThreadKey(subagent.remoteChild.environmentId, subagent.remoteChild.threadId)
        : subagent.childThreadId
          ? scopedThreadKey(environmentId, subagent.childThreadId)
          : subagent.id;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      const childShell = shellByKey.get(dedupeKey) ?? null;
      const childApproval = approvalByChildKey.get(dedupeKey) ?? null;
      const shellActive = childShell !== null && isShellActive(childShell);
      const isActive = isActiveSubagentStatus(subagent.status) || shellActive;
      const needsAttention =
        childApproval !== null ||
        childShell?.hasPendingApprovals === true ||
        childShell?.hasPendingUserInput === true;
      entries.push({ subagent, childApproval, isActive, needsAttention });
    };

    for (const subagent of [...subagents].reverse()) {
      pushSubagent(subagent);
    }

    // Also surface any delegated child threads spawned by other Assistant conversations.
    const assistantThreadIds = new Set(assistantThreads.map((t) => t.id));
    for (const shell of allShells) {
      if (
        shell.deletedAt !== null ||
        shell.archivedAt !== null ||
        shell.lineage.relationshipToParent !== "subagent" ||
        shell.lineage.parentThreadId === null ||
        !assistantThreadIds.has(shell.lineage.parentThreadId)
      ) {
        continue;
      }
      const key = scopedThreadKey(shell.environmentId, shell.id);
      if (seen.has(key)) continue;
      const status = isShellActive(shell)
        ? "running"
        : shell.source.status === "failed"
          ? "failed"
          : shell.source.status === "cancelled"
            ? "cancelled"
            : shell.source.status === "interrupted"
              ? "interrupted"
              : "completed";
      const shellDriver =
        configs
          .get(shell.environmentId)
          ?.providers.find((provider) => provider.instanceId === shell.modelSelection.instanceId)
          ?.driver ?? ProviderDriverKind.make("claudeAgent");
      pushSubagent({
        id: `shell:${shell.id}` as AssistantSubagent["id"],
        threadId: shell.lineage.parentThreadId,
        childThreadId: shell.environmentId === environmentId ? shell.id : null,
        model: shell.modelSelection.model,
        modelSelection: shell.modelSelection,
        driver: shellDriver,
        providerInstanceId: shell.modelSelection.instanceId,
        title: shell.title,
        prompt: shell.title,
        status,
        progress: undefined,
        result: null,
        startedAt: shell.source.createdAt,
        completedAt: status === "running" ? null : shell.source.updatedAt,
        remoteChild:
          shell.environmentId !== environmentId
            ? {
                environmentId: shell.environmentId,
                label:
                  environments.find((e) => e.environmentId === shell.environmentId)
                    ?.environmentLabel ?? "",
                threadId: shell.id,
              }
            : undefined,
      });
    }

    return entries.sort((a, b) => {
      if (a.needsAttention !== b.needsAttention) return a.needsAttention ? -1 : 1;
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return String(b.subagent.startedAt ?? "").localeCompare(String(a.subagent.startedAt ?? ""));
    });
  }, [
    environmentId,
    childApprovals,
    allShells,
    subagents,
    assistantThreads,
    environments,
    configs,
  ]);

  const attentionCount =
    pendingApprovals.length +
    pendingUserInputs.length +
    tasks.filter((entry) => entry.needsAttention).length;
  const activeTaskCount = tasks.filter((entry) => entry.isActive).length;

  // Scheduled tasks / proactive routines on the host computer.
  const scheduledQuery = useEnvironmentQuery(
    environmentId ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
  );
  const routines = useMemo<ReadonlyArray<ScheduledTask>>(() => {
    const all = scheduledQuery.data?.tasks ?? [];
    if (!assistantProject) return [];
    return all.filter((task) => task.projectId === assistantProject.id);
  }, [scheduledQuery.data, assistantProject]);

  // Commands
  const openAssistantProject = useAtomCommand(projectEnvironment.openAssistant, {
    reportFailure: false,
  });
  const respondToApprovalCmd = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInputCmd = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismissUserInputCmd = useAtomCommand(threadEnvironment.dismissUserInput, {
    reportFailure: false,
  });
  const interruptTurnCmd = useAtomCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const deleteThreadCmd = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const upsertScheduledTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    reportFailure: false,
  });
  const setScheduledTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const runScheduledTaskNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    reportFailure: false,
  });
  const deleteScheduledTask = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    reportFailure: false,
  });

  const attachmentActions = useComposerAttachmentActions({
    draftKey,
    serverConfig: config,
    imagesOnly: false,
    locked: !environmentId,
  });

  const sourceShell = useMemo(
    () =>
      initialSource
        ? (allShells.find(
            (s) =>
              s.environmentId === initialSource.environmentId && s.id === initialSource.threadId,
          ) ?? null)
        : null,
    [allShells, initialSource],
  );

  function blurComposer() {
    editorRef.current?.blur();
  }

  function collapseComposer() {
    editorRef.current?.blur();
    void KeyboardController.dismiss();
  }

  function openThread(ref: ScopedThreadRef) {
    collapseComposer();
    selectDetail({
      name: "Thread",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  }

  function selectConversation(threadId: ThreadId | null) {
    collapseComposer();
    setError(null);
    setSelectedThreadId(threadId);
    setView("chat");
  }

  async function ensureProject() {
    if (!environmentId) return null;
    if (assistantProject) return assistantProject;
    const result = await openAssistantProject({ environmentId, input: {} });
    if (result._tag !== "Success") {
      setError(gt("Could not start the Assistant workspace. Check the connection and try again."));
      return null;
    }
    return result.value;
  }

  async function sendText(rawText: string, fromComposer = false): Promise<MessageId | null> {
    if (!environmentId || !assistantModel || hostConnectionState === "unsupported") {
      setError(gt("Connect a computer with the latest AgentDock and Claude."));
      return null;
    }
    const snapshot = fromComposer ? getComposerDraftSnapshot(draftKey) : null;
    const text = snapshot ? extractDraftText(snapshot) : rawText.trim();
    const attachments = snapshot ? snapshot.attachments : [];
    const context = snapshot?.context;
    if (!text && attachments.length === 0) return null;

    setError(null);

    // Conversational revision when an approval card is pending (just like Claude Duet).
    if (activeThreadRef && pendingApprovals.length > 0 && pendingUserInputs.length === 0 && text) {
      const approval = pendingApprovals[0]!;
      const respond = (
        requestId: RuntimeRequestId,
        decision: ProviderApprovalDecision,
        feedback?: string,
      ) =>
        respondToApprovalCmd({
          environmentId: activeThreadRef.environmentId,
          input: {
            threadId: activeThreadRef.threadId,
            requestId,
            decision,
            ...(feedback ? { feedback } : {}),
          },
        });
      if (approval.supportsFeedback && pendingApprovals.length === 1) {
        if (fromComposer) clearComposerDraftContent(draftKey);
        const sent = await sendApprovalFeedback(approval, text, respond);
        if (sent) {
          requestAnimationFrame(() => {
            void KeyboardController.dismiss();
          });
        } else {
          setError(gt("Could not send your revision. Try again."));
        }
        return null;
      }
      const declined = await declinePendingApprovals(pendingApprovals, respond);
      if (!declined) {
        setError(gt("Could not send your revision. Try again."));
        return null;
      }
      // Fall through to queue the user's redirect message on the thread.
    }

    const metadata = makeTurnCommandMetadata();
    const messageId = MessageId.make(metadata.messageId);
    const commandId = CommandId.make(metadata.commandId);
    const promptPrefix =
      initialSource && !activeThreadId && sourceShell
        ? `[Context thread: "${sourceShell.title}" (${initialSource.threadId})]\n\n`
        : "";
    const finalText = `${promptPrefix}${text}`.trim();

    if (activeThreadId) {
      if (fromComposer) clearComposerDraftContent(draftKey, { deferAttachmentCleanup: true });
      await enqueueThreadOutboxMessage({
        environmentId,
        threadId: activeThreadId,
        commandId,
        messageId,
        text: finalText,
        attachments,
        ...(context ? { context } : {}),
        dispatchMode: "queue",
        createdAt: metadata.createdAt,
      });
      return messageId;
    }

    // Creating a new persistent Assistant thread on the server.
    const project = await ensureProject();
    if (!project) return null;
    const runtimeMode = handoffRuntimeMode(config, assistantModel) ?? "full-access";
    const newThreadId = ThreadId.make(metadata.threadId);
    if (fromComposer) clearComposerDraftContent(draftKey, { deferAttachmentCleanup: true });
    setSelectedThreadId(newThreadId);
    await enqueueThreadOutboxMessage({
      environmentId,
      threadId: newThreadId,
      commandId,
      messageId,
      text: finalText,
      attachments,
      ...(context ? { context } : {}),
      modelSelection: assistantModel,
      runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      creation: {
        projectId: project.id,
        projectTitle: project.title,
        projectCwd: project.workspaceRoot,
        workspaceMode: "local",
        branch: null,
        worktreePath: null,
      },
      createdAt: metadata.createdAt,
    });
    return messageId;
  }

  async function sendFromComposer(_action?: unknown, stillSendable?: () => boolean) {
    if (stillSendable?.() === false) return null;
    return sendText("", true);
  }

  function sendPrompt(prompt: string) {
    setView("chat");
    void sendText(prompt, false);
  }

  async function respondToApproval(
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) {
    if (!activeThreadRef) return;
    setRespondingApprovalId(requestId);
    try {
      const result = await respondToApprovalCmd({
        environmentId: activeThreadRef.environmentId,
        input: { threadId: activeThreadRef.threadId, requestId, decision },
      });
      if (result._tag !== "Success") setError(gt("Could not submit your decision. Try again."));
      return result;
    } finally {
      setRespondingApprovalId((current) => (current === requestId ? null : current));
    }
  }

  async function respondToChildApproval(
    ref: ScopedThreadRef,
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) {
    const result = await respondToApprovalCmd({
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, requestId, decision },
    });
    if (result._tag !== "Success") setError(gt("Could not submit your decision. Try again."));
    return result;
  }

  async function respondToUserInput(
    requestId: RuntimeRequestId,
    answers: ProviderUserInputAnswers,
  ) {
    if (!activeThreadRef) return;
    setRespondingUserInputId(requestId);
    try {
      const result = await respondToUserInputCmd({
        environmentId: activeThreadRef.environmentId,
        input: { threadId: activeThreadRef.threadId, requestId, answers },
      });
      if (result._tag !== "Success") setError(gt("Could not submit your answer. Try again."));
      return result;
    } finally {
      setRespondingUserInputId((current) => (current === requestId ? null : current));
    }
  }

  async function dismissUserInput(requestId: RuntimeRequestId) {
    if (!activeThreadRef) return;
    setRespondingUserInputId(requestId);
    try {
      await dismissUserInputCmd({
        environmentId: activeThreadRef.environmentId,
        input: { threadId: activeThreadRef.threadId, requestId },
      });
    } finally {
      setRespondingUserInputId((current) => (current === requestId ? null : current));
    }
  }

  async function stopAssistant() {
    if (!activeThreadRef) return;
    await interruptTurnCmd({
      environmentId: activeThreadRef.environmentId,
      input: { threadId: activeThreadRef.threadId },
    });
  }

  async function stopTask(ref: ScopedThreadRef) {
    await interruptTurnCmd({
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId },
    });
  }

  async function deleteConversation(threadId: ThreadId) {
    if (!environmentId) return;
    const result = await deleteThreadCmd({
      environmentId,
      input: { threadId },
    });
    if (result._tag === "Success" && activeThreadId === threadId) {
      setSelectedThreadId(undefined);
    }
  }

  async function togglePresetRoutine(presetId: AssistantRoutinePresetId, enabled: boolean) {
    if (!environmentId || !assistantModel) return;
    const preset = ASSISTANT_ROUTINE_PRESETS.find((candidate) => candidate.id === presetId);
    if (!preset) return;
    setRoutineBusyId(presetId);
    setError(null);
    try {
      const existing = routines.find((task) => task.prompt.includes(preset.marker)) ?? null;
      if (existing) {
        const result = await setScheduledTaskEnabled({
          environmentId,
          input: { id: existing.id, enabled },
        });
        if (result._tag !== "Success") setError(gt("Could not update the routine."));
        return;
      }
      const project = await ensureProject();
      if (!project) return;
      const result = await upsertScheduledTask({
        environmentId,
        input: buildAssistantRoutineUpsertInput({
          preset,
          projectId: project.id,
          threadId: activeThreadId,
          modelSelection: assistantModel,
          enabled,
          creationSource: "mobile",
        }),
      });
      if (result._tag !== "Success") setError(gt("Could not save the routine."));
    } finally {
      setRoutineBusyId(null);
    }
  }

  async function toggleRoutine(task: ScheduledTask, enabled: boolean) {
    if (!environmentId) return;
    setRoutineBusyId(task.id);
    try {
      const result = await setScheduledTaskEnabled({
        environmentId,
        input: { id: task.id, enabled },
      });
      if (result._tag !== "Success") setError(gt("Could not update the routine."));
    } finally {
      setRoutineBusyId(null);
    }
  }

  async function runRoutineNow(task: ScheduledTask) {
    if (!environmentId) return;
    setRoutineBusyId(task.id);
    try {
      const result = await runScheduledTaskNow({
        environmentId,
        input: { id: task.id },
      });
      if (result._tag === "Success") {
        if (task.threadId) setSelectedThreadId(task.threadId);
        setView("chat");
      } else {
        setError(gt("Could not start the routine right now."));
      }
    } finally {
      setRoutineBusyId(null);
    }
  }

  async function deleteRoutine(task: ScheduledTask) {
    if (!environmentId) return;
    setRoutineBusyId(task.id);
    try {
      const result = await deleteScheduledTask({
        environmentId,
        input: { id: task.id },
      });
      if (result._tag !== "Success") setError(gt("Could not delete the routine."));
    } finally {
      setRoutineBusyId(null);
    }
  }

  const hasConnectingEnabledHost = enabledEnvironments.some(
    (env) =>
      env.connectionState === "available" ||
      env.connectionState === "connecting" ||
      env.connectionState === "reconnecting",
  );

  const hasOlderConnectedServer =
    !environmentId &&
    enabledEnvironments.some(
      (env) =>
        env.connectionState === "connected" &&
        !configs.get(env.environmentId)?.assistantWorkspaceRoot,
    );

  let immediateStatusNotice: string | null = null;
  let transientStatusNotice: string | null = null;
  if (selectedHost) {
    if (selectedHost.connectionState === "offline") {
      immediateStatusNotice = gt("You are offline");
    } else if (selectedHost.connectionState === "unsupported") {
      immediateStatusNotice = gt("Client not supported");
    } else if (selectedHost.connectionState === "error") {
      transientStatusNotice = gt("{environment} is unavailable", {
        environment: selectedHost.environmentLabel,
      });
    } else if (
      selectedHost.connectionState === "available" ||
      selectedHost.connectionState === "connecting" ||
      selectedHost.connectionState === "reconnecting"
    ) {
      transientStatusNotice = gt("Reconnecting to {environment}...", {
        environment: selectedHost.environmentLabel,
      });
    }
  } else if (!connectionsReady || !shellCachesRead || hasConnectingEnabledHost) {
    transientStatusNotice = gt("Connecting to your computer…");
  } else if (
    enabledEnvironments.some((env) => {
      const config = configs.get(env.environmentId);
      return config?.settings.assistantEnabled === false && Boolean(config.assistantWorkspaceRoot);
    })
  ) {
    immediateStatusNotice = gt(
      "The Assistant is turned off. Turn on “Run the Assistant” in Settings for the computer that should run it.",
    );
  } else if (hasOlderConnectedServer) {
    immediateStatusNotice = gt("Update AgentDock on your Mac to enable the always-on Assistant.");
  } else {
    immediateStatusNotice = gt("Connect a computer with AgentDock and Claude to use Assistant.");
  }

  const delayedStatusNotice = useDelayedStatus(
    "assistant:status",
    transientStatusNotice,
    QUIET_STATUS_DELAY_MS,
  );
  const statusNotice = immediateStatusNotice ?? delayedStatusNotice;

  return {
    view,
    setView,
    hosts,
    selectedHost,
    selectHost: (id: EnvironmentId) => {
      setPickedHostId(id);
      setSelectedThreadId(undefined);
    },
    environmentId,
    hostConnectionState,
    config,
    canSend,
    canOperate,
    assistantThreads,
    activeThreadId,
    activeThreadRef,
    activeThreadShell,
    activeThreadBusy,
    isHydratingActiveThread,
    visibleTurnItems,
    briefing,
    subagents,
    pendingApprovals,
    pendingUserInputs,
    childApprovals,
    activeQueuedMessages,
    tasks,
    attentionCount,
    activeTaskCount,
    routines,
    routineBusyId,
    respondingApprovalId,
    respondingUserInputId,
    draftKey,
    draftText: draft.text,
    setText: (value: string) => setComposerDraftText(draftKey, value),
    editorRef,
    blurComposer,
    collapseComposer,
    attachmentActions,
    removeAttachment: (id: string) => removeComposerDraftAttachment(draftKey, id),
    about: sourceShell?.title ?? null,
    error,
    clearError: () => setError(null),
    statusNotice,
    openThread,
    selectConversation,
    sendFromComposer,
    sendPrompt,
    respondToApproval,
    respondToChildApproval,
    respondToUserInput,
    dismissUserInput,
    stopAssistant,
    stopTask,
    deleteConversation,
    togglePresetRoutine,
    toggleRoutine,
    runRoutineNow,
    deleteRoutine,
  };
}
