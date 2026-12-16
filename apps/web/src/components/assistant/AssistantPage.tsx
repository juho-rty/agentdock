import { savedTaskGroupTailRowIds } from "@t3tools/client-runtime/assistant-feed";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { mediaFileReference } from "@t3tools/client-runtime/media-reference";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import type {
  AssistantTask,
  AssistantTaskCreateInput,
  AssistantTaskResource,
  AssistantTaskStep,
  ChatAttachment,
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  ProviderApprovalDecision,
  RuntimeRequestId,
  ScopedThreadRef,
  UploadChatAttachment,
} from "@t3tools/contracts";
import type {
  AssistantBriefing,
  AssistantBriefingSuggestion,
} from "@t3tools/shared/assistantBriefing";
import { imageMimeType } from "@t3tools/shared/image";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowDownIcon,
  BellIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  EllipsisIcon,
  FileIcon,
  ListChecksIcon,
  ListPlusIcon,
  PlayIcon,
  Redo2Icon,
  SunIcon,
  XIcon,
} from "lucide-react";
import { Activity, memo, useLayoutEffect, useRef, useState } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { isElectron } from "../../env";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useRightPanelStore } from "../../rightPanelStore";
import { AgentDockMark } from "../AgentDockMark";
import ChatMarkdown from "../ChatMarkdown";
import { CompactMediaFallbackContext } from "../chat/ChatMarkdownMedia";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { HtmlRenderFrame } from "../chat/HtmlRenderFrame";
import { AttachmentImage } from "../media/AttachmentImage";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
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
  AssistantDuetTaskRow,
  AssistantTaskDeleteDialog,
  TaskCard,
  TasksAndRoutinesView,
} from "./AssistantTasksView";
import {
  ASSISTANT_FEED_INITIAL_WINDOW,
  ASSISTANT_FEED_WINDOW_STEP,
  assistantFeedBriefings,
  assistantFeedRowsEqual,
  assistantSuggestionSearch,
  assistantTaskDetailFromTask,
  buildAssistantFeedRows,
  resolveAssistantTaskDetail,
  type AssistantFeedRow,
  type AssistantRoutineKind,
  type AssistantTaskDetail as AssistantTaskDetailModel,
  type AssistantTaskSearch,
} from "./assistantPage.logic";
import {
  useFarFromBottom,
  useStickToBottom,
  type StickToBottomPrependAnchor,
} from "./useStickToBottom";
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

