import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { mediaFileReference } from "@t3tools/client-runtime/media-reference";
import type {
  AssistantTask,
  AssistantTaskCreateInput,
  AssistantTaskResource,
  AssistantTaskStep,
  OrchestrationV2ProjectedTurnItem,
  ScopedThreadRef,
  UploadChatAttachment,
} from "@t3tools/contracts";
import type { AssistantBriefing } from "@t3tools/shared/assistantBriefing";
import {
  extractAssistantTaskCandidates,
  planAssistantMessageTaskActions,
  type AssistantTaskDraftCandidate,
} from "@t3tools/shared/assistantTaskDraft";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  ArrowDownIcon,
  BellIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  ImageIcon,
  ListPlusIcon,
  PlayIcon,
  PlusIcon,
  Redo2Icon,
  SunIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { isElectron } from "../../env";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useRightPanelStore } from "../../rightPanelStore";
import { AgentDockMark } from "../AgentDockMark";
import ChatMarkdown from "../ChatMarkdown";
import { CompactMediaFallbackContext } from "../chat/ChatMarkdownMedia";
import { HtmlRenderFrame } from "../chat/HtmlRenderFrame";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { AssistantAddTaskDialog, type AssistantAddTaskSource } from "./AssistantAddTaskDialog";
import { WebAssistantModelPickCard } from "./AssistantModelPickCard";
import {
  AssistantBriefingCard,
  AssistantFloatingHeader,
  AssistantHeaderSpacer,
  AssistantTopBar,
} from "./AssistantChrome";
import { AssistantComposer } from "./AssistantComposer";
import { WebAssistantApprovalCard, WebAssistantQuestionCard } from "./AssistantRequestCards";
import { AssistantTaskDetail } from "./AssistantTaskDetail";
import {
  AssistantCheckCircle,
  AssistantTaskDeleteDialog,
  TaskCard,
  TasksAndRoutinesView,
} from "./AssistantTasksView";
import {
  assistantFeedBriefings,
  assistantSuggestionSearch,
  assistantTaskDetailFromTask,
  buildAssistantFeedRows,
  resolveAssistantTaskDetail,
  type AssistantFeedRow,
  type AssistantRoutineKind,
  type AssistantTaskDetail as AssistantTaskDetailModel,
  type AssistantTaskSearch,
} from "./assistantPage.logic";
import { useFarFromBottom, useStickToBottom } from "./useStickToBottom";
import { useWebPersistentAssistant } from "./useWebPersistentAssistant";

function friendlyToolActivityLabel(toolName: string, gt: ReturnType<typeof useGT>): string {
  const lower = toolName.toLowerCase();
  if (lower.includes("gmail") || lower.includes("mail")) return gt("Checking your mail…");
  if (lower.includes("calendar")) return gt("Checking your calendar…");
  if (lower.includes("slack")) return gt("Checking Slack…");
  if (lower.includes("notion") || lower.includes("drive")) return gt("Checking your docs…");
  if (lower.includes("assistant_task_save")) return gt("Saving task…");
  if (lower.includes("assistant_task_list")) return gt("Checking your tasks…");
  if (lower.includes("assistant_reminders")) return gt("Checking reminders…");
  if (lower.includes("delegate_task")) return gt("Starting background task…");
  if (lower.includes("schedule_task") || lower.includes("scheduled_tasks"))
    return gt("Updating routines…");
  if (lower.includes("t3_thread") || lower.includes("task_status"))
    return gt("Checking conversations…");
  if (lower.includes("t3_project") || lower.includes("t3_environment"))
    return gt("Checking your computers…");
  if (lower.includes("websearch") || lower.includes("webfetch") || lower.includes("search"))
    return gt("Searching…");
  if (lower.includes("html_")) return gt("Building summary view…");
  if (lower.includes("preview_")) return gt("Checking the browser…");
  return gt("Working…");
}

function liveActivityLabel(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  gt: ReturnType<typeof useGT>,
): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!.item;
    if (item.type === "dynamic_tool" && item.status === "running") {
      return friendlyToolActivityLabel(item.toolName ?? "", gt);
    }
    if (item.type === "web_search" && item.status === "running") {
      return gt("Searching the web…");
    }
    if (item.type === "command_execution" && item.status === "running") {
      return gt("Running command…");
    }
  }
  return gt("Thinking…");
}

