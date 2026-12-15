import { useAtomValue } from "@effect/atom-react";
import {
  assistantTaskCalendarMessage,
  assistantTaskStartMessage,
  isAssistantBackgroundThread,
  selectAssistantConversationThreads,
} from "@t3tools/client-runtime/assistant-feed";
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
  type AssistantEmailApprovalEdit,
  type AssistantModelPickAnswerInput,
  type AssistantModelPickId,
  type AssistantModelPickRequest,
  type AssistantTask,
  type AssistantTaskCreateInput,
  type AssistantTaskStep,
  type AssistantTaskUpdateInput,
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
import {
  assistantTaskTitleCacheKey,
  parseAssistantTaskInputsFromText,
  sanitizeGeneratedAssistantTaskTitle,
  shouldRefineAssistantTaskTitle,
  type AssistantTaskDraftCandidate,
} from "@t3tools/shared/assistantTaskDraft";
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
import {
  acknowledgedThreadMessagesAtom,
  pruneCaughtUpAcknowledgedThreadMessages,
} from "../../state/acknowledged-thread-messages";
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
} from "../../state/use-composer-drafts";
import { useConnectionsReady, useWorkspaceEnvironments } from "../../state/workspace";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { selectPendingAcknowledgedMessages } from "../threads/pending-thread-feed";
import type { AssistantSubagent } from "./AssistantTaskCard";
import type { AssistantTaskEntry } from "./AssistantTasksView";
import {
  assistantTaskDetail,
  assistantTodoGroups,
  reopenedAssistantTaskStatus,
  type AssistantTaskDetail,
  type AssistantTaskTarget,
} from "./assistantTasks";

export type AssistantViewMode = "chat" | "tasks" | "task";

