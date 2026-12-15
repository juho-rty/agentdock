import {
  assistantTaskSourceKind,
  groupAssistantTasksForDuetView,
  type AssistantTaskSourceBadgeKind,
  type AssistantTasksFilterMode,
} from "@t3tools/client-runtime/assistant-feed";
import type {
  AssistantRemindersSyncState,
  AssistantTask,
  ProviderApprovalDecision,
  RuntimeRequestId,
  ScheduledTask,
  ScopedThreadRef,
} from "@t3tools/contracts";
import {
  ASSISTANT_ROUTINE_PRESETS,
  formatRoutineScheduleSummary,
  matchAssistantRoutinePreset,
} from "@t3tools/shared/assistantRoutines";
import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import {
  BellIcon,
  CalendarClockIcon,
  CalendarIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  FileTextIcon,
  LaptopIcon,
  LinkIcon,
  ListFilterIcon,
  MessageSquareIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  SquareIcon,
  SunIcon,
  Trash2Icon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { memo, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useNowSecond } from "../../hooks/useNowSecond";
import { cn } from "../../lib/utils";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Badge } from "../ui/badge";
import {
  WebAssistantApprovalCard,
  type WebAssistantApprovalRespond,
} from "./AssistantRequestCards";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { GmailIcon } from "../Icons";
import { AssistantHeaderSpacer } from "./AssistantChrome";
import type { WebAssistantTaskEntry } from "./assistantPage.logic";