function AssistantHostUnreachable(props: {
  readonly host: {
    readonly label: string | null;
    readonly reason: "missing" | "connecting" | "offline" | "unavailable";
  };
  /** Absent when this computer doesn't run an Assistant of its own. */
  readonly onUseThisComputer: (() => void) | null;
}) {
  const label = props.host.label;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      {props.host.reason === "connecting" ? (
        <Spinner size="lg" tone="muted" />
      ) : (
        <AgentDockMark className="size-10 text-muted-foreground/60" />
      )}
      <h2 className="text-base font-semibold text-foreground">
        {label === null ? (
          <T>Your Assistant's computer isn't connected here</T>
        ) : props.host.reason === "connecting" ? (
          <T>
            Connecting to <Var>{label}</Var>…
          </T>
        ) : props.host.reason === "unavailable" ? (
          <T>
            <Var>{label}</Var> can't run the Assistant right now
          </T>
        ) : (
          <T>
            <Var>{label}</Var> is offline
          </T>
        )}
      </h2>
      <p className="max-w-md text-sm text-muted-foreground">
        {label === null ? (
          <T>
            Add the computer that runs your Assistant in Settings → Environments to open its
            conversation here.
          </T>
        ) : (
          <T>
            Your Assistant runs on <Var>{label}</Var>. Its conversation and memory appear here once
            this computer reaches it, and nothing is sent anywhere else meanwhile.
          </T>
        )}
      </p>
      {props.onUseThisComputer ? (
        <Button size="sm" variant="outline" onClick={props.onUseThisComputer}>
          <T>Use this computer's Assistant</T>
        </Button>
      ) : null}
    </div>
  );
}

function AssistantErrorBanner(props: { readonly message: string; readonly onDismiss: () => void }) {
  const gt = useGT();
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      <span>{props.message}</span>
      <button
        type="button"
        aria-label={gt("Dismiss error")}
        onClick={props.onDismiss}
        className="cursor-pointer rounded p-0.5 hover:bg-destructive/15"
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  );
}

const ROUTINE_ICONS: Record<AssistantRoutineKind, typeof SunIcon> = {
  morning_brief: SunIcon,
  periodic_checkin: BellIcon,
  scheduled: CalendarClockIcon,
};

const USER_BUBBLE_CLASS_NAME =
  "max-w-[82%] rounded-3xl px-4 py-2.5 text-base leading-relaxed whitespace-pre-wrap break-words text-primary-foreground sm:text-sm";

