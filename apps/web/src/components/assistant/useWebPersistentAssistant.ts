import { useAtomValue } from "@effect/atom-react";
import {
  assistantPendingMessages,
  assistantTaskCalendarMessage,
  selectAssistantConversationThreads,
} from "@t3tools/client-runtime/assistant-feed";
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
  ChatAttachmentId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  ProviderDriverKind,
  type AssistantEmailApprovalEdit,
  type AssistantModelPickAnswerInput,
  type AssistantModelPickId,
  type AssistantModelPickRequest,
  type AssistantTask,
  type AssistantTaskCreateInput,
  type AssistantTaskStep,
  type AssistantTaskUpdateInput,
  type ChatAttachment,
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
  type UploadChatAttachment,
} from "@t3tools/contracts";
import { latestAssistantBriefing } from "@t3tools/shared/assistantBriefing";
import {
  ASSISTANT_ROUTINE_PRESETS,
  buildAssistantRoutineUpsertInput,
  type AssistantRoutinePresetId,
} from "@t3tools/shared/assistantRoutines";
import { isAssistantOpus, isAssistantSonnet } from "@t3tools/shared/assistantRouting";
import {
  assistantTaskTitleCacheKey,
  parseAssistantTaskInputsFromText,
  sanitizeGeneratedAssistantTaskTitle,
  shouldRefineAssistantTaskTitle,
  type AssistantTaskDraftCandidate,
} from "@t3tools/shared/assistantTaskDraft";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { restoreAssistantDraftText, setAssistantDraftText } from "./assistantDraftStore";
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
import {
  assistantTaskDetailFromTask,
  type AssistantSubagentSummary,
  type AssistantTaskDetail,
  type AssistantViewTab,
  type WebAssistantTaskEntry,
} from "./assistantPage.logic";

interface AssistantLocalSend {
  readonly key: string;
  readonly messageId: string;
  readonly threadId: ThreadId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly previewUrls?: Readonly<Record<string, string>> | undefined;
}

export interface AssistantSendOptions {
  /** Typed into the composer: while an approval waits, the text revises or declines it. */
  readonly reply?: boolean;
  readonly clearDraft?: boolean;
  readonly attachments?: ReadonlyArray<UploadChatAttachment>;
}