const AssistantUserAttachmentGrid = memo(function AssistantUserAttachmentGrid(props: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly previewUrls?: Readonly<Record<string, string>> | undefined;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const images = props.attachments.filter(
    (attachment) => attachment.type === "image" || imageMimeType(attachment) !== null,
  );
  const files = props.attachments.filter(
    (attachment) => attachment.type !== "image" && imageMimeType(attachment) === null,
  );
  const resources = images.map((attachment) => ({
    _tag: "attachment" as const,
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType: attachment.mimeType,
  }));
  const hostUrls = useAssetUrls(props.environmentId, resources);
  const resolvedImages = images.map((attachment, index) => ({
    attachment,
    src: props.previewUrls?.[attachment.id] ?? hostUrls[index] ?? null,
    resource: resources[index]!,
  }));

  const openPreview = (index: number) => {
    const items = resolvedImages.map((entry) => ({
      src: entry.src,
      name: entry.attachment.name,
      mimeType: entry.attachment.mimeType,
      actionsSource: {
        kind: "image" as const,
        src: entry.src,
        name: entry.attachment.name,
        asset: { environmentId: props.environmentId, resource: entry.resource },
      },
    }));
    props.onExpandImage({ images: items, index });
  };

  return (
    <>
      {resolvedImages.length > 0 ? (
        <div
          className={cn(
            "grid max-w-[82%] justify-items-end gap-1.5",
            resolvedImages.length === 1 ? "grid-cols-1" : "grid-cols-2",
          )}
        >
          {resolvedImages.map((entry, index) => (
            <button
              key={entry.attachment.id}
              type="button"
              aria-label={gt("Open {name}", { name: entry.attachment.name })}
              onClick={() => openPreview(index)}
              className="group relative cursor-pointer overflow-hidden rounded-2xl border border-border/60 bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              {entry.src ? (
                <AttachmentImage
                  src={entry.src}
                  name={entry.attachment.name}
                  mimeType={entry.attachment.mimeType}
                  alt={entry.attachment.name}
                  className={cn(
                    "block object-cover transition-transform duration-150 group-hover:scale-[1.01]",
                    resolvedImages.length === 1
                      ? "max-h-72 max-w-[18rem] w-auto"
                      : "aspect-[4/3] h-32 w-40",
                  )}
                />
              ) : (
                <div
                  className={cn(
                    "flex items-center justify-center",
                    resolvedImages.length === 1 ? "h-36 w-48" : "h-32 w-40",
                  )}
                >
                  <Spinner size="xs" />
                </div>
              )}
            </button>
          ))}
        </div>
      ) : null}
      {files.length > 0 ? (
        <div className="flex max-w-[82%] flex-wrap justify-end gap-1.5">
          {files.map((file) => (
            <span
              key={file.id}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-muted/50 px-2.5 py-1 text-xs text-foreground"
            >
              <FileIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate">{file.name}</span>
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
});

const USER_BUBBLE_CLASS_NAME =
  "max-w-[82%] rounded-3xl px-4 py-2.5 text-base leading-relaxed whitespace-pre-wrap break-words text-primary-foreground sm:text-sm";

const EMPTY_LINKED_TASKS: ReadonlyArray<AssistantTask> = [];
const EMPTY_DONE_TASK_IDS: ReadonlySet<string> = new Set();

function AssistantLiveBriefingCard(props: {
  readonly briefing: AssistantBriefing;
  readonly doneTaskIds: ReadonlySet<string>;
  readonly onOpenSuggestion: (suggestion: AssistantBriefingSuggestion) => void;
}) {
  const nowMinute = useNowMinute();
  const now = new Date(Date.parse(`${nowMinute}:00.000Z`));
  return (
    <AssistantBriefingCard
      briefing={props.briefing}
      at={now}
      doneTaskIds={props.doneTaskIds}
      onOpenSuggestion={props.onOpenSuggestion}
    />
  );
}

interface AssistantFeedRowItemProps {
  readonly row: AssistantFeedRow;
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | undefined;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly tasksAvailable: boolean;
  readonly ready: boolean;
  readonly savedTask: AssistantTask | null;
  readonly linkedTasks: ReadonlyArray<AssistantTask>;
  readonly doneTaskIds: ReadonlySet<string>;
  readonly busyTaskId: AssistantTask["id"] | null;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly showViewAllTasks: boolean;
  readonly onOpenDetail: (search: AssistantTaskSearch) => void;
  readonly onShowTasks?: (() => void) | undefined;
  readonly onOpenSuggestion: (suggestion: AssistantBriefingSuggestion) => void;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onOpenMessageAddTask: (messageId: string, text: string) => void;
  readonly onStartSavedTask: (task: AssistantTask) => void;
  readonly onSetTaskDone: (task: AssistantTask, done: boolean) => void;
  readonly onRequestDeleteTask: (task: AssistantTask) => void;
  readonly onStopTask: (ref: ScopedThreadRef) => void;
  readonly onRespondApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    targetRef: ScopedThreadRef,
  ) => Promise<unknown>;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
}

function assistantFeedRowItemPropsEqual(
  prev: AssistantFeedRowItemProps,
  next: AssistantFeedRowItemProps,
): boolean {
  return (
    assistantFeedRowsEqual(prev.row, next.row) &&
    prev.environmentId === next.environmentId &&
    prev.workspaceRoot === next.workspaceRoot &&
    (prev.activeThreadRef === next.activeThreadRef ||
      (prev.activeThreadRef !== null &&
        next.activeThreadRef !== null &&
        prev.activeThreadRef.environmentId === next.activeThreadRef.environmentId &&
        prev.activeThreadRef.threadId === next.activeThreadRef.threadId)) &&
    prev.tasksAvailable === next.tasksAvailable &&
    prev.ready === next.ready &&
    prev.savedTask === next.savedTask &&
    prev.busyTaskId === next.busyTaskId &&
    prev.respondingApprovalId === next.respondingApprovalId &&
    prev.showViewAllTasks === next.showViewAllTasks &&
    prev.onShowTasks === next.onShowTasks &&
    (prev.linkedTasks === next.linkedTasks ||
      (prev.linkedTasks.length === next.linkedTasks.length &&
        prev.linkedTasks.every((task, index) => task === next.linkedTasks[index]))) &&
    (prev.doneTaskIds === next.doneTaskIds ||
      (prev.doneTaskIds.size === next.doneTaskIds.size &&
        [...prev.doneTaskIds].every((id) => next.doneTaskIds.has(id)))) &&
    prev.onOpenDetail === next.onOpenDetail &&
    prev.onOpenSuggestion === next.onOpenSuggestion &&
    prev.onOpenThread === next.onOpenThread &&
    prev.onOpenMessageAddTask === next.onOpenMessageAddTask &&
    prev.onStartSavedTask === next.onStartSavedTask &&
    prev.onSetTaskDone === next.onSetTaskDone &&
    prev.onRequestDeleteTask === next.onRequestDeleteTask &&
    prev.onStopTask === next.onStopTask &&
    prev.onRespondApproval === next.onRespondApproval &&
    prev.onExpandImage === next.onExpandImage
  );
}

function ViewAllTasksButton(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card px-3.5 py-1.5 text-sm font-medium text-foreground shadow-2xs transition-colors outline-none hover:border-border hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-60"
    >
      <ListChecksIcon aria-hidden className="size-4 shrink-0 text-foreground" />
      <span>{props.label}</span>
      <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
}

const AssistantFeedRowItem = memo(function AssistantFeedRowItem(props: AssistantFeedRowItemProps) {
  const gt = useGT();
  const { row } = props;
  const fixedAt = row.kind === "assistant" && row.at !== null ? new Date(row.at) : null;

  switch (row.kind) {
    case "routine": {
      const RoutineIcon = ROUTINE_ICONS[row.routine];
      return (
        <div className="flex justify-center py-1">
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
        <div className="flex justify-center py-1">
          <button
            type="button"
            onClick={() => props.onOpenDetail({ task: row.taskId })}
            className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-muted/50 px-3 py-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <PlayIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{gt("Started · {title}", { title: row.title })}</span>
          </button>
        </div>
      );
    case "user":
      return (
        <div className="flex flex-col items-end gap-1.5">
          {row.steer ? (
            <span className="me-1 flex items-center gap-1 text-xs leading-none text-muted-foreground">
              <Redo2Icon aria-hidden className="size-3" />
              {gt("Steer", { $context: "noun, a message that steers the running turn" })}
            </span>
          ) : null}
          {props.environmentId && row.attachments.length > 0 ? (
            <AssistantUserAttachmentGrid
              environmentId={props.environmentId}
              attachments={row.attachments}
              onExpandImage={props.onExpandImage}
            />
          ) : null}
          {row.text.length > 0 ? (
            <div className={cn(USER_BUBBLE_CLASS_NAME, "bg-primary")}>{row.text}</div>
          ) : null}
        </div>
      );
    case "pending":
      return (
        <div className="flex flex-col items-end gap-1.5">
          {props.environmentId && row.attachments.length > 0 ? (
            <AssistantUserAttachmentGrid
              environmentId={props.environmentId}
              attachments={row.attachments}
              previewUrls={row.previewUrls}
              onExpandImage={props.onExpandImage}
            />
          ) : null}
          {row.text.length > 0 ? (
            <div className={cn(USER_BUBBLE_CLASS_NAME, "bg-primary/55")}>{row.text}</div>
          ) : null}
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
        props.tasksAvailable && !row.streaming && row.briefing === null && row.text.length > 0;
      // Each message is its own card, so consecutive messages never read as one.
      return (
        <div className="flex min-w-0 flex-col gap-3">
          {row.text ? (
            <div className="group/msg relative min-w-0 rounded-3xl bg-message px-5 py-4 text-base leading-relaxed text-message-foreground sm:px-6 sm:text-sm">
              {canAddTask ? (
                <div className="absolute top-2.5 right-2.5 z-10 opacity-0 transition-opacity group-hover/msg:opacity-100 group-focus-within/msg:opacity-100 has-data-[popup-open]:opacity-100">
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt("Message actions")}
                        />
                      }
                    >
                      <EllipsisIcon />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem onClick={() => props.onOpenMessageAddTask(row.id, row.text)}>
                        <ListPlusIcon aria-hidden />
                        <span>{gt("Add as task")}</span>
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                </div>
              ) : null}
              <CompactMediaFallbackContext value={true}>
                <ChatMarkdown
                  text={row.text}
                  cwd={props.workspaceRoot}
                  threadRef={props.activeThreadRef ?? undefined}
                  environmentId={props.environmentId ?? undefined}
                  isStreaming={row.streaming}
                />
              </CompactMediaFallbackContext>
            </div>
          ) : null}
          {props.linkedTasks.map((linked) => (
            <AssistantDuetTaskRow
              key={linked.id}
              variant="card"
              task={linked}
              busy={props.busyTaskId === linked.id}
              disabled={!props.ready}
              onOpen={(task) => props.onOpenDetail({ task: task.id })}
              onStart={props.onStartSavedTask}
              onSetDone={props.onSetTaskDone}
              onDelete={props.ready ? props.onRequestDeleteTask : undefined}
            />
          ))}
          {props.linkedTasks.length > 0 && props.showViewAllTasks && props.onShowTasks ? (
            <ViewAllTasksButton
              label={gt("View all tasks")}
              disabled={!props.ready}
              onClick={props.onShowTasks}
            />
          ) : null}
          {row.briefing ? (
            fixedAt ? (
              <AssistantBriefingCard
                briefing={row.briefing}
                at={fixedAt}
                doneTaskIds={props.doneTaskIds}
                onOpenSuggestion={props.onOpenSuggestion}
              />
            ) : (
              <AssistantLiveBriefingCard
                briefing={row.briefing}
                doneTaskIds={props.doneTaskIds}
                onOpenSuggestion={props.onOpenSuggestion}
              />
            )
          ) : null}
        </div>
      );
    }
    case "saved-task": {
      const live = props.savedTask;
      if (live?.status === "dismissed" || (props.tasksAvailable && !live)) return null;
      return (
        <div className="flex flex-col gap-2">
          {live ? (
            <AssistantDuetTaskRow
              variant="card"
              task={live}
              busy={props.busyTaskId === live.id}
              disabled={!props.ready}
              onOpen={(task) => props.onOpenDetail({ task: task.id })}
              onStart={props.onStartSavedTask}
              onSetDone={props.onSetTaskDone}
              onDelete={props.ready ? props.onRequestDeleteTask : undefined}
            />
          ) : (
            <button
              type="button"
              onClick={() => props.onOpenDetail({ task: row.taskId })}
              className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-border/70 bg-card px-4 py-2.5 text-left shadow-2xs transition-colors outline-none hover:border-border focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <CircleDashedIcon aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
                {row.title}
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />
            </button>
          )}
          {props.showViewAllTasks && props.onShowTasks ? (
            <ViewAllTasksButton
              label={gt("View all tasks")}
              disabled={!props.ready}
              onClick={props.onShowTasks}
            />
          ) : null}
        </div>
      );
    }
    case "task":
      return (
        <TaskCard
          entry={row.entry}
          respondingApprovalId={props.respondingApprovalId}
          onOpenThread={props.onOpenThread}
          onStopTask={props.onStopTask}
          onRespondApproval={props.onRespondApproval}
        />
      );
    case "html":
      return props.environmentId ? (
        <div className="overflow-hidden rounded-3xl border border-border/70 bg-card">
          <HtmlRenderFrame
            environmentId={props.environmentId}
            htmlRender={row.render}
            threadRef={props.activeThreadRef ?? undefined}
          />
        </div>
      ) : null;
  }
}, assistantFeedRowItemPropsEqual);

export const AssistantFeed = memo(function AssistantFeed(props: {
  readonly threadKey: string;
  readonly rows: ReadonlyArray<AssistantFeedRow>;
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | undefined;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly tasksAvailable: boolean;
  readonly ready: boolean;
  readonly savedTaskById: ReadonlyMap<AssistantTask["id"], AssistantTask>;
  readonly manualLinkedTasksByMessageId: ReadonlyMap<string, ReadonlyArray<AssistantTask>>;
  readonly doneTaskIds: ReadonlySet<string>;
  readonly taskBusyId: string | null;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly liveStatusLabel: string | null;
  readonly startBriefing: AssistantBriefing;
  readonly hasMoreHistory: boolean;
  readonly loadingHistory: boolean;
  readonly historyError: string | null;
  readonly onLoadEarlierHistory: () => void;
  readonly capturePrependAnchor: () => StickToBottomPrependAnchor | null;
  readonly restorePrependAnchor: (anchor: StickToBottomPrependAnchor) => void;
  readonly onOpenDetail: (search: AssistantTaskSearch) => void;
  readonly onShowTasks?: (() => void) | undefined;
  readonly onOpenSuggestion: (suggestion: AssistantBriefingSuggestion) => void;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onOpenMessageAddTask: (messageId: string, text: string) => void;
  readonly onStartSavedTask: (task: AssistantTask) => void;
  readonly onSetTaskDone: (task: AssistantTask, done: boolean) => void;
  readonly onRequestDeleteTask: (task: AssistantTask) => void;
  readonly onStopTask: (ref: ScopedThreadRef) => void;
  readonly onRespondApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    targetRef: ScopedThreadRef,
  ) => Promise<unknown>;
  readonly onExpandImage: (preview: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [windowOverride, setWindowOverride] = useState<{
    readonly threadKey: string;
    readonly visibleCount: number;
    readonly anchorRowId: string | null;
  } | null>(null);
  const activeOverride =
    windowOverride !== null && windowOverride.threadKey === props.threadKey ? windowOverride : null;
  let anchorIndex = 0;
  if (activeOverride !== null) {
    if (activeOverride.anchorRowId === null) {
      anchorIndex = 0;
    } else {
      const found = props.rows.findIndex((row) => row.id === activeOverride.anchorRowId);
      anchorIndex =
        found >= 0 ? found : Math.max(0, props.rows.length - activeOverride.visibleCount);
    }
  } else if (props.rows.length > ASSISTANT_FEED_INITIAL_WINDOW) {
    anchorIndex = props.rows.length - ASSISTANT_FEED_INITIAL_WINDOW;
  }
  const visibleRows = anchorIndex > 0 ? props.rows.slice(anchorIndex) : props.rows;
  const hasHiddenLocalRows = anchorIndex > 0;
  const canLoadEarlier = hasHiddenLocalRows || props.hasMoreHistory || props.historyError !== null;
  const showFeed = props.rows.length > 0 || props.liveStatusLabel !== null;
  const linkedTaskCountByMessageId = new Map<string, number>();
  for (const [messageId, list] of props.manualLinkedTasksByMessageId) {
    linkedTaskCountByMessageId.set(messageId, list.length);
  }
  const savedTaskTailRowIds = savedTaskGroupTailRowIds(
    visibleRows.map((row) =>
      row.kind === "saved-task"
        ? { id: row.id, kind: row.kind, taskId: row.taskId }
        : row.kind === "assistant"
          ? {
              id: row.id,
              kind: row.kind,
              hasText: row.text.length > 0,
              hasBriefing: row.briefing !== null,
            }
          : { id: row.id, kind: row.kind },
    ),
    {
      tasksLoaded: props.tasksAvailable,
      savedTaskById: props.savedTaskById,
      linkedTaskCountByMessageId,
    },
  );

  const firstVisibleRowId = visibleRows[0]?.id ?? null;
  const pendingPrependRef = useRef<{
    readonly anchor: StickToBottomPrependAnchor | null;
    readonly firstRowId: string | null;
  } | null>(null);
  const { restorePrependAnchor } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores scroll position after prepending older rows into the window
  useLayoutEffect(() => {
    const pending = pendingPrependRef.current;
    if (!pending || pending.firstRowId === firstVisibleRowId) return;
    pendingPrependRef.current = null;
    if (pending.anchor) restorePrependAnchor(pending.anchor);
  }, [firstVisibleRowId, restorePrependAnchor]);

  const handleLoadEarlier = () => {
    pendingPrependRef.current = {
      anchor: props.capturePrependAnchor(),
      firstRowId: firstVisibleRowId,
    };
    if (hasHiddenLocalRows) {
      const nextIndex = Math.max(0, anchorIndex - ASSISTANT_FEED_WINDOW_STEP);
      setWindowOverride({
        threadKey: props.threadKey,
        visibleCount: props.rows.length - nextIndex,
        anchorRowId: nextIndex === 0 ? null : props.rows[nextIndex]!.id,
      });
      return;
    }
    if (props.hasMoreHistory && !props.loadingHistory) {
      props.onLoadEarlierHistory();
    }
  };

  return (
    <div className="flex flex-col gap-5 pt-2 pb-2">
      {showFeed && canLoadEarlier ? (
        <div className="flex flex-col gap-1.5">
          {hasHiddenLocalRows || props.hasMoreHistory ? (
            <button
              type="button"
              disabled={!hasHiddenLocalRows && props.loadingHistory}
              aria-label={gt("Load earlier turns")}
              onClick={handleLoadEarlier}
              className="flex w-full cursor-pointer items-center gap-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-60"
            >
              <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
              <span className="shrink-0">
                {!hasHiddenLocalRows && props.loadingHistory
                  ? gt("Loading earlier turns…")
                  : gt("Load earlier turns")}
              </span>
              <span aria-hidden="true" className="h-px flex-1 bg-border/70" />
            </button>
          ) : null}
          {!hasHiddenLocalRows && props.historyError !== null ? (
            <p role="status" className="text-center text-xs text-muted-foreground">
              {threadErrorText(props.historyError, messages)}
            </p>
          ) : null}
        </div>
      ) : null}
      {showFeed ? (
        visibleRows.map((row) => {
          const savedTask =
            row.kind === "saved-task"
              ? (props.savedTaskById.get(row.taskId as AssistantTask["id"]) ?? null)
              : null;
          const linkedTasks =
            row.kind === "assistant"
              ? (props.manualLinkedTasksByMessageId.get(row.id) ?? EMPTY_LINKED_TASKS)
              : EMPTY_LINKED_TASKS;
          const rowBusyTaskId =
            row.kind === "saved-task" && savedTask && props.taskBusyId === savedTask.id
              ? savedTask.id
              : row.kind === "assistant" &&
                  linkedTasks.some((linked) => linked.id === props.taskBusyId)
                ? (props.taskBusyId as AssistantTask["id"])
                : null;
          const rowRespondingApprovalId =
            row.kind === "task" &&
            row.entry.childApproval &&
            props.respondingApprovalId === row.entry.childApproval.approval.requestId
              ? props.respondingApprovalId
              : null;
          return (
            <AssistantFeedRowItem
              key={row.id}
              row={row}
              environmentId={props.environmentId}
              workspaceRoot={props.workspaceRoot}
              activeThreadRef={props.activeThreadRef}
              tasksAvailable={props.tasksAvailable}
              ready={props.ready}
              savedTask={savedTask}
              linkedTasks={linkedTasks}
              doneTaskIds={
                row.kind === "assistant" && row.briefing !== null
                  ? props.doneTaskIds
                  : EMPTY_DONE_TASK_IDS
              }
              busyTaskId={rowBusyTaskId}
              respondingApprovalId={rowRespondingApprovalId}
              showViewAllTasks={Boolean(props.onShowTasks) && savedTaskTailRowIds.has(row.id)}
              onOpenDetail={props.onOpenDetail}
              onShowTasks={props.onShowTasks}
              onOpenSuggestion={props.onOpenSuggestion}
              onOpenThread={props.onOpenThread}
              onOpenMessageAddTask={props.onOpenMessageAddTask}
              onStartSavedTask={props.onStartSavedTask}
              onSetTaskDone={props.onSetTaskDone}
              onRequestDeleteTask={props.onRequestDeleteTask}
              onStopTask={props.onStopTask}
              onRespondApproval={props.onRespondApproval}
              onExpandImage={props.onExpandImage}
            />
          );
        })
      ) : (
        <AssistantLiveBriefingCard
          briefing={props.startBriefing}
          doneTaskIds={props.doneTaskIds}
          onOpenSuggestion={props.onOpenSuggestion}
        />
      )}
      {showFeed ? (
        <div className="flex h-6 shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {props.liveStatusLabel !== null ? (
            <>
              <Spinner size="xs" />
              <span className="truncate">{props.liveStatusLabel}</span>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

const EMPTY_SAVED_TASKS: ReadonlyArray<AssistantTask> = [];

export function AssistantPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const search = useSearch({ from: "/_chat/assistant" });
  const assistant = useWebPersistentAssistant();
  const scroll = useStickToBottom();
  const {
    attachScroll,
    attachContent,
    stickToBottom,
    preserveScrollDuring,
    capturePrependAnchor,
    restorePrependAnchor,
  } = scroll;
  const farFromBottom = useFarFromBottom(scroll);
  const [deletingTask, setDeletingTask] = useState<AssistantTask | null>(null);
  const [addTaskSource, setAddTaskSource] = useState<AssistantAddTaskSource | null>(null);
  const [expandedImage, setExpandedImage] = useState<ExpandedImagePreview | null>(null);
  // Set when this page pushed the detail entry, so closing it can return to that entry.
  const detailOpenedHere = useRef(false);

  const ready = Boolean(assistant.environmentId && assistant.assistantModel);
  const activeThreadKey = assistant.activeThreadRef
    ? scopedThreadKey(assistant.activeThreadRef)
    : null;
  const rows = buildAssistantFeedRows({
    items: assistant.visibleTurnItems,
    environmentId: assistant.environmentId,
    taskByChildKey: assistant.taskByChildKey,
    tasks: assistant.tasks,
    pending: assistant.pendingMessages,
  });
  const savedTaskRowIdsInFeed = new Set(
    rows
      .filter(
        (row): row is Extract<AssistantFeedRow, { kind: "saved-task" }> =>
          row.kind === "saved-task",
      )
      .map((row) => row.taskId),
  );
  const lastConversationRow = rows.findLast((row) => row.kind !== "pending");
  // Shown in a fixed-height slot after the rows, so it coming and going between streamed
  // messages and tool calls never changes the list height.
  const liveStatusLabel =
    assistant.activeThreadBusy &&
    !(lastConversationRow?.kind === "assistant" && lastConversationRow.streaming)
      ? liveActivityLabel(assistant.visibleTurnItems, gt)
      : null;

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

  const savedTasks = assistant.assistantTasks ?? EMPTY_SAVED_TASKS;
  const savedTaskById = new Map(savedTasks.map((task) => [task.id, task] as const));
  const doneTaskIds = new Set(
    savedTasks.filter((task) => task.status === "done").map((task) => task.id),
  );
  const manualLinkedTasksByMessageId = new Map<string, Array<AssistantTask>>();
  for (const task of savedTasks) {
    if (
      !task.sourceMessageId ||
      task.status === "dismissed" ||
      savedTaskRowIdsInFeed.has(task.id)
    ) {
      continue;
    }
    const list = manualLinkedTasksByMessageId.get(task.sourceMessageId);
    if (list) list.push(task);
    else manualLinkedTasksByMessageId.set(task.sourceMessageId, [task]);
  }
  const detail =
    search.task === undefined && search.suggestion === undefined
      ? null
      : resolveAssistantTaskDetail({
          search,
          tasks: savedTasks,
          briefings: [...assistantFeedBriefings(rows), { briefing: startBriefing, at: null }],
        });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a newly opened conversation starts at its latest message
  useLayoutEffect(() => {
    if (activeThreadKey !== null) stickToBottom();
  }, [activeThreadKey, stickToBottom]);

  const openThread = useStableCallback((ref: ScopedThreadRef) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  });
  const openGeneralSettings = () => void navigate({ to: "/settings/general" });
  const showTasksView = useStableCallback(() => assistant.setView("tasks"));
  const backToChat = () => assistant.setView("chat");
  const openManualAddTask = () => {
    setAddTaskSource((current) => ({ kind: "manual", nonce: (current?.nonce ?? 0) + 1 }));
  };
  const openMessageAddTask = useStableCallback((messageId: string, text: string) => {
    setAddTaskSource((current) => ({
      kind: "message",
      messageId,
      text,
      nonce: (current?.nonce ?? 0) + 1,
    }));
  });

  const openDetail = useStableCallback((next: AssistantTaskSearch) => {
    detailOpenedHere.current = true;
    void navigate({ to: "/assistant", search: next });
  });
  const openSuggestion = useStableCallback((suggestion: AssistantBriefingSuggestion) => {
    openDetail(assistantSuggestionSearch(suggestion));
  });
  const closeDetail = () => {
    if (detailOpenedHere.current) {
      detailOpenedHere.current = false;
      router.history.back();
      return;
    }
    void navigate({ to: "/assistant", search: {}, replace: true });
  };
  const showLatestChat = () => {
    assistant.setView("chat");
    if (detail) closeDetail();
    stickToBottom();
  };

  const startDetailTask = (task: AssistantTaskDetailModel) => {
    showLatestChat();
    if (!task.started) void assistant.startTask(task);
  };
  const startSavedTask = useStableCallback((task: AssistantTask) => {
    startDetailTask(assistantTaskDetailFromTask(task));
  });
  const syncReminders = useStableCallback(() => void assistant.syncReminders());
  const openTodo = useStableCallback((task: AssistantTask) => openDetail({ task: task.id }));
  const setTaskDone = useStableCallback((task: AssistantTask, done: boolean) => {
    void assistant.setTaskDone(task, done);
  });
  const requestDeleteTask = useStableCallback((task: AssistantTask) => {
    setDeletingTask(task);
  });
  const stopTask = useStableCallback((ref: ScopedThreadRef) => {
    void assistant.stopTask(ref);
  });
  const respondApproval = useStableCallback(
    (requestId: RuntimeRequestId, decision: ProviderApprovalDecision, ref: ScopedThreadRef) =>
      assistant.respondToApproval(requestId, decision, ref),
  );
  const handleExpandImage = useStableCallback((preview: ExpandedImagePreview) => {
    setExpandedImage(preview);
  });
  const handleLoadEarlierHistory = useStableCallback(() => {
    void assistant.loadEarlierHistory();
  });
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
    showLatestChat();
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

  const sendFromComposer = useStableCallback(
    async (text: string, attachments: ReadonlyArray<UploadChatAttachment>): Promise<boolean> => {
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
      const threadId = await assistant.sendText(text, {
        clearDraft: true,
        reply: true,
        attachments,
      });
      return threadId !== null;
    },
  );
  const sendSpoken = useStableCallback(async (text: string): Promise<boolean> => {
    stickToBottom();
    return (await assistant.sendText(text, { clearDraft: true, reply: true })) !== null;
  });
  const handleVoiceStart = useStableCallback(() => assistant.setView("chat"));
  const handleStopTurn = useStableCallback(() => {
    void assistant.stopActiveTurn();
  });

  const unavailable = assistant.unreachableHost ? (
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
          <T>Connect a computer with AgentDock and GPT-6.3 Astra to use Assistant.</T>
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
  ) : null;

  const tasks = (
    <TasksAndRoutinesView
      key={assistant.environmentId}
      todos={assistant.assistantTasks}
      reminders={assistant.reminders}
      syncingReminders={assistant.syncingReminders}
      todoBusyId={assistant.taskBusyId}
      onSyncReminders={syncReminders}
      onOpenTodo={openTodo}
      onStartTodo={startSavedTask}
      onSetTodoDone={setTaskDone}
      onDeleteTodo={setDeletingTask}
      pendingApprovals={assistant.pendingApprovals}
      tasks={assistant.tasks}
      routines={assistant.routines}
      routineBusyId={assistant.routineBusyId}
      respondingApprovalId={assistant.respondingApprovalId}
      canManageRoutines={ready}
      onOpenThread={openThread}
      onStopTask={stopTask}
      onRespondAssistantApproval={(requestId, decision, options) =>
        assistant.respondToApproval(requestId, decision, undefined, options)
      }
      onRespondApproval={respondApproval}
      onTogglePreset={assistant.togglePresetRoutine}
      onToggleRoutine={assistant.toggleRoutineEnabled}
      onRunRoutineNow={async (task) => {
        if (await assistant.runRoutineNow(task)) showLatestChat();
      }}
      onDeleteRoutine={assistant.deleteRoutine}
    />
  );

  const chat = (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={attachScroll}
        className="min-h-0 flex-1 overflow-y-auto px-4 scrollbar-gutter-both sm:px-6"
      >
        <div ref={attachContent} className="mx-auto w-full max-w-[45rem]">
          <AssistantHeaderSpacer />
          <AssistantFeed
            threadKey={activeThreadKey ?? "empty"}
            rows={rows}
            environmentId={assistant.environmentId}
            workspaceRoot={assistant.assistantProject?.workspaceRoot}
            activeThreadRef={assistant.activeThreadRef}
            tasksAvailable={tasksAvailable}
            ready={ready}
            savedTaskById={savedTaskById}
            manualLinkedTasksByMessageId={manualLinkedTasksByMessageId}
            doneTaskIds={doneTaskIds}
            taskBusyId={assistant.taskBusyId}
            respondingApprovalId={assistant.respondingApprovalId}
            liveStatusLabel={liveStatusLabel}
            startBriefing={startBriefing}
            hasMoreHistory={assistant.hasMoreHistory}
            loadingHistory={assistant.loadingHistory}
            historyError={assistant.historyError}
            onLoadEarlierHistory={handleLoadEarlierHistory}
            capturePrependAnchor={capturePrependAnchor}
            restorePrependAnchor={restorePrependAnchor}
            onOpenDetail={openDetail}
            onShowTasks={showTasksView}
            onOpenSuggestion={openSuggestion}
            onOpenThread={openThread}
            onOpenMessageAddTask={openMessageAddTask}
            onStartSavedTask={startSavedTask}
            onSetTaskDone={setTaskDone}
            onRequestDeleteTask={requestDeleteTask}
            onStopTask={stopTask}
            onRespondApproval={respondApproval}
            onExpandImage={handleExpandImage}
          />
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
            onBackToChat={backToChat}
            onAvatarPress={() => {
              assistant.setView("chat");
              stickToBottom();
            }}
            onTasksPress={showTasksView}
            onAddTask={openManualAddTask}
          />
        </AssistantFloatingHeader>

        {unavailable ?? (
          <>
            <Activity mode={assistant.view === "tasks" ? "visible" : "hidden"}>{tasks}</Activity>
            <Activity mode={assistant.view === "chat" ? "visible" : "hidden"}>{chat}</Activity>
          </>
        )}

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
                      onRespond={(requestId, decision, options) =>
                        assistant.respondToApproval(requestId, decision, undefined, options)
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
                draftKey={assistant.draftKey}
                placeholder={composerPlaceholder}
                busy={assistant.activeThreadBusy}
                waitingOnUser={waitingOnUser}
                rows={rows}
                onSend={sendFromComposer}
                onVoiceSend={sendSpoken}
                onVoiceStart={handleVoiceStart}
                onStop={handleStopTurn}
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
            onOpenChat={showLatestChat}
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

      {expandedImage ? (
        <ExpandedImageDialog preview={expandedImage} onClose={() => setExpandedImage(null)} />
      ) : null}
    </SidebarInset>
  );
}