function formatElapsed(
  startedAt: DateTime.Utc | string | null | undefined,
  nowMs: number,
): string | null {
  if (!startedAt) return null;
  const startedMs =
    typeof startedAt === "string" ? Date.parse(startedAt) : DateTime.toEpochMillis(startedAt);
  if (!Number.isFinite(startedMs)) return null;
  const seconds = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function ElapsedBadge(props: { readonly startedAt: DateTime.Utc | string | null | undefined }) {
  const nowMs = useNowSecond();
  const label = formatElapsed(props.startedAt, nowMs);
  if (!label) return null;
  return <span className="font-mono text-2xs text-muted-foreground tabular-nums">{label}</span>;
}

export function TaskCard(props: {
  readonly entry: WebAssistantTaskEntry;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onStopTask?: (ref: ScopedThreadRef) => void;
  readonly onRespondApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    targetRef: ScopedThreadRef,
  ) => Promise<unknown>;
}) {
  const gt = useGT();
  const { entry } = props;
  const { subagent, childApproval, isActive, needsAttention, targetThreadRef } = entry;
  const statusFailed = subagent.status === "failed";
  const statusCancelled = subagent.status === "cancelled" || subagent.status === "interrupted";
  const statusDone = !isActive && !statusFailed && !statusCancelled;

  const statusText = needsAttention
    ? gt("Needs approval")
    : isActive
      ? gt("Working")
      : statusFailed
        ? gt("Failed")
        : statusCancelled
          ? gt("Stopped")
          : gt("Done");

  const preview =
    needsAttention && childApproval
      ? childApproval.approval.detail || childApproval.approval.requestKind
      : isActive && subagent.progress
        ? subagent.progress
        : !isActive && subagent.result
          ? subagent.result
          : null;

  return (
    <div
      className={cn(
        "group/task rounded-xl border bg-card/80 transition-colors",
        needsAttention
          ? "border-warning/50 bg-warning/5"
          : isActive
            ? "border-border hover:border-border/90"
            : "border-border/70 hover:border-border",
      )}
    >
      <div
        role={targetThreadRef ? "button" : undefined}
        tabIndex={targetThreadRef ? 0 : undefined}
        onClick={() => {
          if (targetThreadRef) props.onOpenThread(targetThreadRef);
        }}
        onKeyDown={(event) => {
          if (!targetThreadRef) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            props.onOpenThread(targetThreadRef);
          }
        }}
        className={cn(
          "flex flex-col gap-2 px-3.5 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset rounded-xl",
          targetThreadRef && "cursor-pointer",
        )}
      >
        <div className="flex items-start gap-2.5">
          <span className="mt-1 flex shrink-0 items-center justify-center">
            {needsAttention ? (
              <span className="size-2 rounded-full bg-warning motion-safe:animate-pulse" />
            ) : isActive ? (
              <Spinner size="xs" />
            ) : statusFailed ? (
              <XCircleIcon className="size-3.5 text-destructive" />
            ) : statusDone ? (
              <CheckCircle2Icon className="size-3.5 text-success" />
            ) : (
              <span className="size-2 rounded-full bg-muted-foreground/50" />
            )}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium text-foreground">
                {subagent.title || gt("Background task")}
              </span>
              <span
                className={cn(
                  "shrink-0 rounded-full px-1.5 py-0.5 text-2xs font-medium",
                  needsAttention
                    ? "bg-warning/15 text-warning"
                    : isActive
                      ? "bg-primary/10 text-primary"
                      : statusFailed
                        ? "bg-destructive/10 text-destructive"
                        : "bg-muted text-muted-foreground",
                )}
              >
                {statusText}
              </span>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              {entry.targetProjectName ? (
                <span className="truncate font-medium text-foreground/80">
                  {entry.targetProjectName}
                </span>
              ) : null}
              {entry.targetEnvironmentLabel ? (
                <span className="inline-flex items-center gap-1">
                  <LaptopIcon className="size-3" />
                  <span>{entry.targetEnvironmentLabel}</span>
                </span>
              ) : null}
              {subagent.model ? <span className="truncate">{subagent.model}</span> : null}
              {isActive ? <ElapsedBadge startedAt={subagent.startedAt} /> : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isActive && targetThreadRef && props.onStopTask ? (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Stop task")}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onStopTask?.(targetThreadRef);
                }}
              >
                <SquareIcon className="size-3 fill-current" />
              </Button>
            ) : null}
            {targetThreadRef ? (
              <ChevronRightIcon className="size-4 text-muted-foreground/60 transition-transform group-hover/task:translate-x-0.5 group-hover/task:text-foreground" />
            ) : null}
          </div>
        </div>

        {preview ? (
          <p className="line-clamp-2 pl-6 text-xs leading-relaxed text-muted-foreground">
            {preview}
          </p>
        ) : null}
      </div>

      {childApproval ? (
        <div className="border-t border-border/60 px-3.5 py-2.5 pl-9">
          <div className="flex flex-wrap items-center gap-2">
            <ComposerPendingApprovalActions
              presentation="composer"
              requestId={childApproval.approval.requestId}
              isResponding={props.respondingApprovalId === childApproval.approval.requestId}
              canRespond={childApproval.approval.responseCapability === "live"}
              options={childApproval.approval.options}
              onRespondToApproval={(requestId, decision) =>
                props.onRespondApproval(requestId, decision, childApproval.thread)
              }
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The dashed circle that checks a task or step off, filled once it is done. */
export function AssistantCheckCircle(props: {
  readonly done: boolean;
  readonly className?: string;
}) {
  return props.done ? (
    <CircleCheckIcon
      aria-hidden
      className={cn("size-5 shrink-0 fill-foreground text-background", props.className)}
    />
  ) : (
    <CircleDashedIcon
      aria-hidden
      className={cn("size-5 shrink-0 text-muted-foreground", props.className)}
    />
  );
}

/** A Reminders problem worth telling the user about, such as missing permission. */
export function assistantRemindersNotice(reminders: AssistantRemindersSyncState | null) {
  return reminders && reminders.status !== "ok" && reminders.message?.trim()
    ? reminders.message.trim()
    : null;
}

const SUGGESTED_PREVIEW_COUNT = 3;

function TaskSourceBadge(props: { readonly kind: AssistantTaskSourceBadgeKind }) {
  switch (props.kind) {
    case "email":
      return <GmailIcon className="size-5 shrink-0" />;
    case "calendar":
      return <CalendarIcon aria-hidden className="size-4.5 text-primary" />;
    case "reminder":
      return <BellIcon aria-hidden className="size-4.5 text-warning" />;
    case "thread":
      return <MessageSquareIcon aria-hidden className="size-4.5 text-muted-foreground" />;
    case "file":
      return <FileTextIcon aria-hidden className="size-4.5 text-muted-foreground" />;
    case "link":
      return <LinkIcon aria-hidden className="size-4.5 text-muted-foreground" />;
    case "task":
      return <CircleDashedIcon aria-hidden className="size-4.5 text-muted-foreground" />;
  }
}

export const AssistantDuetTaskRow = memo(function AssistantDuetTaskRow(props: {
  readonly task: AssistantTask;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly variant?: "list" | "card";
  readonly onOpen: (task: AssistantTask) => void;
  readonly onStart: (task: AssistantTask) => void;
  readonly onSetDone: (task: AssistantTask, done: boolean) => void;
  readonly onDelete?: ((task: AssistantTask) => void) | undefined;
}) {
  const gt = useGT();
  const { task } = props;
  const variant = props.variant ?? "list";
  const done = task.status === "done";
  const started = task.status === "started";
  const sourceKind = assistantTaskSourceKind(task);
  const subtitle =
    task.summary?.trim() ||
    task.description.split("\n")[0]?.trim() ||
    (started ? gt("Started") : gt("Suggested"));
  const busy = props.busy === true;
  const actionDisabled = busy || props.disabled === true;

  const content = (
    <>
      <button
        type="button"
        disabled={busy}
        aria-label={done ? gt("Reopen") : gt("Mark as done")}
        aria-pressed={done}
        onClick={() => props.onSetDone(task, !done)}
        className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-60"
      >
        {done ? <AssistantCheckCircle done /> : <TaskSourceBadge kind={sourceKind} />}
      </button>
      <button
        type="button"
        onClick={() => props.onOpen(task)}
        className="min-w-0 flex-1 cursor-pointer rounded-md py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span
          className={cn(
            "block overflow-hidden whitespace-nowrap leading-snug font-semibold [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent_100%)]",
            variant === "card" ? "text-sm" : "text-base",
            done ? "text-muted-foreground line-through" : "text-foreground",
          )}
        >
          {task.title}
        </span>
        <span
          className={cn(
            "mt-0.5 block overflow-hidden whitespace-nowrap leading-snug text-muted-foreground [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent_100%)]",
            variant === "card" ? "text-xs" : "text-sm",
          )}
        >
          {subtitle}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-1">
        {props.onDelete ? (
          <Button
            size="icon-xs"
            variant="ghost-destructive"
            aria-label={gt("Delete task")}
            disabled={busy}
            onClick={() => props.onDelete?.(task)}
          >
            <Trash2Icon />
          </Button>
        ) : null}
        <button
          type="button"
          disabled={actionDisabled}
          onClick={() => (done ? props.onSetDone(task, false) : props.onStart(task))}
          className="h-8 cursor-pointer rounded-full border border-border/80 bg-card px-4 text-sm font-medium text-foreground shadow-2xs transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-50"
        >
          {done ? gt("Reopen") : started ? gt("Open") : gt("Start")}
        </button>
      </div>
    </>
  );

  if (variant === "card") {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card px-4 py-2.5 shadow-2xs transition-colors hover:border-border">
        {content}
      </div>
    );
  }

  return (
    <li className="group/todo flex items-center gap-3 py-2.5 [contain-intrinsic-block-size:auto_60px] [content-visibility:auto]">
      {content}
    </li>
  );
});

function DuetTaskGroupHeader(props: {
  readonly label: string;
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={props.expanded}
      onClick={props.onToggle}
      className="flex cursor-pointer items-center gap-1.5 rounded-md py-1 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span>{props.label}</span>
      <span aria-hidden>·</span>
      <span className="tabular-nums">{props.count}</span>
      {props.expanded ? (
        <ChevronDownIcon aria-hidden className="size-3.5" />
      ) : (
        <ChevronRightIcon aria-hidden className="size-3.5" />
      )}
    </button>
  );
}

const AssistantTodosSection = memo(function AssistantTodosSection(props: {
  readonly tasks: ReadonlyArray<AssistantTask>;
  readonly reminders: AssistantRemindersSyncState | null;
  readonly syncingReminders: boolean;
  readonly busyId: string | null;
  readonly onSyncReminders: () => void;
  readonly onOpen: (task: AssistantTask) => void;
  readonly onStart: (task: AssistantTask) => void;
  readonly onSetDone: (task: AssistantTask, done: boolean) => void;
  readonly onDelete: (task: AssistantTask) => void;
}) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState<AssistantTasksFilterMode>("all");
  const [importantExpanded, setImportantExpanded] = useState(true);
  const [suggestedExpanded, setSuggestedExpanded] = useState(true);
  const [showAllSuggested, setShowAllSuggested] = useState(false);
  const [showDone, setShowDone] = useState(false);

  const grouped = groupAssistantTasksForDuetView({
    tasks: props.tasks,
    query,
    filter,
    nowMs,
  });
  const visibleSuggested =
    showAllSuggested || query.trim().length > 0
      ? grouped.suggested
      : grouped.suggested.slice(0, SUGGESTED_PREVIEW_COUNT);
  const hiddenSuggestedCount = grouped.suggested.length - visibleSuggested.length;
  const notice = assistantRemindersNotice(props.reminders);
  const canRetrySync = props.reminders?.status === "pending" || props.reminders?.status === "error";
  const hasAnyVisible =
    grouped.important.length > 0 || grouped.suggested.length > 0 || grouped.done.length > 0;

  const renderRow = (task: AssistantTask) => (
    <AssistantDuetTaskRow
      key={task.id}
      variant="list"
      task={task}
      busy={props.busyId === task.id}
      onOpen={props.onOpen}
      onStart={props.onStart}
      onSetDone={props.onSetDone}
      onDelete={props.onDelete}
    />
  );

  const filterOptions: ReadonlyArray<{
    readonly id: AssistantTasksFilterMode;
    readonly label: string;
  }> = [
    { id: "all", label: gt("All") },
    { id: "important", label: gt("Important") },
    { id: "suggested", label: gt("Suggested") },
    { id: "done", label: gt("Done") },
  ];

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xl leading-tight font-semibold tracking-tight text-foreground">
          {gt("All tasks")}
        </h2>
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant={searchOpen || query ? "secondary" : "ghost"}
            aria-label={gt("Search tasks")}
            aria-pressed={searchOpen}
            onClick={() => {
              setSearchOpen((open) => {
                if (open) setQuery("");
                return !open;
              });
            }}
          >
            <SearchIcon className="size-4.5" />
          </Button>
          <Button
            size="icon-sm"
            variant={filterOpen || filter !== "all" ? "secondary" : "ghost"}
            aria-label={gt("Filter tasks")}
            aria-pressed={filterOpen}
            onClick={() => setFilterOpen((open) => !open)}
          >
            <ListFilterIcon className="size-4.5" />
          </Button>
        </div>
      </div>

      {searchOpen ? (
        <div className="flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-1.5">
          <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={gt("Search tasks…")}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          {query ? (
            <button
              type="button"
              aria-label={gt("Clear search")}
              onClick={() => setQuery("")}
              className="cursor-pointer rounded-full p-0.5 text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          ) : null}
        </div>
      ) : null}

      {filterOpen ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {filterOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={filter === opt.id}
              onClick={() => {
                setFilter(opt.id);
                if (opt.id === "done") setShowDone(true);
              }}
              className={cn(
                "cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                filter === opt.id
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      ) : null}

      {notice ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{notice}</span>
          {canRetrySync ? (
            <Button
              size="xs"
              variant="outline"
              disabled={props.syncingReminders}
              onClick={props.onSyncReminders}
            >
              <RefreshCwIcon className={cn("size-3", props.syncingReminders && "animate-spin")} />
              <T>Sync now</T>
            </Button>
          ) : null}
        </div>
      ) : null}

      {grouped.important.length > 0 ? (
        <div className="space-y-1">
          <DuetTaskGroupHeader
            label={gt("Important")}
            count={grouped.important.length}
            expanded={importantExpanded}
            onToggle={() => setImportantExpanded((current) => !current)}
          />
          {importantExpanded ? (
            <ul className="space-y-0.5">{grouped.important.map(renderRow)}</ul>
          ) : null}
        </div>
      ) : null}

      {grouped.suggested.length > 0 ? (
        <div className="space-y-1">
          <DuetTaskGroupHeader
            label={gt("Suggested")}
            count={grouped.suggested.length}
            expanded={suggestedExpanded}
            onToggle={() => setSuggestedExpanded((current) => !current)}
          />
          {suggestedExpanded ? (
            <>
              <ul className="space-y-0.5">{visibleSuggested.map(renderRow)}</ul>
              {hiddenSuggestedCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowAllSuggested(true)}
                  className="mt-1 cursor-pointer ps-10 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  {gt("Show {count} more", { count: hiddenSuggestedCount })}
                </button>
              ) : showAllSuggested && grouped.suggested.length > SUGGESTED_PREVIEW_COUNT ? (
                <button
                  type="button"
                  onClick={() => setShowAllSuggested(false)}
                  className="mt-1 cursor-pointer ps-10 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  {gt("Show less")}
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {!hasAnyVisible ? (
        <p className="py-2 text-sm text-muted-foreground">
          {query.trim()
            ? gt("No tasks match your search.")
            : gt("No tasks right now. Add one below, or start one from a briefing.")}
        </p>
      ) : null}

      {grouped.done.length > 0 ? (
        <div className="space-y-1">
          <DuetTaskGroupHeader
            label={gt("Done")}
            count={grouped.done.length}
            expanded={showDone}
            onToggle={() => setShowDone((current) => !current)}
          />
          {showDone ? <ul className="space-y-0.5">{grouped.done.map(renderRow)}</ul> : null}
        </div>
      ) : null}
    </section>
  );
});

/** Confirms deleting a saved task; the mirrored reminder goes only when the user ticks it. */
export function AssistantTaskDeleteDialog(props: {
  readonly task: AssistantTask | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (task: AssistantTask, deleteReminder: boolean) => void;
}) {
  return (
    <AlertDialog
      open={props.task !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      {props.task ? (
        <AssistantTaskDeleteDialogPopup
          key={props.task.id}
          task={props.task}
          busy={props.busy}
          onConfirm={props.onConfirm}
        />
      ) : null}
    </AlertDialog>
  );
}

function AssistantTaskDeleteDialogPopup(props: {
  readonly task: AssistantTask;
  readonly busy: boolean;
  readonly onConfirm: (task: AssistantTask, deleteReminder: boolean) => void;
}) {
  const gt = useGT();
  const [deleteReminder, setDeleteReminder] = useState(false);
  return (
    <AlertDialogPopup>
      <AlertDialogHeader>
        <AlertDialogTitle>{gt('Delete "{title}"?', { title: props.task.title })}</AlertDialogTitle>
        <AlertDialogDescription>
          {gt("The Assistant forgets this task, its steps and its history.")}
        </AlertDialogDescription>
        {props.task.reminder ? (
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox
              checked={deleteReminder}
              onCheckedChange={(checked) => setDeleteReminder(checked)}
            />
            {gt("Also delete the reminder")}
          </label>
        ) : null}
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogClose render={<Button variant="outline" size="sm" />}>
          <T>Cancel</T>
        </AlertDialogClose>
        <Button
          variant="destructive"
          size="sm"
          disabled={props.busy}
          onClick={() => props.onConfirm(props.task, deleteReminder)}
        >
          {gt("Delete")}
        </Button>
      </AlertDialogFooter>
    </AlertDialogPopup>
  );
}

export function TasksAndRoutinesView(props: {
  /** Null when the host has no Assistant tasks; the To-dos section is left out. */
  readonly todos: ReadonlyArray<AssistantTask> | null;
  readonly reminders: AssistantRemindersSyncState | null;
  readonly syncingReminders: boolean;
  readonly todoBusyId: string | null;
  readonly onSyncReminders: () => void;
  readonly onOpenTodo: (task: AssistantTask) => void;
  readonly onStartTodo: (task: AssistantTask) => void;
  readonly onSetTodoDone: (task: AssistantTask, done: boolean) => void;
  readonly onDeleteTodo: (task: AssistantTask) => void;
  readonly pendingApprovals: ReadonlyArray<PendingThreadRequests["approvals"][number]>;
  readonly tasks: ReadonlyArray<WebAssistantTaskEntry>;
  readonly routines: ReadonlyArray<ScheduledTask>;
  readonly routineBusyId: string | null;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly canManageRoutines: boolean;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onStopTask: (ref: ScopedThreadRef) => void;
  readonly onRespondAssistantApproval: WebAssistantApprovalRespond;
  readonly onRespondApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    targetRef: ScopedThreadRef,
  ) => Promise<unknown>;
  readonly onTogglePreset: (
    presetId: "morning_brief" | "periodic_checkin",
    enabled: boolean,
    existing: ScheduledTask | null,
  ) => Promise<unknown>;
  readonly onToggleRoutine: (task: ScheduledTask, enabled: boolean) => Promise<unknown>;
  readonly onRunRoutineNow: (task: ScheduledTask) => Promise<unknown>;
  readonly onDeleteRoutine: (task: ScheduledTask) => Promise<unknown>;
}) {
  const gt = useGT();
  const attention = props.tasks.filter((t) => t.needsAttention);
  const active = props.tasks.filter((t) => t.isActive && !t.needsAttention);
  const completed = props.tasks.filter((t) => !t.isActive && !t.needsAttention);

  const presetMatches = new Map<string, ScheduledTask>();
  for (const task of props.routines) {
    const preset = matchAssistantRoutinePreset(task);
    if (preset && !presetMatches.has(preset.id)) {
      presetMatches.set(preset.id, task);
    }
  }

  const presetIds = new Set([...presetMatches.values()].map((t) => t.id));
  const customRoutines = props.routines.filter((task) => !presetIds.has(task.id));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 scrollbar-gutter-both sm:px-6">
      <AssistantHeaderSpacer />
      <div className="mx-auto flex w-full max-w-[45rem] flex-col gap-7 pt-4 pb-10">
        {props.todos ? (
          <AssistantTodosSection
            tasks={props.todos}
            reminders={props.reminders}
            syncingReminders={props.syncingReminders}
            busyId={props.todoBusyId}
            onSyncReminders={props.onSyncReminders}
            onOpen={props.onOpenTodo}
            onStart={props.onStartTodo}
            onSetDone={props.onSetTodoDone}
            onDelete={props.onDeleteTodo}
          />
        ) : null}
        {props.pendingApprovals.length > 0 || attention.length > 0 ? (
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold tracking-wide text-warning uppercase">
              <T>Needs your attention</T>
            </h2>
            <div className="space-y-2.5">
              {props.pendingApprovals.map((approval) => (
                <WebAssistantApprovalCard
                  key={approval.requestId}
                  approval={approval}
                  respondingApprovalId={props.respondingApprovalId}
                  onRespond={props.onRespondAssistantApproval}
                />
              ))}
              {attention.map((entry) => (
                <TaskCard
                  key={entry.subagent.id}
                  entry={entry}
                  respondingApprovalId={props.respondingApprovalId}
                  onOpenThread={props.onOpenThread}
                  onStopTask={props.onStopTask}
                  onRespondApproval={props.onRespondApproval}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <T>Active tasks</T>
            </h2>
            {active.length > 0 ? (
              <Badge variant="secondary" size="sm">
                {active.length}
              </Badge>
            ) : null}
          </div>
          {active.length > 0 ? (
            <div className="space-y-2.5">
              {active.map((entry) => (
                <TaskCard
                  key={entry.subagent.id}
                  entry={entry}
                  respondingApprovalId={props.respondingApprovalId}
                  onOpenThread={props.onOpenThread}
                  onStopTask={props.onStopTask}
                  onRespondApproval={props.onRespondApproval}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border/80 px-4 py-6 text-center text-sm text-muted-foreground">
              <T>
                No background tasks running right now. Ask Assistant to build, fix, or investigate
                something and it will spin up a task here.
              </T>
            </div>
          )}
        </section>

        {completed.length > 0 ? (
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <T>Completed</T>
            </h2>
            <div className="space-y-2">
              {completed.slice(0, 12).map((entry) => (
                <TaskCard
                  key={entry.subagent.id}
                  entry={entry}
                  respondingApprovalId={props.respondingApprovalId}
                  onOpenThread={props.onOpenThread}
                  onRespondApproval={props.onRespondApproval}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section className="space-y-2.5">
          <div>
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <T>Proactive routines</T>
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <T>
                Turn on recurring check-ins, or ask Assistant in chat to schedule any custom
                routine.
              </T>
            </p>
          </div>

          <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card/80">
            {ASSISTANT_ROUTINE_PRESETS.map((preset) => {
              const existing = presetMatches.get(preset.id) ?? null;
              const enabled = existing?.enabled ?? false;
              const busy =
                props.routineBusyId === preset.id ||
                (existing !== null && props.routineBusyId === existing.id);
              const Icon = preset.id === "morning_brief" ? SunIcon : BellIcon;
              const title =
                preset.id === "morning_brief" ? gt("Morning briefing") : gt("Periodic check-in");
              const subtitle =
                preset.id === "morning_brief"
                  ? gt("Daily at 8:00 AM · Mail, calendar & active work")
                  : gt("Every 4 hours · Checks finished tasks & blockers");

              return (
                <div key={preset.id} className="flex items-center gap-3 px-4 py-3.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground/80">
                    <Icon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-foreground">{title}</div>
                    <div className="text-xs text-muted-foreground">{subtitle}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {existing && enabled ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy || !props.canManageRoutines}
                        onClick={() => void props.onRunRoutineNow(existing)}
                      >
                        <PlayIcon className="size-3" />
                        <T>Run now</T>
                      </Button>
                    ) : null}
                    <Switch
                      checked={enabled}
                      disabled={busy || !props.canManageRoutines}
                      aria-label={title}
                      onCheckedChange={(checked) =>
                        void props.onTogglePreset(preset.id, checked, existing)
                      }
                    />
                  </div>
                </div>
              );
            })}

            {customRoutines.map((task) => {
              const busy = props.routineBusyId === task.id;
              return (
                <div key={task.id} className="flex items-center gap-3 px-4 py-3.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground/80">
                    <CalendarClockIcon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-foreground">{task.title}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {formatRoutineScheduleSummary(task.schedule)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={busy || !props.canManageRoutines}
                      aria-label={gt("Run now")}
                      onClick={() => void props.onRunRoutineNow(task)}
                    >
                      <PlayIcon className="size-3.5" />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={busy || !props.canManageRoutines}
                      aria-label={gt("Delete routine")}
                      onClick={() => void props.onDeleteRoutine(task)}
                    >
                      <Trash2Icon className="size-3.5 text-muted-foreground hover:text-destructive" />
                    </Button>
                    <Switch
                      checked={task.enabled}
                      disabled={busy || !props.canManageRoutines}
                      aria-label={task.title}
                      onCheckedChange={(checked) => void props.onToggleRoutine(task, checked)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
