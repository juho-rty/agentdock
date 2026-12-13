import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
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
  DEFAULT_PROVIDER_INTERACTION_MODE,
  ProviderDriverKind,
  type EnvironmentId,
  type ModelSelection,
  type OrchestrationV2RunStatus,
  type OrchestrationV2Subagent,
  type ProviderApprovalDecision,
  type ProviderUserInputAnswers,
  type RuntimeRequestId,
  type ScheduledTask,
  type ScopedThreadRef,
  type ServerConfig,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { latestAssistantBriefing } from "@t3tools/shared/assistantBriefing";
import {
  ASSISTANT_ROUTINE_PRESETS,
  buildAssistantRoutineUpsertInput,
  type AssistantRoutinePresetId,
} from "@t3tools/shared/assistantRoutines";
import { isAssistantOpus, isAssistantSonnet } from "@t3tools/shared/assistantRouting";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { newMessageId, newThreadId } from "../../lib/utils";
import { useProjects, useQuietThreadShells, useServerConfigs } from "../../state/entities";
import {
  useEnvironmentProviders,
  useEnvironments,
  usePrimaryEnvironmentId,
  type EnvironmentPresentation,
} from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  threadEnvironment,
  useEnvironmentThread,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { resolveAssistantHost } from "./assistantHost.logic";

export type AssistantViewTab = "chat" | "tasks";

export type AssistantSubagentSummary = Pick<
  OrchestrationV2Subagent,
  | "id"
  | "threadId"
  | "childThreadId"
  | "model"
  | "modelSelection"
  | "driver"
  | "providerInstanceId"
  | "title"
  | "prompt"
  | "status"
  | "progress"
  | "result"
  | "startedAt"
  | "completedAt"
  | "remoteChild"
>;

export interface WebAssistantTaskEntry {
  readonly subagent: AssistantSubagentSummary;
  readonly childApproval: ChildThreadApproval | null;
  readonly isActive: boolean;
  readonly needsAttention: boolean;
  readonly targetProjectName: string | null;
  readonly targetEnvironmentLabel: string | null;
  readonly targetThreadRef: ScopedThreadRef | null;
}

const EMPTY_PENDING_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };
const EMPTY_THREAD_ATOM = Atom.make(null).pipe(Atom.withLabel("web-assistant:empty-thread"));
const EMPTY_REQUESTS_ATOM = Atom.make<PendingThreadRequests>(EMPTY_PENDING_REQUESTS).pipe(
  Atom.withLabel("web-assistant:empty-requests"),
);
const EMPTY_CHILD_APPROVALS_ATOM = Atom.make<ReadonlyArray<ChildThreadApproval>>([]).pipe(
  Atom.withLabel("web-assistant:empty-child-approvals"),
);