const EMPTY_PENDING_REQUESTS: PendingThreadRequests = { approvals: [], userInputs: [] };
const EMPTY_THREAD_ATOM = Atom.make(null).pipe(Atom.withLabel("assistant:empty-thread"));
const EMPTY_REQUESTS_ATOM = Atom.make<PendingThreadRequests>(EMPTY_PENDING_REQUESTS).pipe(
  Atom.withLabel("assistant:empty-requests"),
);
const EMPTY_CHILD_APPROVALS_ATOM = Atom.make<ReadonlyArray<ChildThreadApproval>>([]).pipe(
  Atom.withLabel("assistant:empty-child-approvals"),
);
const EMPTY_QUEUED: ReadonlyArray<QueuedThreadMessage> = [];
const EMPTY_SEQUENCE_ATOM = Atom.make(0).pipe(Atom.withLabel("assistant:empty-sequence"));
const EMPTY_TASKS: ReadonlyArray<AssistantTask> = [];
const EMPTY_MODEL_PICKS: ReadonlyArray<AssistantModelPickRequest> = [];
const EMPTY_VISIBLE_TURN_ITEMS: ReadonlyArray<never> = [];
const EMPTY_SUBAGENTS: ReadonlyArray<never> = [];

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
  // Where Back goes from the conversation list or a task page.
  const [returnView, setReturnView] = useState<"chat" | "tasks">("chat");
  const [taskTarget, setTaskTarget] = useState<AssistantTaskTarget | null>(null);
  const [draftKey] = useState(() => assistantDraftKey(uuidv4()));
  // Tracks a newly bootstrapped single Assistant thread until its shell arrives from the server.
  const [bootstrappedThreadId, setBootstrappedThreadId] = useState<ThreadId | null>(null);
  const [creatingTask, setCreatingTask] = useState(false);
  const [syncingReminders, setSyncingReminders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [respondingApprovalId, setRespondingApprovalId] = useState<RuntimeRequestId | null>(null);
  const [respondingUserInputId, setRespondingUserInputId] = useState<RuntimeRequestId | null>(null);
  const [respondingModelPickId, setRespondingModelPickId] = useState<AssistantModelPickId | null>(
    null,
  );
  const [routineBusyId, setRoutineBusyId] = useState<string | null>(null);
  const [suggestedTitles, setSuggestedTitles] = useState<Readonly<Record<string, string>>>({});
  const cachedTitlesRef = useRef<Record<string, string>>({});
  const inflightTitleKeysRef = useRef(new Set<string>());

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
    const latestPrimary = new Map<EnvironmentId, string>();
    const latestFallback = new Map<EnvironmentId, string>();
    for (const shell of allShells) {
      if (shell.deletedAt !== null || shell.archivedAt !== null) continue;
      if (shell.lineage.relationshipToParent === "subagent" || shell.lineage.sideChat === true) {
        continue;
      }
      if (assistantProjectIds.get(shell.environmentId) !== shell.projectId) continue;
      const target = isAssistantBackgroundThread(shell) ? latestFallback : latestPrimary;
      const previous = target.get(shell.environmentId);
      if (!previous || shell.updatedAt.localeCompare(previous) > 0) {
        target.set(shell.environmentId, shell.updatedAt);
      }
    }
    for (const [envId, updatedAt] of latestFallback) {
      if (!latestPrimary.has(envId)) latestPrimary.set(envId, updatedAt);
    }
    return latestPrimary;
  }, [projects, allShells]);

  const selectedHost = useMemo(() => {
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
  }, [hosts, latestAssistantActivityByHost]);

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

  // Scheduled tasks / proactive routines on the host computer.
  const scheduledQuery = useEnvironmentQuery(
    environmentId ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
  );
  const routines = useMemo<ReadonlyArray<ScheduledTask>>(() => {
    const all = scheduledQuery.data?.tasks ?? [];
    if (!assistantProject) return [];
    return all.filter((task) => task.projectId === assistantProject.id);
  }, [scheduledQuery.data, assistantProject]);

  const assistantThreads = useMemo(() => {
    if (!environmentId || !assistantProject) return [];
    return selectAssistantConversationThreads(
      allShells.filter(
        (shell) => shell.environmentId === environmentId && shell.projectId === assistantProject.id,
      ),
      routines,
    );
  }, [allShells, environmentId, assistantProject, routines]);

  const activeThreadId: ThreadId | null = useMemo(
    () => assistantThreads[0]?.id ?? bootstrappedThreadId,
    [assistantThreads, bootstrappedThreadId],
  );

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
  const queueWorkflow = useAtomValue(
    activeThreadRef
      ? environmentThreadDetails.queueWorkflowAtom(activeThreadRef)
      : EMPTY_THREAD_ATOM,
  );
  const sequence = useAtomValue(
    activeThreadRef ? environmentThreadDetails.sequenceAtom(activeThreadRef) : EMPTY_SEQUENCE_ATOM,
  );
  const acknowledgedMessages = useAtomValue(acknowledgedThreadMessagesAtom);
  const queuedByKey = useAtomValue(threadOutboxManager.queuedMessagesByThreadKeyAtom);
  const activeThreadKey = activeThreadRef
    ? scopedThreadKey(activeThreadRef.environmentId, activeThreadRef.threadId)
    : null;
  const activeQueuedMessages = activeThreadKey
    ? (queuedByKey[activeThreadKey] ?? EMPTY_QUEUED)
    : EMPTY_QUEUED;

  const projection = threadDetail?.projection ?? null;
  const projectedMessages = projection?.messages;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prunes the app-wide acknowledged atom when the Assistant thread catches up
  useEffect(() => {
    if (activeThreadKey === null || acknowledgedMessages.length === 0) return;
    pruneCaughtUpAcknowledgedThreadMessages(activeThreadKey, {
      sequence,
      messages: projectedMessages,
    });
  }, [acknowledgedMessages, activeThreadKey, sequence, projectedMessages]);
  // Messages this phone sent that the conversation does not show yet: still in the outbox, or
  // accepted by the server but not projected. Queued runs come from the server, for every device.
  const pendingInputs = useMemo(() => {
    const accepted = selectPendingAcknowledgedMessages(acknowledgedMessages, {
      threadKey: activeThreadKey,
      queuedMessages: activeQueuedMessages,
      sequence,
      projectedMessages,
    });
    return {
      queuedRuns: queueWorkflow?.queuedRuns ?? [],
      local: [...activeQueuedMessages, ...accepted].map((message) => {
        const previewUrls: Record<string, string> = {};
        const attachments = message.attachments.map((attachment) => {
          const uploadId = attachment.uploadedAttachmentId ?? attachment.id;
          if (attachment.type === "image") {
            const uri = attachment.previewUri ?? attachment.fileUri ?? attachment.dataUrl;
            if (uri) previewUrls[uploadId] = uri;
            return {
              type: "image" as const,
              id: uploadId,
              name: attachment.name,
              mimeType: attachment.mimeType,
              sizeBytes: attachment.sizeBytes,
            };
          }
          return {
            type: "file" as const,
            id: uploadId,
            name: attachment.name,
            mimeType: attachment.mimeType,
            sizeBytes: attachment.sizeBytes,
            ...(attachment.source ? { source: attachment.source } : {}),
          };
        });
        return {
          key: message.messageId,
          messageId: message.messageId,
          text: message.text.trim(),
          ...(attachments.length > 0 ? { attachments } : {}),
          ...(Object.keys(previewUrls).length > 0 ? { previewUrls } : {}),
        };
      }),
      knownMessageIds: new Set<string>(projectedMessages?.map((message) => message.id)),
    };
  }, [
    acknowledgedMessages,
    activeThreadKey,
    activeQueuedMessages,
    sequence,
    projectedMessages,
    queueWorkflow,
  ]);
  const queueHeld = queueWorkflow?.isHeld === true;
  const isHydratingActiveThread =
    activeThreadId !== null &&
    threadDetail === null &&
    activeQueuedMessages.length === 0 &&
    threadState?.status !== "deleted" &&
    (threadState ? Option.isNone(threadState.error) : true);
  const visibleTurnItems = projection?.visibleTurnItems ?? EMPTY_VISIBLE_TURN_ITEMS;
  const briefing = useMemo(() => latestAssistantBriefing(visibleTurnItems), [visibleTurnItems]);
  const subagents = projection?.subagents ?? EMPTY_SUBAGENTS;
  const pendingApprovals = pendingRequests?.approvals ?? [];
  const pendingUserInputs = pendingRequests?.userInputs ?? [];

  const activeThreadBusy = useMemo(() => {
    if (activeQueuedMessages.length > 0) return true;
    // A held queue waits for the user to resume it, not for the Assistant.
    if (
      projection?.runs.some(
        (run) => isRunActiveStatus(run.status) && !(run.status === "queued" && run.queueHeld),
      )
    ) {
      return true;
    }
    return !queueHeld && activeThreadShell !== null && isShellActive(activeThreadShell);
  }, [activeQueuedMessages.length, activeThreadShell, projection, queueHeld]);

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
      entries.push({ subagent: effectiveSubagent, childApproval, isActive, needsAttention });
    };

    const prioritizedSubagents = [
      ...[...subagents].reverse().filter((subagent) => isActiveSubagentStatus(subagent.status)),
      ...[...subagents].reverse().filter((subagent) => !isActiveSubagentStatus(subagent.status)),
    ];
    for (const subagent of prioritizedSubagents) {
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

  // Servers without Assistant tasks fail this subscription; the views then leave to-dos out.
  const todosQuery = useEnvironmentQuery(
    environmentId ? serverEnvironment.assistantTasksLive({ environmentId, input: {} }) : null,
  );
  const todos = todosQuery.data?.tasks ?? EMPTY_TASKS;
  const pendingModelPicks = todosQuery.data?.pendingModelPicks ?? EMPTY_MODEL_PICKS;
  const reminders = todosQuery.data?.reminders;
  const attentionCount =
    pendingApprovals.length +
    pendingUserInputs.length +
    pendingModelPicks.length +
    tasks.filter((entry) => entry.needsAttention).length;
  const activeTaskCount = tasks.filter((entry) => entry.isActive).length;
  const remindersMessage =
    reminders && reminders.status !== "ok" && reminders.message?.trim()
      ? reminders.message.trim()
      : null;
  const todoGroups = useMemo(() => assistantTodoGroups(todos), [todos]);
  const doneTaskIds = useMemo(
    () => new Set<string>(todos.filter((task) => task.status === "done").map((task) => task.id)),
    [todos],
  );
  const taskDetail = taskTarget ? assistantTaskDetail(taskTarget, todos) : null;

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
  const resumeQueueCmd = useAtomCommand(threadEnvironment.resumeThreadQueue, {
    reportFailure: false,
  });
  const createTaskCmd = useAtomCommand(serverEnvironment.createAssistantTask, {
    reportFailure: false,
  });
  const updateTaskCmd = useAtomCommand(serverEnvironment.updateAssistantTask, {
    reportFailure: false,
  });
  const deleteTaskCmd = useAtomCommand(serverEnvironment.deleteAssistantTask, {
    reportFailure: false,
  });
  const syncRemindersCmd = useAtomCommand(serverEnvironment.syncAssistantReminders, {
    reportFailure: false,
  });
  const suggestTaskTitlesCmd = useAtomCommand(serverEnvironment.suggestAssistantTaskTitles, {
    reportFailure: false,
  });
  const answerModelPickCmd = useAtomCommand(serverEnvironment.answerAssistantModelPick, {
    reportFailure: false,
  });

  async function answerModelPick(input: AssistantModelPickAnswerInput) {
    if (!environmentId) return;
    setError(null);
    setRespondingModelPickId(input.id);
    const result = await answerModelPickCmd({ environmentId, input }).finally(() =>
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
    const result = await suggestTaskTitlesCmd({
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

  function showView(next: "chat" | "tasks") {
    if (next !== view) collapseComposer();
    setView(next);
  }

  function openTaskDetail(target: AssistantTaskTarget) {
    collapseComposer();
    if (view === "chat" || view === "tasks") setReturnView(view);
    setTaskTarget(target);
    setView("task");
  }

  function goBack() {
    setView(returnView);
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

  /** Sends to the open conversation, or starts one. Resolves to the message and its thread. */
  async function sendText(
    rawText: string,
    fromComposer = false,
  ): Promise<{ readonly messageId: MessageId; readonly threadId: ThreadId } | null> {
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

    // Typing while an approval card waits revises or declines it, as in Claude Duet.
    if (
      fromComposer &&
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
      initialSource && sourceShell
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
        dispatchMode: "auto",
        createdAt: metadata.createdAt,
      });
      return { messageId, threadId: activeThreadId };
    }

    // Creating a new persistent Assistant thread on the server.
    const project = await ensureProject();
    if (!project) return null;
    const runtimeMode = handoffRuntimeMode(config, assistantModel) ?? "full-access";
    const newThreadId = ThreadId.make(metadata.threadId);
    if (fromComposer) clearComposerDraftContent(draftKey, { deferAttachmentCleanup: true });
    setBootstrappedThreadId(newThreadId);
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
    return { messageId, threadId: newThreadId };
  }

  async function sendFromComposer(_action?: unknown, stillSendable?: () => boolean) {
    if (stillSendable?.() === false) return null;
    if (view === "tasks") return addTaskFromComposer();
    return (await sendText("", true))?.messageId ?? null;
  }

  async function sendVoiceText(text: string) {
    return (await sendText(text))?.messageId ?? null;
  }

  async function updateTask(input: AssistantTaskUpdateInput): Promise<boolean> {
    if (!environmentId) return false;
    const result = await updateTaskCmd({ environmentId, input });
    if (result._tag !== "Success") {
      setError(gt("Could not update the task."));
      return false;
    }
    return true;
  }

  /** Start task: sends its start message, then marks a saved task started in the Assistant thread. */
  async function startTask(detail: AssistantTaskDetail) {
    setView("chat");
    if (detail.action === "open-chat") return;
    if (!detail.startMessage) return;
    const sent = await sendText(detail.startMessage);
    if (sent && detail.task) {
      await updateTask({ id: detail.task.id, status: "started", threadId: sent.threadId });
    }
  }

  function setTaskDone(task: AssistantTask, done: boolean) {
    return updateTask({
      id: task.id,
      status: done ? "done" : reopenedAssistantTaskStatus(task),
    });
  }

  function toggleTaskStep(task: AssistantTask, step: AssistantTaskStep, done: boolean) {
    return updateTask({ id: task.id, step: { id: step.id, done } });
  }

  /** Asks the Assistant to put a dated step on the calendar; its approval card then asks the user. */
  function addStepToCalendar(
    task: AssistantTask,
    step: { readonly text: string; readonly date: string },
  ) {
    setView("chat");
    void sendText(assistantTaskCalendarMessage(task, step));
  }

  async function deleteTask(task: AssistantTask, deleteReminder: boolean) {
    if (!environmentId) return;
    const result = await deleteTaskCmd({ environmentId, input: { id: task.id, deleteReminder } });
    if (result._tag !== "Success") {
      setError(gt("Could not delete the task."));
      return;
    }
    if (view === "task" && taskDetail?.task?.id === task.id) setView(returnView);
  }

  async function createTask(
    input: AssistantTaskCreateInput,
    options?: { readonly start?: boolean },
  ): Promise<AssistantTask | null> {
    if (!environmentId) return null;
    setError(null);
    setCreatingTask(true);
    const result = await createTaskCmd({ environmentId, input }).finally(() =>
      setCreatingTask(false),
    );
    if (result._tag !== "Success") {
      setError(gt("Could not add the task."));
      return null;
    }
    const created = result.value.task;
    if (options?.start) {
      setView("chat");
      const sent = await sendText(assistantTaskStartMessage(created));
      if (sent) {
        await updateTask({ id: created.id, status: "started", threadId: sent.threadId });
      }
    }
    return created;
  }

  async function syncReminders() {
    if (!environmentId) return;
    setError(null);
    setSyncingReminders(true);
    const result = await syncRemindersCmd({ environmentId, input: {} }).finally(() =>
      setSyncingReminders(false),
    );
    if (result._tag !== "Success") {
      setError(gt("Could not sync Apple Reminders."));
    }
  }

  /** The Tasks view composer: saves each job entered right into To-dos and Reminders. */
  async function addTaskFromComposer(): Promise<MessageId | null> {
    if (!environmentId) return null;
    const text = extractDraftText(getComposerDraftSnapshot(draftKey));
    if (!text) return null;
    const drafts = parseAssistantTaskInputsFromText(text);
    if (drafts.length === 0) return null;
    setError(null);
    setComposerDraftText(draftKey, "");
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
      const current = getComposerDraftSnapshot(draftKey).text.trim();
      setComposerDraftText(draftKey, current ? `${remaining}\n\n${current}` : remaining);
    }
    const last = created.at(-1);
    return last ? MessageId.make(last.id) : null;
  }

  async function resumeQueue() {
    if (!activeThreadRef) return;
    const result = await resumeQueueCmd({
      environmentId: activeThreadRef.environmentId,
      input: { threadId: activeThreadRef.threadId },
    });
    if (result._tag !== "Success") setError(gt("Could not resume the conversation. Try again."));
  }

  async function respondToApproval(
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    options?: { readonly editedEmail?: AssistantEmailApprovalEdit },
  ) {
    if (!activeThreadRef) return;
    setRespondingApprovalId(requestId);
    const result = await respondToApprovalCmd({
      environmentId: activeThreadRef.environmentId,
      input: {
        threadId: activeThreadRef.threadId,
        requestId,
        decision,
        ...(options?.editedEmail === undefined ? {} : { editedEmail: options.editedEmail }),
      },
    }).finally(() =>
      setRespondingApprovalId((current) => (current === requestId ? null : current)),
    );
    if (result._tag !== "Success") setError(gt("Could not submit your decision. Try again."));
    return result;
  }

  async function respondToChildApproval(
    ref: ScopedThreadRef,
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    options?: { readonly editedEmail?: AssistantEmailApprovalEdit },
  ) {
    const result = await respondToApprovalCmd({
      environmentId: ref.environmentId,
      input: {
        threadId: ref.threadId,
        requestId,
        decision,
        ...(options?.editedEmail === undefined ? {} : { editedEmail: options.editedEmail }),
      },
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
    const result = await respondToUserInputCmd({
      environmentId: activeThreadRef.environmentId,
      input: { threadId: activeThreadRef.threadId, requestId, answers },
    }).finally(() =>
      setRespondingUserInputId((current) => (current === requestId ? null : current)),
    );
    if (result._tag !== "Success") setError(gt("Could not submit your answer. Try again."));
    return result;
  }

  async function dismissUserInput(requestId: RuntimeRequestId) {
    if (!activeThreadRef) return;
    setRespondingUserInputId(requestId);
    await dismissUserInputCmd({
      environmentId: activeThreadRef.environmentId,
      input: { threadId: activeThreadRef.threadId, requestId },
    }).finally(() =>
      setRespondingUserInputId((current) => (current === requestId ? null : current)),
    );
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

  async function togglePresetRoutine(presetId: AssistantRoutinePresetId, enabled: boolean) {
    if (!environmentId || !assistantModel) return;
    const preset = ASSISTANT_ROUTINE_PRESETS.find((candidate) => candidate.id === presetId);
    if (!preset) return;
    setRoutineBusyId(presetId);
    setError(null);
    await savePresetRoutine(environmentId, assistantModel, preset, enabled).finally(() =>
      setRoutineBusyId(null),
    );
  }

  async function savePresetRoutine(
    environmentId: EnvironmentId,
    modelSelection: NonNullable<typeof assistantModel>,
    preset: (typeof ASSISTANT_ROUTINE_PRESETS)[number],
    enabled: boolean,
  ) {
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
        modelSelection,
        enabled,
        creationSource: "mobile",
      }),
    });
    if (result._tag !== "Success") setError(gt("Could not save the routine."));
  }

  async function toggleRoutine(task: ScheduledTask, enabled: boolean) {
    if (!environmentId) return;
    setRoutineBusyId(task.id);
    const result = await setScheduledTaskEnabled({
      environmentId,
      input: { id: task.id, enabled },
    }).finally(() => setRoutineBusyId(null));
    if (result._tag !== "Success") setError(gt("Could not update the routine."));
  }

  async function runRoutineNow(task: ScheduledTask) {
    if (!environmentId) return;
    setRoutineBusyId(task.id);
    const result = await runScheduledTaskNow({
      environmentId,
      input: { id: task.id },
    }).finally(() => setRoutineBusyId(null));
    if (result._tag === "Success") {
      setView("chat");
    } else {
      setError(gt("Could not start the routine right now."));
    }
  }

  async function deleteRoutine(task: ScheduledTask) {
    if (!environmentId) return;
    setRoutineBusyId(task.id);
    const result = await deleteScheduledTask({
      environmentId,
      input: { id: task.id },
    }).finally(() => setRoutineBusyId(null));
    if (result._tag !== "Success") setError(gt("Could not delete the routine."));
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
    showView,
    goBack,
    environmentId,
    hostConnectionState,
    config,
    configs,
    canSend,
    canOperate,
    assistantProject,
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
    pendingModelPicks,
    respondingModelPickId,
    answerModelPick,
    childApprovals,
    activeQueuedMessages,
    pendingInputs,
    onResumeQueue: queueHeld && canOperate ? resumeQueue : null,
    tasks,
    attentionCount,
    activeTaskCount,
    tasksLoaded: todosQuery.data !== null,
    todos,
    todoGroups,
    doneTaskIds,
    remindersStatus: reminders?.status ?? null,
    remindersMessage,
    creatingTask,
    syncingReminders,
    taskDetail,
    openTaskDetail,
    createTask,
    syncReminders,
    suggestedTitles,
    suggestTaskTitles,
    startTask,
    setTaskDone,
    toggleTaskStep,
    addStepToCalendar,
    deleteTask,
    routines,
    routineBusyId,
    respondingApprovalId,
    respondingUserInputId,
    draftKey,
    setText: (value: string) => setComposerDraftText(draftKey, value),
    editorRef,
    blurComposer,
    collapseComposer,
    attachmentActions,
    removeAttachment: (id: string) => removeComposerDraftAttachment(draftKey, id),
    about: sourceShell?.title ?? null,
    error,
    reportError: setError,
    clearError: () => setError(null),
    statusNotice,
    openThread,
    sendFromComposer,
    sendVoiceText,
    respondToApproval,
    respondToChildApproval,
    respondToUserInput,
    dismissUserInput,
    stopAssistant,
    stopTask,
    togglePresetRoutine,
    toggleRoutine,
    runRoutineNow,
    deleteRoutine,
  };
}