export function AssistantPage() {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const now = new Date(Date.parse(`${nowMinute}:00.000Z`));
  const navigate = useNavigate();
  const router = useRouter();
  const search = useSearch({ from: "/_chat/assistant" });
  const assistant = useWebPersistentAssistant();
  const scroll = useStickToBottom();
  const { attachScroll, attachContent, stickToBottom, preserveScrollDuring } = scroll;
  const farFromBottom = useFarFromBottom(scroll);
  const [deletingTask, setDeletingTask] = useState<AssistantTask | null>(null);
  const [addTaskSource, setAddTaskSource] = useState<AssistantAddTaskSource | null>(null);
  // Set when this page pushed the detail entry, so closing it can return to that entry.
  const detailOpenedHere = useRef(false);

  const ready = Boolean(assistant.environmentId && assistant.assistantModel);
  const rows = buildAssistantFeedRows({
    items: assistant.visibleTurnItems,
    environmentId: assistant.environmentId,
    taskByChildKey: assistant.taskByChildKey,
    pending: assistant.pendingMessages,
  });

  const recentCandidateTrigger = rows
    .filter((row) => row.kind === "assistant" && !row.streaming && row.briefing === null)
    .slice(-3)
    .map((row) => row.id)
    .join(",");
  const requestRecentChipTitles = useEffectEvent(() => {
    if (assistant.assistantTasks === null) {
      return;
    }
    const recentRows = rows
      .filter((row) => row.kind === "assistant" && !row.streaming && row.briefing === null)
      .slice(-3);
    const candidates = recentRows.flatMap((row) =>
      row.kind === "assistant" ? extractAssistantTaskCandidates(row.text) : [],
    );
    if (candidates.length > 0) {
      void assistant.suggestTaskTitles(candidates);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server's text generator to refine multi-job chip labels for newly finished replies
  useEffect(() => {
    if (!assistant.environmentId || !recentCandidateTrigger) {
      return;
    }
    requestRecentChipTitles();
  }, [assistant.environmentId, recentCandidateTrigger]);
  const lastConversationRow = rows.findLast((row) => row.kind !== "pending");
  // Shown in a fixed-height slot after the rows, so it coming and going between streamed
  // messages and tool calls never changes the list height.
  const liveStatusLabel =
    assistant.activeThreadBusy &&
    !(lastConversationRow?.kind === "assistant" && lastConversationRow.streaming)
      ? liveActivityLabel(assistant.visibleTurnItems, gt)
      : null;
  const showFeed = rows.length > 0 || liveStatusLabel !== null;

  const startBriefing: AssistantBriefing = assistant.briefing ?? {
    name: null,
    summary: gt(
      "Your briefing appears here after the Assistant's morning check-in. Until then, start with one of these.",
    ),
    suggestions: [
      {
        kind: "mail",
        title: gt("Check my recent emails"),
        detail: gt("I'll summarize unread or important mail from today and flag anything urgent."),
        prompt: gt("Summarize my unread or important emails from today and flag anything urgent."),
        taskId: null,
      },
      {
        kind: "research",
        title: gt("What's running across my computers?"),
        detail: gt(
          "I'll go through active threads and background tasks on every connected computer and tell you what needs you.",
        ),
        prompt: gt(
          "Check active threads and tasks across my computers and summarize anything needing attention.",
        ),
        taskId: null,
      },
      {
        kind: "code",
        title: gt("Delegate a coding task"),
        detail: gt(
          "I'll list your active projects so you can pick one, then start the work in the background.",
        ),
        prompt: gt("List my active projects so I can pick one for a background task."),
        taskId: null,
      },
      {
        kind: "calendar",
        title: gt("Set up a morning briefing"),
        detail: gt(
          "I'll put together a sample briefing now. Turn on the morning briefing in Tasks to get one every day.",
        ),
        prompt: gt(
          "Give me a quick sample morning briefing right now from my recent emails and active work.",
        ),
        taskId: null,
      },
    ],
  };

  const savedTasks = assistant.assistantTasks ?? [];
  const savedTaskById = new Map(savedTasks.map((task) => [task.id, task] as const));
  const doneTaskIds = new Set(
    savedTasks.filter((task) => task.status === "done").map((task) => task.id),
  );
  const detail = resolveAssistantTaskDetail({
    search,
    tasks: savedTasks,
    briefings: [...assistantFeedBriefings(rows), { briefing: startBriefing, at: null }],
  });

  const activeThreadKey = assistant.activeThreadRef
    ? scopedThreadKey(assistant.activeThreadRef)
    : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a newly opened conversation starts at its latest message
  useLayoutEffect(() => {
    if (activeThreadKey !== null) stickToBottom();
  }, [activeThreadKey, stickToBottom]);

  const openThread = (ref: ScopedThreadRef) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  };
  const openGeneralSettings = () => void navigate({ to: "/settings/general" });
  const toggleView = () => assistant.setView(assistant.view === "tasks" ? "chat" : "tasks");
  const openManualAddTask = () => {
    setAddTaskSource((current) => ({ kind: "manual", nonce: (current?.nonce ?? 0) + 1 }));
  };
  const openMessageAddTask = (
    messageId: string,
    text: string,
    candidate?: AssistantTaskDraftCandidate | null,
  ) => {
    setAddTaskSource((current) => ({
      kind: "message",
      messageId,
      text,
      ...(candidate !== undefined ? { candidate } : {}),
      nonce: (current?.nonce ?? 0) + 1,
    }));
  };

  const openDetail = (next: AssistantTaskSearch) => {
    detailOpenedHere.current = true;
    void navigate({ to: "/assistant", search: next });
  };
  const closeDetail = () => {
    if (detailOpenedHere.current) {
      detailOpenedHere.current = false;
      router.history.back();
      return;
    }
    void navigate({ to: "/assistant", search: {}, replace: true });
  };
  const showChat = () => {
    assistant.setView("chat");
    closeDetail();
    stickToBottom();
  };

  const startDetailTask = (task: AssistantTaskDetailModel) => {
    showChat();
    void assistant.startTask(task);
  };
  const openDetailChat = (_task: AssistantTaskDetailModel) => {
    showChat();
  };
  const handleCreateTask = async (
    input: AssistantTaskCreateInput,
    options: { readonly start: boolean },
  ): Promise<boolean> => {
    const created = await assistant.createTask(input, options);
    if (!created) return false;
    if (options.start) stickToBottom();
    else {
      toastManager.add({
        type: "success",
        title: gt("Added to tasks: {title}", { title: created.title }),
      });
    }
    return true;
  };
  const addStepToCalendar = (task: AssistantTask, step: AssistantTaskStep) => {
    showChat();
    void assistant.addStepToCalendar(task, step);
  };
  const confirmDeleteTask = async (task: AssistantTask, deleteReminder: boolean) => {
    const deleted = await assistant.deleteTask(task, deleteReminder);
    setDeletingTask(null);
    if (deleted && detail?.task?.id === task.id) closeDetail();
  };

  const resourceAction = (resource: AssistantTaskResource): (() => void) | null => {
    const { url, threadId, path } = resource;
    if (url) {
      return () => {
        void readLocalApi()
          ?.shell.openExternal(url)
          .catch((cause: unknown) =>
            toastManager.add({
              type: "error",
              title: cause instanceof Error ? cause.message : String(cause),
            }),
          );
      };
    }
    const environmentId = assistant.environmentId;
    if (threadId && environmentId) {
      return () => openThread(scopeThreadRef(environmentId, threadId));
    }
    const threadRef = assistant.activeThreadRef;
    const relativePath = path
      ? mediaFileReference(path, assistant.assistantProject?.workspaceRoot).relativePath
      : undefined;
    if (!threadRef || !relativePath) return null;
    return () => {
      useRightPanelStore.getState().openFile(threadRef, relativePath);
      openThread(threadRef);
    };
  };

  const tasksAvailable = assistant.assistantTasks !== null;
  const waitingOnUser =
    assistant.pendingApprovals.length > 0 ||
    assistant.pendingUserInputs.length > 0 ||
    assistant.pendingModelPicks.length > 0;
  const composerPlaceholder =
    assistant.view === "tasks" && tasksAvailable
      ? gt("Add a task…")
      : assistant.view === "chat" && assistant.pendingApprovals.length > 0
        ? gt("Reply to revise or decline…")
        : gt("Message", { $context: "message input" });

  const sendFromComposer = async (
    text: string,
    attachments: ReadonlyArray<UploadChatAttachment>,
  ): Promise<boolean> => {
    if (assistant.view === "tasks" && tasksAvailable) {
      const created = await assistant.addTasksFromText(text);
      if (created.length > 1) {
        toastManager.add({
          type: "success",
          title: gt("Added {count} tasks", { count: created.length }),
        });
      }
      return created.length > 0;
    }
    assistant.setView("chat");
    stickToBottom();
    const threadId = await assistant.sendText(text, { clearDraft: true, reply: true, attachments });
    return threadId !== null;
  };
  const sendSpoken = async (text: string): Promise<boolean> => {
    stickToBottom();
    return (await assistant.sendText(text, { clearDraft: true, reply: true })) !== null;
  };

  const renderRow = (row: AssistantFeedRow) => {
    switch (row.kind) {
      case "routine": {
        const RoutineIcon = ROUTINE_ICONS[row.routine];
        return (
          <div key={row.id} className="flex justify-center py-1">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-muted/50 px-3 py-1 text-xs font-medium text-muted-foreground">
              <RoutineIcon className="size-3.5" />
              <span>
                {row.routine === "morning_brief"
                  ? gt("Morning briefing")
                  : row.routine === "periodic_checkin"
                    ? gt("Periodic check-in")
                    : gt("Scheduled check-in")}
              </span>
            </span>
          </div>
        );
      }
      case "task-start":
        return (
          <div key={row.id} className="flex justify-center py-1">
            <button
              type="button"
              onClick={() => openDetail({ task: row.taskId })}
              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-muted/50 px-3 py-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <PlayIcon aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{gt("Started · {title}", { title: row.title })}</span>
            </button>
          </div>
        );
      case "user":
        return (
          <div key={row.id} className="flex flex-col items-end gap-1">
            {row.steer ? (
              <span className="me-1 flex items-center gap-1 text-xs leading-none text-muted-foreground">
                <Redo2Icon aria-hidden className="size-3" />
                {gt("Steer", { $context: "noun, a message that steers the running turn" })}
              </span>
            ) : null}
            <div className={cn(USER_BUBBLE_CLASS_NAME, "bg-primary")}>
              {row.text}
              {row.attachmentNames.length > 0 ? (
                <span className={cn("flex flex-wrap gap-1", row.text && "mt-1.5")}>
                  {row.attachmentNames.map((name, index) => (
                    <span
                      // oxlint-disable-next-line react/no-array-index-key -- two attachments can share a name
                      key={index}
                      className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary-foreground/15 px-2 py-0.5 text-xs"
                    >
                      <ImageIcon aria-hidden className="size-3 shrink-0" />
                      <span className="truncate">{name}</span>
                    </span>
                  ))}
                </span>
              ) : null}
            </div>
          </div>
        );
      case "pending":
        return (
          <div key={row.id} className="flex flex-col items-end gap-1">
            <div className={cn(USER_BUBBLE_CLASS_NAME, "bg-primary/55")}>{row.text}</div>
            <span className="me-1 text-xs leading-none text-muted-foreground">
              {row.status === "sending"
                ? gt("Sending…")
                : row.held
                  ? gt("Queued · paused")
                  : gt("Queued")}
            </span>
          </div>
        );
      case "assistant": {
        const canAddTask =
          tasksAvailable && !row.streaming && row.briefing === null && row.text.length > 0;
        const taskPlan =
          canAddTask ||
          savedTasks.some((task) => task.sourceMessageId === row.id && task.status !== "dismissed")
            ? planAssistantMessageTaskActions({
                messageId: row.id,
                text: row.text,
                savedTasks,
                suggestedTitles: assistant.suggestedTitles,
              })
            : null;
        const showTaskBar =
          taskPlan !== null &&
          (canAddTask ||
            (taskPlan.mode === "per-candidate"
              ? taskPlan.slots.some((slot) => slot.kind === "saved")
              : taskPlan.linkedTasks.length > 0));
        const renderLinkedChip = (linked: AssistantTask) => {
          const done = linked.status === "done";
          return (
            <button
              key={linked.id}
              type="button"
              onClick={() => openDetail({ task: linked.id })}
              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-background/70 px-2.5 py-1 text-xs font-medium text-foreground transition-colors outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <AssistantCheckCircle done={done} className="size-3.5" />
              <span className={cn("truncate", done && "text-muted-foreground line-through")}>
                {linked.title}
              </span>
              <ChevronRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
            </button>
          );
        };
        // Each message is its own card, so consecutive messages never read as one.
        return (
          <div key={row.id} className="flex min-w-0 flex-col gap-3">
            {row.text ? (
              <div className="min-w-0 rounded-3xl bg-message px-5 py-4 text-base leading-relaxed text-message-foreground sm:px-6 sm:text-sm">
                <CompactMediaFallbackContext value={true}>
                  <ChatMarkdown
                    text={row.text}
                    cwd={assistant.assistantProject?.workspaceRoot}
                    threadRef={assistant.activeThreadRef ?? undefined}
                    environmentId={assistant.environmentId ?? undefined}
                    isStreaming={row.streaming}
                  />
                </CompactMediaFallbackContext>
                {showTaskBar && taskPlan ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/50 pt-2.5">
                    {taskPlan.mode === "per-candidate" ? (
                      <>
                        {taskPlan.slots.map((slot) =>
                          slot.kind === "saved" ? (
                            renderLinkedChip(slot.task)
                          ) : canAddTask ? (
                            <button
                              key={slot.candidate.title}
                              type="button"
                              aria-label={gt("Add task: {title}", { title: slot.candidate.title })}
                              onClick={() => openMessageAddTask(row.id, row.text, slot.candidate)}
                              className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-border/80 bg-background/50 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors outline-none hover:border-border hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                            >
                              <PlusIcon aria-hidden className="size-3.5 shrink-0" />
                              <span className="truncate">{slot.candidate.title}</span>
                            </button>
                          ) : null,
                        )}
                        {canAddTask && taskPlan.unaddedCandidates.length === 0 ? (
                          <button
                            type="button"
                            onClick={() => openMessageAddTask(row.id, row.text, null)}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/60 bg-background/50 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                          >
                            <ListPlusIcon aria-hidden className="size-3.5" />
                            <span>{gt("Add another task")}</span>
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <>
                        {taskPlan.linkedTasks.map(renderLinkedChip)}
                        {canAddTask ? (
                          <button
                            type="button"
                            onClick={() =>
                              openMessageAddTask(
                                row.id,
                                row.text,
                                taskPlan.linkedTasks.length > 0 ? null : taskPlan.defaultDraft,
                              )
                            }
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/60 bg-background/50 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                          >
                            <ListPlusIcon aria-hidden className="size-3.5" />
                            <span>
                              {taskPlan.linkedTasks.length > 0
                                ? gt("Add another task")
                                : gt("Add to tasks")}
                            </span>
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
            {row.briefing ? (
              <AssistantBriefingCard
                briefing={row.briefing}
                at={row.at === null ? now : new Date(row.at)}
                doneTaskIds={doneTaskIds}
                onOpenSuggestion={(suggestion) => openDetail(assistantSuggestionSearch(suggestion))}
              />
            ) : null}
          </div>
        );
      }
      case "saved-task": {
        const live = savedTaskById.get(row.taskId as AssistantTask["id"]) ?? null;
        if (live?.status === "dismissed") return null;
        const done = live?.status === "done";
        const started = live?.status === "started";
        const title = live?.title ?? row.title;
        const summary = live?.summary ?? null;
        const doneSteps = live ? live.steps.filter((step) => step.done).length : 0;
        const totalSteps = live?.steps.length ?? 0;
        return (
          <div
            key={row.id}
            className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card/85 px-3.5 py-3 shadow-2xs transition-colors hover:border-border"
          >
            <button
              type="button"
              disabled={!live || assistant.taskBusyId === live.id}
              aria-label={done ? gt("Reopen") : gt("Mark as done")}
              aria-pressed={done}
              onClick={() => live && void assistant.setTaskDone(live, !done)}
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-50"
            >
              <AssistantCheckCircle done={done} />
            </button>
            <button
              type="button"
              onClick={() => openDetail({ task: row.taskId })}
              className="min-w-0 flex-1 cursor-pointer rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <span
                className={cn(
                  "block truncate text-sm font-medium",
                  done
                    ? "text-muted-foreground line-through"
                    : "text-primary underline decoration-primary/35 underline-offset-4 hover:decoration-primary",
                )}
              >
                {title}
              </span>
              {summary || totalSteps > 0 ? (
                <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                  {summary ? <span className="truncate">{summary}</span> : null}
                  {summary && totalSteps > 0 ? <span aria-hidden>·</span> : null}
                  {totalSteps > 0 ? (
                    <span className="shrink-0 tabular-nums">
                      {gt("{done}/{total} steps", { done: doneSteps, total: totalSteps })}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </button>
            {live && !done && !started ? (
              <Button
                size="xs"
                variant="outline"
                disabled={!ready}
                onClick={() => startDetailTask(assistantTaskDetailFromTask(live))}
              >
                {gt("Start")}
              </Button>
            ) : (
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />
            )}
          </div>
        );
      }
      case "task":
        return (
          <TaskCard
            key={row.id}
            entry={row.entry}
            respondingApprovalId={assistant.respondingApprovalId}
            onOpenThread={openThread}
            onStopTask={(ref) => void assistant.stopTask(ref)}
            onRespondApproval={(requestId, decision, ref) =>
              assistant.respondToApproval(requestId, decision, ref)
            }
          />
        );
      case "html":
        return assistant.environmentId ? (
          <div key={row.id} className="overflow-hidden rounded-3xl border border-border/70 bg-card">
            <HtmlRenderFrame
              environmentId={assistant.environmentId}
              htmlRender={row.render}
              threadRef={assistant.activeThreadRef ?? undefined}
            />
          </div>
        ) : null;
    }
  };

  const body = assistant.unreachableHost ? (
    <AssistantHostUnreachable
      host={assistant.unreachableHost}
      onUseThisComputer={assistant.canUseThisComputer ? assistant.switchToThisComputer : null}
    />
  ) : !ready && assistant.turnedOff ? (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <AgentDockMark className="size-10 text-muted-foreground/60" />
      <h2 className="text-base font-semibold text-foreground">
        <T>The Assistant is turned off</T>
      </h2>
      <p className="max-w-md text-sm text-muted-foreground">
        <T>
          Turn on “Run the Assistant on this computer” in Settings on the computer that should run
          it.
        </T>
      </p>
      <Button variant="outline" size="sm" onClick={openGeneralSettings}>
        <T>Open settings</T>
      </Button>
    </div>
  ) : !ready ? (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <AgentDockMark className="size-10 text-muted-foreground/60" />
      <h2 className="text-base font-semibold text-foreground">
        {assistant.hasConnectedHosts ? (
          <T>Assistant requires Claude and an updated AgentDock server</T>
        ) : (
          <T>Connect a computer to use Assistant</T>
        )}
      </h2>
      <p className="max-w-md text-sm text-muted-foreground">
        <T>
          Assistant runs directly on your Mac with your connected tools and delegates coding work in
          the background.
        </T>
      </p>
    </div>
  ) : assistant.view === "tasks" ? (
    <TasksAndRoutinesView
      todos={assistant.assistantTasks}
      reminders={assistant.reminders}
      syncingReminders={assistant.syncingReminders}
      todoBusyId={assistant.taskBusyId}
      onAddTodo={openManualAddTask}
      onSyncReminders={() => void assistant.syncReminders()}
      onOpenTodo={(task) => openDetail({ task: task.id })}
      onStartTodo={(task) => {
        if (task.status === "started") {
          assistant.setView("chat");
        } else {
          assistant.setView("chat");
          void assistant.startTask(assistantTaskDetailFromTask(task));
        }
      }}
      onSetTodoDone={(task, done) => void assistant.setTaskDone(task, done)}
      onDeleteTodo={setDeletingTask}
      tasks={assistant.tasks}
      routines={assistant.routines}
      routineBusyId={assistant.routineBusyId}
      respondingApprovalId={assistant.respondingApprovalId}
      canManageRoutines={ready}
      onOpenThread={openThread}
      onStopTask={(ref) => void assistant.stopTask(ref)}
      onRespondApproval={(requestId, decision, ref) =>
        assistant.respondToApproval(requestId, decision, ref)
      }
      onTogglePreset={assistant.togglePresetRoutine}
      onToggleRoutine={assistant.toggleRoutineEnabled}
      onRunRoutineNow={assistant.runRoutineNow}
      onDeleteRoutine={assistant.deleteRoutine}
    />
  ) : (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={attachScroll}
        className="min-h-0 flex-1 overflow-y-auto px-4 scrollbar-gutter-both sm:px-6"
      >
        <div ref={attachContent} className="mx-auto w-full max-w-[45rem]">
          <AssistantHeaderSpacer />
          <div className="flex flex-col gap-5 pt-2 pb-2">
            {showFeed ? (
              rows.map(renderRow)
            ) : (
              <AssistantBriefingCard
                briefing={startBriefing}
                at={now}
                doneTaskIds={doneTaskIds}
                onOpenSuggestion={(suggestion) => openDetail(assistantSuggestionSearch(suggestion))}
              />
            )}
            {showFeed ? (
              <div className="flex h-6 shrink-0 items-center gap-2 text-xs text-muted-foreground">
                {liveStatusLabel !== null ? (
                  <>
                    <Spinner size="xs" />
                    <span className="truncate">{liveStatusLabel}</span>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {farFromBottom ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 px-4 sm:px-6">
          <div className="mx-auto flex w-full max-w-[45rem] justify-end">
            <Button
              variant="glass"
              size="icon-lg"
              className="pointer-events-auto"
              aria-label={gt("Scroll to end")}
              onClick={stickToBottom}
            >
              <ArrowDownIcon />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <SidebarInset className="relative flex min-h-0 flex-1 flex-col">
      <div inert={detail !== null} className="relative flex min-h-0 flex-1 flex-col">
        <AssistantFloatingHeader electron={isElectron}>
          <AssistantTopBar
            working={assistant.activeThreadBusy}
            attention={assistant.attentionCount > 0}
            tasksActive={assistant.view === "tasks"}
            tasksBadge={assistant.attentionCount + assistant.activeTaskCount}
            ready={ready}
            onToggleView={toggleView}
            onAvatarPress={() => {
              assistant.setView("chat");
              stickToBottom();
            }}
            onTasksPress={toggleView}
            onAddTask={openManualAddTask}
          />
        </AssistantFloatingHeader>

        {body}

        {ready && assistant.environmentId ? (
          <div className="shrink-0 px-4 pt-2 pb-3 sm:px-6 sm:pb-4">
            <div className="mx-auto flex w-full max-w-[45rem] flex-col gap-3">
              {assistant.error ? (
                <AssistantErrorBanner message={assistant.error} onDismiss={assistant.clearError} />
              ) : null}
              {assistant.view === "chat"
                ? assistant.pendingApprovals.map((approval) => (
                    <WebAssistantApprovalCard
                      key={approval.requestId}
                      approval={approval}
                      respondingApprovalId={assistant.respondingApprovalId}
                      onRespond={(requestId, decision) =>
                        assistant.respondToApproval(requestId, decision)
                      }
                    />
                  ))
                : null}
              {assistant.view === "chat"
                ? assistant.pendingUserInputs.map((userInput) => (
                    <WebAssistantQuestionCard
                      key={userInput.requestId}
                      pendingUserInput={userInput}
                      submitting={assistant.respondingUserInputId === userInput.requestId}
                      onSubmit={assistant.respondToUserInput}
                      onDismiss={assistant.dismissUserInput}
                    />
                  ))
                : null}
              {assistant.view === "chat"
                ? assistant.pendingModelPicks.map((modelPick) => {
                    const targetEnvId = modelPick.targetEnvironmentId ?? assistant.environmentId!;
                    const targetConfig =
                      assistant.configs.get(targetEnvId) ?? assistant.serverConfig;
                    const targetProviders = assistant.providersByEnvironment.get(targetEnvId) ?? [];
                    return (
                      <WebAssistantModelPickCard
                        key={modelPick.id}
                        request={modelPick}
                        environmentId={targetEnvId}
                        serverConfig={targetConfig}
                        providers={targetProviders}
                        submitting={assistant.respondingModelPickId === modelPick.id}
                        onAnswer={assistant.answerModelPick}
                      />
                    );
                  })
                : null}
              <AssistantComposer
                environmentId={assistant.environmentId}
                projectId={assistant.assistantProject?.id ?? null}
                view={assistant.view}
                preserveScrollDuring={preserveScrollDuring}
                draftText={assistant.draftText}
                onDraftChange={assistant.setDraftText}
                placeholder={composerPlaceholder}
                busy={assistant.activeThreadBusy}
                waitingOnUser={waitingOnUser}
                rows={rows}
                onSend={sendFromComposer}
                onVoiceSend={sendSpoken}
                onVoiceStart={() => assistant.setView("chat")}
                onStop={() => void assistant.stopActiveTurn()}
              />
            </div>
          </div>
        ) : null}
      </div>

      {detail ? (
        <div className="absolute inset-0 z-30 flex flex-col bg-background">
          <AssistantTaskDetail
            detail={detail}
            reminders={assistant.reminders}
            busy={detail.task !== null && assistant.taskBusyId === detail.task.id}
            ready={ready}
            electron={isElectron}
            banner={
              assistant.error ? (
                <AssistantErrorBanner message={assistant.error} onDismiss={assistant.clearError} />
              ) : null
            }
            resourceAction={resourceAction}
            onBack={closeDetail}
            onSetDone={(task, done) => void assistant.setTaskDone(task, done)}
            onToggleStep={(task, step) => void assistant.toggleTaskStep(task, step)}
            onAddToCalendar={addStepToCalendar}
            onDelete={setDeletingTask}
            onStart={() => startDetailTask(detail)}
            onOpenChat={() => openDetailChat(detail)}
          />
        </div>
      ) : null}

      <AssistantAddTaskDialog
        source={addTaskSource}
        busy={assistant.creatingTask}
        suggestedTitles={assistant.suggestedTitles}
        suggestTaskTitles={assistant.suggestTaskTitles}
        onClose={() => setAddTaskSource(null)}
        onCreate={handleCreateTask}
      />

      <AssistantTaskDeleteDialog
        task={deletingTask}
        busy={deletingTask !== null && assistant.taskBusyId === deletingTask.id}
        onClose={() => setDeletingTask(null)}
        onConfirm={(task, deleteReminder) => void confirmDeleteTask(task, deleteReminder)}
      />
    </SidebarInset>
  );
}