function isRunActiveStatus(status: OrchestrationV2RunStatus | string | null | undefined): boolean {
  return (
    status === "queued" ||
    status === "preparing" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

function selectAssistantClaudeModel(
  config: Pick<ServerConfig, "assistantOpus"> | null | undefined,
  providers: ReadonlyArray<ServerProvider> | undefined,
): ModelSelection | null {
  if (!config || !providers) return null;
  const candidates: Array<{
    readonly selection: ModelSelection;
    readonly isPrimary: boolean;
    readonly isDefault: boolean;
  }> = [];

  for (const provider of providers) {
    if (
      provider.driver !== "claudeAgent" ||
      !provider.enabled ||
      provider.availability === "unavailable" ||
      provider.status === "error" ||
      provider.supportsTextGeneration === false
    ) {
      continue;
    }
    const blocked = new Set(provider.updateRequiredModels?.map((m) => m.slug) ?? []);
    const isPrimary = provider.instanceId === "claudeAgent";
    for (const model of provider.models) {
      if (
        model.isLegacy ||
        model.isCustom ||
        model.supportsTextGeneration === false ||
        blocked.has(model.slug)
      ) {
        continue;
      }
      candidates.push({
        selection: { instanceId: provider.instanceId, model: model.slug },
        isPrimary,
        isDefault: Boolean(model.isDefault),
      });
    }
  }

  if (candidates.length === 0) return null;
  const opus = config.assistantOpus
    ? candidates.filter((c) => isAssistantOpus(c.selection.model))
    : [];
  const sonnet = candidates.filter((c) => isAssistantSonnet(c.selection.model));
  const fits = opus.length > 0 ? opus : sonnet.length > 0 ? sonnet : candidates;
  const primary = fits.filter((c) => c.isPrimary);
  const pool = primary.length > 0 ? primary : fits;
  return (pool.find((c) => c.isDefault) ?? pool[0])?.selection ?? null;
}

export function useWebPersistentAssistant() {
  const gt = useGT();
  const messages = useMessages();
  const [view, setView] = useState<AssistantViewTab>("chat");
  const preferredHostId = useClientSettings((settings) => settings.assistantHostEnvironmentId);
  // undefined = default to the ongoing main Assistant thread; null = fresh side conversation.
  const [selectedThreadId, setSelectedThreadId] = useState<ThreadId | null | undefined>(undefined);
  const [draftText, setDraftText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [respondingApprovalId, setRespondingApprovalId] = useState<RuntimeRequestId | null>(null);
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);
  const [routineBusyId, setRoutineBusyId] = useState<string | null>(null);

  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const configs = useServerConfigs();
  const providersByEnvironment = useEnvironmentProviders();
  const projects = useProjects();
  const allShells = useQuietThreadShells();

  const connected = environments.filter(
    (env) => env.entry.enabled && env.connection.phase === "connected",
  );
  const readable = useEnvironmentsWithScope(connected, AuthOrchestrationReadScope);
  const writable = useEnvironmentsWithScope(connected, AuthOrchestrationOperateScope);

  const capable = connected.filter((env) => {
    if (!readable.has(env.environmentId) || !writable.has(env.environmentId)) return false;
    const config = configs.get(env.environmentId);
    return Boolean(
      config?.assistantWorkspaceRoot &&
      selectAssistantClaudeModel(config, providersByEnvironment.get(env.environmentId)),
    );
  });
  const hosts: ReadonlyArray<EnvironmentPresentation> = capable.filter(
    (env) => configs.get(env.environmentId)?.settings.assistantEnabled,
  );

  const hostResolution = resolveAssistantHost({
    preferredHostId,
    hosts,
    primaryEnvironmentId,
    environments: environments.map((env) => ({
      environmentId: env.environmentId,
      label: env.label,
      enabled: env.entry.enabled,
      phase: env.connection.phase,
    })),
  });
  const selectedHost = hostResolution.kind === "ready" ? hostResolution.host : null;
  const unreachableHost = hostResolution.kind === "unreachable" ? hostResolution : null;

  function chooseHost(id: EnvironmentId | null) {
    void updateClientSettings({
      assistantHostEnvironmentId: id === primaryEnvironmentId ? null : id,
    });
    setSelectedThreadId(undefined);
    setError(null);
  }

  const environmentId = selectedHost?.environmentId ?? null;
  const serverConfig = environmentId ? (configs.get(environmentId) ?? null) : null;
  const hostProviders = environmentId ? providersByEnvironment.get(environmentId) : undefined;
  const assistantModel = selectAssistantClaudeModel(serverConfig, hostProviders);

  const assistantProject = environmentId
    ? (projects.find(
        (project) =>
          project.environmentId === environmentId &&
          project.isAssistant === true &&
          project.archivedAt == null,
      ) ?? null)
    : null;

  const assistantThreads =
    !environmentId || !assistantProject
      ? []
      : allShells
          .filter(
            (shell) =>
              shell.environmentId === environmentId &&
              shell.projectId === assistantProject.id &&
              shell.deletedAt === null &&
              shell.archivedAt === null,
          )
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const activeThreadId: ThreadId | null =
    selectedThreadId === null
      ? null
      : selectedThreadId !== undefined
        ? selectedThreadId
        : (assistantThreads[0]?.id ?? null);

  const activeThreadShell =
    activeThreadId && environmentId
      ? (assistantThreads.find((t) => t.id === activeThreadId) ?? null)
      : null;

  const activeThreadRef: ScopedThreadRef | null =
    environmentId && activeThreadId ? scopeThreadRef(environmentId, activeThreadId) : null;

  // Subscribe to the live thread detail projection.
  useEnvironmentThread(environmentId, activeThreadId);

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

  // A fresh conversation shows the main thread's latest briefing when it is already loaded.
  const mainThreadRef =
    environmentId && assistantThreads[0] && assistantThreads[0].id !== activeThreadId
      ? scopeThreadRef(environmentId, assistantThreads[0].id)
      : null;
  const mainThreadDetail = useAtomValue(
    mainThreadRef ? environmentThreadDetails.threadAtom(mainThreadRef) : EMPTY_THREAD_ATOM,
  );

  const projection = threadDetail?.projection ?? null;
  const visibleTurnItems = projection?.visibleTurnItems ?? [];
  const briefing =
    latestAssistantBriefing(visibleTurnItems) ??
    latestAssistantBriefing(mainThreadDetail?.projection?.visibleTurnItems ?? []);
  const subagents = projection?.subagents ?? [];
  const pendingApprovals = pendingRequests?.approvals ?? [];
  const pendingUserInputs = pendingRequests?.userInputs ?? [];

  const activeThreadBusy =
    sending ||
    Boolean(
      activeThreadShell &&
      (isRunActiveStatus(activeThreadShell.source.activityRunStatus) ||
        isRunActiveStatus(activeThreadShell.source.status)),
    ) ||
    Boolean(projection?.runs.some((run) => isRunActiveStatus(run.status)));

  const projectNameByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
  );
  const envLabelById = new Map(environments.map((env) => [env.environmentId, env.label] as const));

  // Aggregate delegated tasks from the active Assistant thread plus any child shells across Assistant threads.
  const tasks: ReadonlyArray<WebAssistantTaskEntry> = (() => {
    if (!environmentId) return [];
    const approvalByChildKey = new Map<string, ChildThreadApproval>();
    for (const entry of childApprovals) {
      approvalByChildKey.set(scopedThreadKey(entry.thread), entry);
    }
    const shellByKey = new Map(
      allShells.map(
        (shell) => [scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id)), shell] as const,
      ),
    );
    const seen = new Set<string>();
    const entries: WebAssistantTaskEntry[] = [];

    const pushSubagent = (subagent: AssistantSubagentSummary) => {
      const targetThreadRef: ScopedThreadRef | null = subagent.remoteChild
        ? scopeThreadRef(subagent.remoteChild.environmentId, subagent.remoteChild.threadId)
        : subagent.childThreadId
          ? scopeThreadRef(environmentId, subagent.childThreadId)
          : null;
      const dedupeKey = targetThreadRef ? scopedThreadKey(targetThreadRef) : subagent.id;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      const childShell = targetThreadRef ? (shellByKey.get(dedupeKey) ?? null) : null;
      const childApproval = targetThreadRef ? (approvalByChildKey.get(dedupeKey) ?? null) : null;
      const shellActive =
        childShell !== null &&
        (isRunActiveStatus(childShell.source.activityRunStatus) ||
          isRunActiveStatus(childShell.source.status));
      const isActive = isActiveSubagentStatus(subagent.status) || shellActive;
      const needsAttention =
        childApproval !== null ||
        childShell?.hasPendingApprovals === true ||
        childShell?.hasPendingUserInput === true;
      const targetProjectName = childShell
        ? (projectNameByKey.get(`${childShell.environmentId}:${childShell.projectId}`) ?? null)
        : null;
      const targetEnvironmentLabel =
        subagent.remoteChild?.label ||
        (targetThreadRef && targetThreadRef.environmentId !== environmentId
          ? (envLabelById.get(targetThreadRef.environmentId) ?? null)
          : null);
      entries.push({
        subagent,
        childApproval,
        isActive,
        needsAttention,
        targetProjectName,
        targetEnvironmentLabel,
        targetThreadRef,
      });
    };

    for (const subagent of [...subagents].reverse()) {
      pushSubagent(subagent);
    }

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
      const key = scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id));
      if (seen.has(key)) continue;
      const shellActive =
        isRunActiveStatus(shell.source.activityRunStatus) || isRunActiveStatus(shell.source.status);
      const status = shellActive
        ? "running"
        : shell.source.status === "failed"
          ? "failed"
          : shell.source.status === "cancelled"
            ? "cancelled"
            : shell.source.status === "interrupted"
              ? "interrupted"
              : "completed";
      const driver =
        providersByEnvironment
          .get(shell.environmentId)
          ?.find((p) => p.instanceId === shell.modelSelection.instanceId)?.driver ??
        ProviderDriverKind.make("claudeAgent");
      pushSubagent({
        id: `shell:${shell.id}` as OrchestrationV2Subagent["id"],
        threadId: shell.lineage.parentThreadId,
        childThreadId: shell.environmentId === environmentId ? shell.id : null,
        model: shell.modelSelection.model,
        modelSelection: shell.modelSelection,
        driver,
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
                label: envLabelById.get(shell.environmentId) ?? "",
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
  })();

  const taskByChildKey = new Map<string, WebAssistantTaskEntry>();
  for (const entry of tasks) {
    if (entry.targetThreadRef) {
      taskByChildKey.set(scopedThreadKey(entry.targetThreadRef), entry);
    }
    taskByChildKey.set(entry.subagent.id, entry);
    if (entry.subagent.childThreadId) {
      taskByChildKey.set(entry.subagent.childThreadId, entry);
    }
  }

  const attentionCount =
    pendingApprovals.length +
    pendingUserInputs.length +
    tasks.filter((entry) => entry.needsAttention).length;
  const activeTaskCount = tasks.filter((entry) => entry.isActive).length;

  // Proactive routines (ScheduledTaskService) scoped to the Assistant project.
  const scheduledQuery = useEnvironmentQuery(
    environmentId ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
    messages,
  );
  const routines: ReadonlyArray<ScheduledTask> = !assistantProject
    ? []
    : (scheduledQuery.data?.tasks ?? []).filter((task) => task.projectId === assistantProject.id);

  // Commands
  const openAssistantProject = useAtomCommand(projectEnvironment.openAssistant, {
    reportFailure: false,
  });
  const startTurnCmd = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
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

  async function sendText(rawText: string, clearDraft = false): Promise<boolean> {
    if (!environmentId || !assistantModel) {
      setError(gt("Connect a computer with the latest AgentDock and Claude."));
      return false;
    }
    const text = rawText.trim();
    if (!text) return false;

    setError(null);
    if (clearDraft) setDraftText("");

    // Conversational revision when an approval card is pending (Claude Duet pattern).
    if (activeThreadRef && pendingApprovals.length > 0 && pendingUserInputs.length === 0) {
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
        const sent = await sendApprovalFeedback(approval, text, respond);
        if (!sent) {
          setError(gt("Could not send your revision. Try again."));
          return false;
        }
        return true;
      }
      const declined = await declinePendingApprovals(pendingApprovals, respond);
      if (!declined) {
        setError(gt("Could not send your revision. Try again."));
        return false;
      }
    }

    setSending(true);
    try {
      const createdAt = new Date().toISOString();
      if (activeThreadId) {
        const result = await startTurnCmd({
          environmentId,
          input: {
            threadId: activeThreadId,
            message: {
              messageId: newMessageId(),
              role: "user",
              text,
              attachments: [],
            },
            modelSelection: assistantModel,
            runtimeMode: "full-access",
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            dispatchMode: activeThreadBusy ? "queue" : "auto",
            createdAt,
          },
        });
        if (result._tag !== "Success") {
          setError(gt("Could not send your message. Try again."));
          return false;
        }
        return true;
      }

      const project = await ensureProject();
      if (!project) return false;

      const threadId = newThreadId();
      const title = text.split("\n")[0]?.slice(0, 72) || "Assistant";
      setSelectedThreadId(threadId);
      const result = await startTurnCmd({
        environmentId,
        input: {
          threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text,
            attachments: [],
          },
          modelSelection: assistantModel,
          titleSeed: title,
          runtimeMode: "full-access",
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          bootstrap: {
            createThread: {
              projectId: project.id,
              title,
              modelSelection: assistantModel,
              runtimeMode: "full-access",
              interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          createdAt,
        },
      });
      if (result._tag !== "Success") {
        setSelectedThreadId(undefined);
        setError(gt("Could not start the Assistant conversation."));
        return false;
      }
      return true;
    } finally {
      setSending(false);
    }
  }

  async function respondToApproval(
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    targetRef?: ScopedThreadRef,
  ) {
    const ref = targetRef ?? activeThreadRef;
    if (!ref) return;
    setError(null);
    setRespondingApprovalId(requestId);
    try {
      const result = await respondToApprovalCmd({
        environmentId: ref.environmentId,
        input: { threadId: ref.threadId, requestId, decision },
      });
      if (result._tag !== "Success") {
        setError(gt("Could not submit your approval decision."));
      }
    } finally {
      setRespondingApprovalId(null);
    }
  }

  async function respondToUserInput(
    requestId: RuntimeRequestId,
    answers: ProviderUserInputAnswers,
  ) {
    if (!activeThreadRef) return;
    setError(null);
    setRespondingUserInputId(requestId);
    try {
      const result = await respondToUserInputCmd({
        environmentId: activeThreadRef.environmentId,
        input: { threadId: activeThreadRef.threadId, requestId, answers },
      });
      if (result._tag !== "Success") {
        setError(gt("Could not send your answer."));
      }
    } finally {
      setRespondingUserInputId(null);
    }
  }

  async function dismissUserInput(requestId: RuntimeRequestId) {
    if (!activeThreadRef) return;
    setError(null);
    setRespondingUserInputId(requestId);
    try {
      await dismissUserInputCmd({
        environmentId: activeThreadRef.environmentId,
        input: { threadId: activeThreadRef.threadId, requestId },
      });
    } finally {
      setRespondingUserInputId(null);
    }
  }

  async function stopActiveTurn() {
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
    await deleteThreadCmd({ environmentId, input: { threadId } });
    if (activeThreadId === threadId) {
      setSelectedThreadId(undefined);
    }
  }

  async function togglePresetRoutine(
    presetId: AssistantRoutinePresetId,
    enabled: boolean,
    existing: ScheduledTask | null,
  ) {
    if (!environmentId || !assistantModel) {
      setError(gt("Connect a computer with the latest AgentDock and Claude."));
      return;
    }
    const preset = ASSISTANT_ROUTINE_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setError(null);
    setRoutineBusyId(presetId);
    try {
      if (existing) {
        const result = await setScheduledTaskEnabled({
          environmentId,
          input: { id: existing.id, enabled },
        });
        if (result._tag !== "Success") {
          setError(gt("Could not update routine."));
        }
        return;
      }
      if (!enabled) return;
      const project = await ensureProject();
      if (!project) return;
      const payload = buildAssistantRoutineUpsertInput({
        preset,
        projectId: project.id,
        modelSelection: assistantModel,
        threadId: activeThreadId,
        creationSource: "web",
        enabled: true,
      });
      const result = await upsertScheduledTask({ environmentId, input: payload });
      if (result._tag !== "Success") {
        setError(gt("Could not create routine."));
      }
    } finally {
      setRoutineBusyId(null);
    }
  }

  async function toggleRoutineEnabled(task: ScheduledTask, enabled: boolean) {
    if (!environmentId) return;
    setError(null);
    setRoutineBusyId(task.id);
    try {
      const result = await setScheduledTaskEnabled({
        environmentId,
        input: { id: task.id, enabled },
      });
      if (result._tag !== "Success") {
        setError(gt("Could not update routine."));
      }
    } finally {
      setRoutineBusyId(null);
    }
  }

  async function runRoutineNow(task: ScheduledTask) {
    if (!environmentId) return;
    setError(null);
    setRoutineBusyId(task.id);
    try {
      const result = await runScheduledTaskNow({
        environmentId,
        input: { id: task.id },
      });
      if (result._tag !== "Success") {
        setError(gt("Could not run routine now."));
      } else {
        setView("chat");
      }
    } finally {
      setRoutineBusyId(null);
    }
  }

  async function deleteRoutine(task: ScheduledTask) {
    if (!environmentId) return;
    setError(null);
    setRoutineBusyId(task.id);
    try {
      const result = await deleteScheduledTask({
        environmentId,
        input: { id: task.id },
      });
      if (result._tag !== "Success") {
        setError(gt("Could not delete routine."));
      }
    } finally {
      setRoutineBusyId(null);
    }
  }

  return {
    view,
    setView,
    hosts,
    selectedHost,
    unreachableHost,
    selectHost: (id: EnvironmentId) => chooseHost(id),
    canUseThisComputer: hosts.some((host) => host.environmentId === primaryEnvironmentId),
    switchToThisComputer: () => chooseHost(null),
    environmentId,
    assistantProject,
    assistantModel,
    assistantThreads,
    activeThreadId,
    activeThreadRef,
    activeThreadShell,
    selectConversation: (threadId: ThreadId | null) => {
      setSelectedThreadId(threadId);
      setError(null);
      setView("chat");
    },
    deleteConversation,
    visibleTurnItems,
    briefing,
    tasks,
    taskByChildKey,
    pendingApprovals,
    pendingUserInputs,
    attentionCount,
    activeTaskCount,
    activeThreadBusy,
    routines,
    routineBusyId,
    draftText,
    setDraftText,
    error,
    clearError: () => setError(null),
    respondingApprovalId,
    respondingUserInputId,
    sendText,
    respondToApproval,
    respondToUserInput,
    dismissUserInput,
    stopActiveTurn,
    stopTask,
    togglePresetRoutine,
    toggleRoutineEnabled,
    runRoutineNow,
    deleteRoutine,
    hasConnectedHosts: connected.length > 0,
    /** A computer could run the Assistant but has it switched off in its settings. */
    turnedOff: hosts.length === 0 && capable.length > 0,
  };
}