const EMPTY_PENDING_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };
const EMPTY_ROUTINES: ReadonlyArray<ScheduledTask> = [];
const EMPTY_ASSISTANT_THREADS: ReadonlyArray<never> = [];
const EMPTY_QUEUED_RUNS: ReadonlyArray<never> = [];
const EMPTY_TURN_ITEMS: ReadonlyArray<never> = [];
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
  // Tracks a newly bootstrapped single Assistant thread until its shell arrives from the server.
  const [bootstrappedThreadId, setBootstrappedThreadId] = useState<ThreadId | null>(null);
  const [sending, setSending] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const [syncingReminders, setSyncingReminders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [respondingApprovalId, setRespondingApprovalId] = useState<RuntimeRequestId | null>(null);
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);
  const [respondingModelPickId, setRespondingModelPickId] = useState<AssistantModelPickId | null>(
    null,
  );
  const [routineBusyId, setRoutineBusyId] = useState<string | null>(null);
  const [taskBusyId, setTaskBusyId] = useState<string | null>(null);
  const [suggestedTitles, setSuggestedTitles] = useState<Readonly<Record<string, string>>>({});
  const cachedTitlesRef = useRef<Record<string, string>>({});
  const inflightTitleKeysRef = useRef(new Set<string>());
  // Sends the server has not confirmed yet, so they show in the feed right away.
  const [localSends, setLocalSends] = useState<ReadonlyArray<AssistantLocalSend>>([]);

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
    setBootstrappedThreadId(null);
    setError(null);
  }

  const environmentId = selectedHost?.environmentId ?? null;
  const draftKey = environmentId ?? "default";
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

  // Proactive routines (ScheduledTaskService) scoped to the Assistant project.
  const scheduledQuery = useEnvironmentQuery(
    environmentId ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
    messages,
  );
  const routines: ReadonlyArray<ScheduledTask> = !assistantProject
    ? EMPTY_ROUTINES
    : (scheduledQuery.data?.tasks ?? EMPTY_ROUTINES).filter(
        (task) => task.projectId === assistantProject.id,
      );

  const assistantThreads =
    !environmentId || !assistantProject
      ? EMPTY_ASSISTANT_THREADS
      : selectAssistantConversationThreads(
          allShells.filter(
            (shell) =>
              shell.environmentId === environmentId && shell.projectId === assistantProject.id,
          ),
          routines,
        );

  const activeThreadId: ThreadId | null = assistantThreads[0]?.id ?? bootstrappedThreadId;

  const activeThreadShell =
    activeThreadId && environmentId
      ? (assistantThreads.find((t) => t.id === activeThreadId) ?? null)
      : null;

  const activeThreadRef: ScopedThreadRef | null =
    environmentId && activeThreadId ? scopeThreadRef(environmentId, activeThreadId) : null;

  // Subscribe to the live thread detail projection.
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
  const queueWorkflow = useAtomValue(
    activeThreadRef
      ? environmentThreadDetails.queueWorkflowAtom(activeThreadRef)
      : EMPTY_THREAD_ATOM,
  );

  const projection = threadDetail?.projection ?? null;
  const visibleTurnItems = projection?.visibleTurnItems ?? EMPTY_TURN_ITEMS;
  const briefing = latestAssistantBriefing(visibleTurnItems);
  const subagents = projection?.subagents ?? EMPTY_TURN_ITEMS;
  const pendingApprovals = pendingRequests?.approvals ?? EMPTY_PENDING_REQUESTS.approvals;
  const pendingUserInputs = pendingRequests?.userInputs ?? EMPTY_PENDING_REQUESTS.userInputs;
  const knownMessageIds = new Set<string>(projection?.messages.map((message) => message.id));
  const activeLocalSends = localSends.filter((send) => send.threadId === activeThreadId);
  const pendingMessages = assistantPendingMessages({
    queuedRuns: queueWorkflow?.queuedRuns ?? EMPTY_QUEUED_RUNS,
    local: activeLocalSends,
    knownMessageIds,
  });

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
  const mutableTasks: WebAssistantTaskEntry[] = [];
  if (environmentId) {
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
      const effectiveSubagent =
        shellActive && !isActiveSubagentStatus(subagent.status)
          ? {
              ...subagent,
              status: "running" as const,
              result: null,
              completedAt: null,
            }
          : subagent;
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
      mutableTasks.push({
        subagent: effectiveSubagent,
        childApproval,
        isActive,
        needsAttention,
        targetProjectName,
        targetEnvironmentLabel,
        targetThreadRef,
      });
    };

    const prioritizedSubagents = [
      ...[...subagents].reverse().filter((subagent) => isActiveSubagentStatus(subagent.status)),
      ...[...subagents].reverse().filter((subagent) => !isActiveSubagentStatus(subagent.status)),
    ];
    for (const subagent of prioritizedSubagents) {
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

    mutableTasks.sort((a, b) => {
      if (a.needsAttention !== b.needsAttention) return a.needsAttention ? -1 : 1;
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return String(b.subagent.startedAt ?? "").localeCompare(String(a.subagent.startedAt ?? ""));
    });
  }
  const tasks: ReadonlyArray<WebAssistantTaskEntry> = mutableTasks;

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

  // Servers without Assistant tasks fail this subscription; the views then leave tasks out.
  const assistantTasksQuery = useEnvironmentQuery(
    environmentId ? serverEnvironment.assistantTasksLive({ environmentId, input: {} }) : null,
    messages,
  );
  const assistantTasks: ReadonlyArray<AssistantTask> = assistantTasksQuery.data?.tasks ?? [];
  const pendingModelPicks: ReadonlyArray<AssistantModelPickRequest> =
    assistantTasksQuery.data?.pendingModelPicks ?? [];

  const attentionCount =
    pendingApprovals.length +
    pendingUserInputs.length +
    pendingModelPicks.length +
    tasks.filter((entry) => entry.needsAttention).length;
  const activeTaskCount = tasks.filter((entry) => entry.isActive).length;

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
  const loadEarlierHistoryCmd = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    reportFailure: false,
  });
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
  const createAssistantTaskCmd = useAtomCommand(serverEnvironment.createAssistantTask, {
    reportFailure: false,
  });
  const updateAssistantTaskCmd = useAtomCommand(serverEnvironment.updateAssistantTask, {
    reportFailure: false,
  });
  const deleteAssistantTaskCmd = useAtomCommand(serverEnvironment.deleteAssistantTask, {
    reportFailure: false,
  });
  const syncAssistantRemindersCmd = useAtomCommand(serverEnvironment.syncAssistantReminders, {
    reportFailure: false,
  });
  const suggestAssistantTaskTitlesCmd = useAtomCommand(
    serverEnvironment.suggestAssistantTaskTitles,
    {
      reportFailure: false,
    },
  );
  const answerAssistantModelPickCmd = useAtomCommand(serverEnvironment.answerAssistantModelPick, {
    reportFailure: false,
  });

  async function answerModelPick(input: AssistantModelPickAnswerInput) {
    if (!environmentId) return;
    setError(null);
    setRespondingModelPickId(input.id);
    const result = await answerAssistantModelPickCmd({ environmentId, input }).finally(() =>
      setRespondingModelPickId((current) => (current === input.id ? null : current)),
    );
    if (result._tag !== "Success") {
      setError(gt("Could not submit your model choice. Try again."));
    }
  }

  async function suggestTaskTitles(
    candidates: ReadonlyArray<AssistantTaskDraftCandidate>,
  ): Promise<Readonly<Record<string, string>>> {
    if (!environmentId || candidates.length === 0) return {};
    const existing = cachedTitlesRef.current;
    const toFetch: Array<{
      readonly id: string;
      readonly title: string;
      readonly description?: string;
      readonly fallback: string;
    }> = [];
    const seenKeys = new Set<string>();
    for (const candidate of candidates) {
      const sourceTitle = candidate.rawTitle ?? candidate.title;
      if (!shouldRefineAssistantTaskTitle(sourceTitle, candidate.title, candidate.description)) {
        continue;
      }
      const key = assistantTaskTitleCacheKey(candidate);
      if (
        existing[key] !== undefined ||
        inflightTitleKeysRef.current.has(key) ||
        seenKeys.has(key)
      ) {
        continue;
      }
      seenKeys.add(key);
      toFetch.push({
        id: key,
        title: sourceTitle,
        ...(candidate.description ? { description: candidate.description } : {}),
        fallback: candidate.title,
      });
    }
    if (toFetch.length === 0) return existing;
    for (const item of toFetch) inflightTitleKeysRef.current.add(item.id);
    const result = await suggestAssistantTaskTitlesCmd({
      environmentId,
      input: {
        items: toFetch.map(({ id, title, description }) => ({
          id,
          title,
          ...(description ? { description } : {}),
        })),
      },
    }).finally(() => {
      for (const item of toFetch) inflightTitleKeysRef.current.delete(item.id);
    });
    if (result._tag !== "Success") return existing;
    const updates: Record<string, string> = {};
    for (const item of toFetch) {
      const cleaned = sanitizeGeneratedAssistantTaskTitle(
        result.value.titles[item.id],
        item.fallback,
      );
      if (cleaned) updates[item.id] = cleaned;
    }
    if (Object.keys(updates).length === 0) return existing;
    const merged = { ...cachedTitlesRef.current, ...updates };
    cachedTitlesRef.current = merged;
    setSuggestedTitles(merged);
    return merged;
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

  /** Sends a message to the open conversation, or starts one. Resolves to its thread, or null. */
  async function sendText(
    rawText: string,
    options: AssistantSendOptions = {},
  ): Promise<ThreadId | null> {
    if (!environmentId || !assistantModel) {
      setError(gt("Connect a computer with the latest AgentDock and Claude."));
      return null;
    }
    const text = rawText.trim();
    const attachments = options.attachments ?? [];
    if (!text && attachments.length === 0) return null;

    setError(null);
    if (options.clearDraft) setAssistantDraftText(draftKey, "");
    const restoreDraft = () => {
      if (!options.clearDraft || !text) return;
      restoreAssistantDraftText(draftKey, text);
    };

    // Conversational revision when an approval card is pending (Claude Duet pattern).
    if (
      options.reply &&
      activeThreadRef &&
      pendingApprovals.length > 0 &&
      pendingUserInputs.length === 0 &&
      text
    ) {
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
          restoreDraft();
          setError(gt("Could not send your revision. Try again."));
          return null;
        }
        return activeThreadRef.threadId;
      }
      const declined = await declinePendingApprovals(pendingApprovals, respond);
      if (!declined) {
        restoreDraft();
        setError(gt("Could not send your revision. Try again."));
        return null;
      }
    }

    const messageId = newMessageId();
    const threadId = activeThreadId ?? newThreadId();
    const previewUrls: Record<string, string> = {};
    const localAttachments: Array<ChatAttachment> = attachments.map((file, index) => {
      const id = file.id ?? ChatAttachmentId.make(`${messageId}:att:${index}`);
      if (file.dataUrl) previewUrls[id] = file.dataUrl;
      return {
        type: "image",
        id,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        ...(file.source ? { source: file.source } : {}),
      };
    });
    setLocalSends((current) => [
      ...current.filter((send) => !knownMessageIds.has(send.messageId)),
      {
        key: messageId,
        messageId,
        threadId,
        text,
        attachments: localAttachments,
        ...(Object.keys(previewUrls).length > 0 ? { previewUrls } : {}),
      },
    ]);
    const failed = (message: string) => {
      setLocalSends((current) => current.filter((send) => send.key !== messageId));
      restoreDraft();
      setError(message);
      return null;
    };
    const message = { messageId, role: "user" as const, text, attachments };

    // Atom commands settle instead of rejecting, so `sending` always clears below.
    setSending(true);
    // oxlint-disable-next-line react/purity -- runs in an event handler (oxc#27309)
    const createdAt = new Date().toISOString();
    if (activeThreadId) {
      const result = await startTurnCmd({
        environmentId,
        input: {
          threadId: activeThreadId,
          message,
          modelSelection: assistantModel,
          runtimeMode: "full-access",
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          dispatchMode: "auto",
          createdAt,
        },
      });
      setSending(false);
      if (result._tag !== "Success") return failed(gt("Could not send your message. Try again."));
      return activeThreadId;
    }

    const project = await ensureProject();
    if (!project) {
      setSending(false);
      return failed(gt("Could not start the Assistant conversation."));
    }

    const title = (text || attachments[0]?.name || "").split("\n")[0]?.slice(0, 72) || "Assistant";
    setBootstrappedThreadId(threadId);
    const result = await startTurnCmd({
      environmentId,
      input: {
        threadId,
        message,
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
    setSending(false);
    if (result._tag !== "Success") {
      setBootstrappedThreadId(null);
      return failed(gt("Could not start the Assistant conversation."));
    }
    return threadId;
  }

  async function updateTask(input: AssistantTaskUpdateInput): Promise<boolean> {
    if (!environmentId) return false;
    setError(null);
    setTaskBusyId(input.id);
    const result = await updateAssistantTaskCmd({ environmentId, input });
    setTaskBusyId(null);
    if (result._tag === "Success") return true;
    setError(gt("Could not update the task."));
    return false;
  }

  /** Sends the task's start message to the open conversation and marks a saved task started. */
  async function startTask(detail: AssistantTaskDetail): Promise<boolean> {
    const threadId = await sendText(detail.startMessage);
    if (!threadId) return false;
    if (detail.task) await updateTask({ id: detail.task.id, status: "started", threadId });
    return true;
  }

  function setTaskDone(task: AssistantTask, done: boolean) {
    return updateTask({
      id: task.id,
      status: done ? "done" : task.threadId ? "started" : "suggested",
    });
  }

  function toggleTaskStep(task: AssistantTask, step: AssistantTaskStep) {
    return updateTask({ id: task.id, step: { id: step.id, done: !step.done } });
  }

  async function addStepToCalendar(task: AssistantTask, step: AssistantTaskStep) {
    if (!step.date) return false;
    return (
      (await sendText(assistantTaskCalendarMessage(task, { text: step.text, date: step.date }))) !==
      null
    );
  }

  async function deleteTask(task: AssistantTask, deleteReminder: boolean): Promise<boolean> {
    if (!environmentId) return false;
    setError(null);
    setTaskBusyId(task.id);
    const result = await deleteAssistantTaskCmd({
      environmentId,
      input: { id: task.id, deleteReminder },
    });
    setTaskBusyId(null);
    if (result._tag === "Success") return true;
    setError(gt("Could not delete the task."));
    return false;
  }

  async function createTask(
    input: AssistantTaskCreateInput,
    options?: { readonly start?: boolean },
  ): Promise<AssistantTask | null> {
    if (!environmentId) return null;
    setError(null);
    setCreatingTask(true);
    const result = await createAssistantTaskCmd({ environmentId, input });
    setCreatingTask(false);
    if (result._tag !== "Success") {
      setError(gt("Could not add the task."));
      return null;
    }
    const created = result.value.task;
    if (options?.start) {
      setView("chat");
      await startTask(assistantTaskDetailFromTask(created));
    }
    return created;
  }

  async function syncReminders(): Promise<boolean> {
    if (!environmentId) return false;
    setError(null);
    setSyncingReminders(true);
    const result = await syncAssistantRemindersCmd({ environmentId, input: {} });
    setSyncingReminders(false);
    if (result._tag !== "Success") {
      setError(gt("Could not sync Apple Reminders."));
      return false;
    }
    return true;
  }

  /** The Tasks view composer: saves each job entered right into To-dos and Reminders. */
  async function addTasksFromText(rawText: string): Promise<ReadonlyArray<AssistantTask>> {
    if (!environmentId) return [];
    const text = rawText.trim();
    if (!text) return [];
    const drafts = parseAssistantTaskInputsFromText(text);
    if (drafts.length === 0) return [];
    setError(null);
    setAssistantDraftText(draftKey, "");
    const titleMap = await suggestTaskTitles(drafts);
    const created: Array<AssistantTask> = [];
    for (const draft of drafts) {
      const refinedTitle = titleMap[assistantTaskTitleCacheKey(draft)] ?? draft.title;
      const task = await createTask({
        title: refinedTitle,
        ...(draft.summary ? { summary: draft.summary } : {}),
        ...(draft.description ? { description: draft.description } : {}),
        ...(draft.dueAt ? { dueAt: draft.dueAt } : {}),
        ...(draft.steps.length > 0 ? { steps: draft.steps.map((step) => ({ text: step })) } : {}),
      });
      if (!task) break;
      created.push(task);
    }
    if (created.length < drafts.length) {
      const remaining = drafts
        .slice(created.length)
        .map((draft) => (drafts.length > 1 ? `- ${draft.title}` : text))
        .join("\n");
      restoreAssistantDraftText(draftKey, remaining);
    }
    return created;
  }

  async function respondToApproval(
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    targetRef?: ScopedThreadRef,
    options?: { readonly editedEmail?: AssistantEmailApprovalEdit },
  ) {
    const ref = targetRef ?? activeThreadRef;
    if (!ref) return;
    setError(null);
    setRespondingApprovalId(requestId);
    const result = await respondToApprovalCmd({
      environmentId: ref.environmentId,
      input: {
        threadId: ref.threadId,
        requestId,
        decision,
        ...(options?.editedEmail === undefined ? {} : { editedEmail: options.editedEmail }),
      },
    });
    setRespondingApprovalId(null);
    if (result._tag !== "Success") {
      setError(gt("Could not submit your approval decision."));
    }
  }

  async function respondToUserInput(
    requestId: RuntimeRequestId,
    answers: ProviderUserInputAnswers,
  ) {
    if (!activeThreadRef) return;
    setError(null);
    setRespondingUserInputId(requestId);
    const result = await respondToUserInputCmd({
      environmentId: activeThreadRef.environmentId,
      input: { threadId: activeThreadRef.threadId, requestId, answers },
    });
    setRespondingUserInputId(null);
    if (result._tag !== "Success") {
      setError(gt("Could not send your answer."));
    }
  }

  async function dismissUserInput(requestId: RuntimeRequestId) {
    if (!activeThreadRef) return;
    setError(null);
    setRespondingUserInputId(requestId);
    await dismissUserInputCmd({
      environmentId: activeThreadRef.environmentId,
      input: { threadId: activeThreadRef.threadId, requestId },
    });
    setRespondingUserInputId(null);
  }

  async function loadEarlierHistory(): Promise<void> {
    if (!activeThreadRef || threadState.history.loading || !threadState.history.hasMoreHistory) {
      return;
    }
    await loadEarlierHistoryCmd({
      environmentId: activeThreadRef.environmentId,
      input: { threadId: activeThreadRef.threadId },
    });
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
    if (existing) {
      setRoutineBusyId(presetId);
      const result = await setScheduledTaskEnabled({
        environmentId,
        input: { id: existing.id, enabled },
      });
      setRoutineBusyId(null);
      if (result._tag !== "Success") {
        setError(gt("Could not update routine."));
      }
      return;
    }
    if (!enabled) return;
    setRoutineBusyId(presetId);
    const project = await ensureProject();
    if (!project) {
      setRoutineBusyId(null);
      return;
    }
    const payload = buildAssistantRoutineUpsertInput({
      preset,
      projectId: project.id,
      modelSelection: assistantModel,
      threadId: activeThreadId,
      creationSource: "web",
      enabled: true,
    });
    const result = await upsertScheduledTask({ environmentId, input: payload });
    setRoutineBusyId(null);
    if (result._tag !== "Success") {
      setError(gt("Could not create routine."));
    }
  }

  async function toggleRoutineEnabled(task: ScheduledTask, enabled: boolean) {
    if (!environmentId) return;
    setError(null);
    setRoutineBusyId(task.id);
    const result = await setScheduledTaskEnabled({
      environmentId,
      input: { id: task.id, enabled },
    });
    setRoutineBusyId(null);
    if (result._tag !== "Success") {
      setError(gt("Could not update routine."));
    }
  }

  async function runRoutineNow(task: ScheduledTask) {
    if (!environmentId) return;
    setError(null);
    setRoutineBusyId(task.id);
    const result = await runScheduledTaskNow({
      environmentId,
      input: { id: task.id },
    });
    setRoutineBusyId(null);
    if (result._tag !== "Success") {
      setError(gt("Could not run routine now."));
    } else {
      setView("chat");
    }
  }

  async function deleteRoutine(task: ScheduledTask) {
    if (!environmentId) return;
    setError(null);
    setRoutineBusyId(task.id);
    const result = await deleteScheduledTask({
      environmentId,
      input: { id: task.id },
    });
    setRoutineBusyId(null);
    if (result._tag !== "Success") {
      setError(gt("Could not delete routine."));
    }
  }

  return {
    view,
    setView,
    unreachableHost,
    canUseThisComputer: hosts.some((host) => host.environmentId === primaryEnvironmentId),
    switchToThisComputer: () => chooseHost(null),
    environmentId,
    serverConfig,
    configs,
    providersByEnvironment,
    assistantProject,
    assistantModel,
    activeThreadId,
    activeThreadRef,
    activeThreadShell,
    visibleTurnItems,
    pendingMessages,
    briefing,
    tasks,
    taskByChildKey,
    pendingApprovals,
    pendingUserInputs,
    pendingModelPicks,
    respondingModelPickId,
    answerModelPick,
    attentionCount,
    activeTaskCount,
    activeThreadBusy,
    routines,
    routineBusyId,
    /** Null when the host has no Assistant tasks, such as a server from before them. */
    assistantTasks: assistantTasksQuery.data === null ? null : assistantTasks,
    reminders: assistantTasksQuery.data?.reminders ?? null,
    taskBusyId,
    creatingTask,
    syncingReminders,
    createTask,
    syncReminders,
    suggestedTitles,
    suggestTaskTitles,
    startTask,
    setTaskDone,
    toggleTaskStep,
    addStepToCalendar,
    deleteTask,
    addTasksFromText,
    draftKey,
    hasMoreHistory: threadState.history.hasMoreHistory,
    loadingHistory: threadState.history.loading,
    historyError: threadState.history.error,
    loadEarlierHistory,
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
