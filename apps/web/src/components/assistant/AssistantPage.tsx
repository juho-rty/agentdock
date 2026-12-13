import * as DateTime from "effect/DateTime";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  ProjectId,
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
  RuntimeRequestId,
  ScheduledTask,
  ScopedThreadRef,
} from "@t3tools/contracts";

type PendingApproval = PendingThreadRequests["approvals"][number];
type PendingUserInput = PendingThreadRequests["userInputs"][number];
import { splitAssistantBriefing, type AssistantBriefing } from "@t3tools/shared/assistantBriefing";
import {
  ASSISTANT_ROUTINE_PRESETS,
  formatRoutineScheduleSummary,
  matchAssistantRoutinePreset,
  parseAssistantEmailApproval,
  routinePresetFromPrompt,
} from "@t3tools/shared/assistantRoutines";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { htmlRenderFromToolItem, sentMessageFromToolItem } from "@t3tools/shared/toolOutput";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpIcon,
  BellIcon,
  CalendarClockIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  LaptopIcon,
  MailIcon,
  MenuIcon,
  PlayIcon,
  PlusIcon,
  SendIcon,
  SquareIcon,
  SunIcon,
  Trash2Icon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { TextFieldSpeechControls, useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { isElectron } from "../../env";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useNowSecond } from "../../hooks/useNowSecond";
import { cn } from "../../lib/utils";
import { formatRelativeTime } from "../../timestampFormat";
import { AgentDockMark } from "../AgentDockMark";
import ChatMarkdown from "../ChatMarkdown";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import { HtmlRenderFrame } from "../chat/HtmlRenderFrame";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  AssistantBottomBar,
  AssistantBriefingCard,
  AssistantDisclaimer,
  AssistantRoundButton,
  AssistantTopBar,
  useAssistantGreeting,
} from "./AssistantChrome";
import {
  useWebPersistentAssistant,
  type AssistantSubagentSummary,
  type WebAssistantTaskEntry,
} from "./useWebPersistentAssistant";
import { useStickToBottom } from "./useStickToBottom";

type FeedRow =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly text: string;
      readonly routineKind: "morning_brief" | "periodic_checkin" | "scheduled" | null;
      readonly routineLabel: string | null;
    }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly text: string;
      readonly briefing: AssistantBriefing | null;
      readonly streaming: boolean;
      /** Directly after another assistant message, which would otherwise read as one block. */
      readonly followsAssistant: boolean;
    }
  | {
      readonly kind: "task";
      readonly id: string;
      readonly entry: WebAssistantTaskEntry;
    }
  | {
      readonly kind: "html";
      readonly id: string;
      readonly render: HtmlRenderReference;
    };

function friendlyToolActivityLabel(toolName: string, gt: ReturnType<typeof useGT>): string {
  const lower = toolName.toLowerCase();
  if (lower.includes("gmail") || lower.includes("mail")) return gt("Checking your mail…");
  if (lower.includes("calendar")) return gt("Checking your calendar…");
  if (lower.includes("slack")) return gt("Checking Slack…");
  if (lower.includes("notion") || lower.includes("drive")) return gt("Checking your docs…");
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

function TaskCard(props: {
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

function WebAssistantApprovalCard(props: {
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}) {
  const gt = useGT();
  const email = parseAssistantEmailApproval({
    appName: props.approval.appName,
    detail: props.approval.detail,
  });
  const isResponding = props.respondingApprovalId === props.approval.requestId;
  const canRespond = props.approval.responseCapability === "live";

  if (email) {
    const heading =
      email.kind === "reply"
        ? gt("Send this reply?")
        : email.kind === "forward"
          ? gt("Forward this email?")
          : gt("Send this email?");
    return (
      <section className="rounded-xl border border-warning/40 bg-card p-4 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <MailIcon className="size-4 text-primary" />
          <span>{heading}</span>
        </div>

        <div className="mt-3 space-y-1.5 rounded-lg border border-border/70 bg-muted/30 px-3.5 py-3 text-xs">
          {email.to ? (
            <div className="flex gap-2">
              <span className="w-14 shrink-0 font-medium text-muted-foreground">
                <T context="email recipients">To</T>
              </span>
              <span className="min-w-0 flex-1 break-words text-foreground">{email.to}</span>
            </div>
          ) : null}
          {email.cc ? (
            <div className="flex gap-2">
              <span className="w-14 shrink-0 font-medium text-muted-foreground">
                <T context="email copy recipients">Cc</T>
              </span>
              <span className="min-w-0 flex-1 break-words text-foreground">{email.cc}</span>
            </div>
          ) : null}
          {email.subject ? (
            <div className="flex gap-2">
              <span className="w-14 shrink-0 font-medium text-muted-foreground">
                <T context="email subject">Subject</T>
              </span>
              <span className="min-w-0 flex-1 break-words font-medium text-foreground">
                {email.subject}
              </span>
            </div>
          ) : null}
          {email.body ? (
            <div className="mt-2 border-t border-border/60 pt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
              {email.body}
            </div>
          ) : null}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            <T>Reply in chat below if you want to revise this draft first.</T>
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!canRespond || isResponding}
              onClick={() => void props.onRespond(props.approval.requestId, "decline")}
            >
              <T>Don't send</T>
            </Button>
            <Button
              size="sm"
              variant="default"
              disabled={!canRespond || isResponding}
              onClick={() => void props.onRespond(props.approval.requestId, "accept")}
            >
              <SendIcon className="size-3.5" />
              <T>Send</T>
            </Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-warning/40 bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">
          {props.approval.appName ? (
            <T>
              Approve action in <Var>{props.approval.appName}</Var>?
            </T>
          ) : (
            <T>Approve this action?</T>
          )}
        </span>
      </div>
      <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-border/70 bg-muted/30 p-3 font-mono text-xs whitespace-pre-wrap break-words text-foreground">
        {props.approval.detail || props.approval.requestKind}
      </pre>
      {props.approval.reason ? (
        <p className="mt-2 text-xs text-muted-foreground">{props.approval.reason}</p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          <T>Or type below to adjust before approving.</T>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <ComposerPendingApprovalActions
            presentation="composer"
            requestId={props.approval.requestId}
            isResponding={isResponding}
            canRespond={canRespond}
            options={props.approval.options}
            onRespondToApproval={props.onRespond}
          />
        </div>
      </div>
    </section>
  );
}

function WebAssistantQuestionCard(props: {
  readonly pendingUserInput: PendingUserInput;
  readonly submitting: boolean;
  readonly onSubmit: (
    requestId: RuntimeRequestId,
    answers: ProviderUserInputAnswers,
  ) => Promise<unknown>;
  readonly onDismiss: (requestId: RuntimeRequestId) => Promise<unknown>;
}) {
  const [selected, setSelected] = useState<Record<string, string>>({});
  const questions = props.pendingUserInput.questions;
  const canRespond = props.pendingUserInput.responseCapability === "live";
  const allAnswered =
    questions.length > 0 && questions.every((q) => Boolean(selected[q.id]?.trim()));

  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">
          <T>Quick decision</T>
        </span>
        {props.pendingUserInput.dismissible ? (
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!canRespond || props.submitting}
            onClick={() => void props.onDismiss(props.pendingUserInput.requestId)}
          >
            <XIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>

      <div className="mt-3 space-y-3">
        {questions.map((question) => (
          <div key={question.id} className="space-y-2">
            <p className="text-sm font-medium text-foreground">{question.question}</p>
            <div className="grid gap-1.5">
              {question.options.map((option) => {
                const isSelected = selected[question.id] === option.label;
                return (
                  <button
                    key={option.label}
                    type="button"
                    disabled={!canRespond || props.submitting}
                    onClick={() => {
                      const next = { ...selected, [question.id]: option.label };
                      setSelected(next);
                      if (questions.length === 1 && canRespond && !props.submitting) {
                        void props.onSubmit(props.pendingUserInput.requestId, {
                          [question.id]: option.label,
                        });
                      }
                    }}
                    className={cn(
                      "flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      isSelected
                        ? "border-primary bg-primary/10"
                        : "border-border/80 bg-background hover:bg-accent/50",
                    )}
                  >
                    <span className="text-sm font-medium text-foreground">{option.label}</span>
                    {option.description ? (
                      <span className="mt-0.5 text-xs text-muted-foreground">
                        {option.description}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {questions.length > 1 ? (
        <div className="mt-3 flex justify-end">
          <Button
            size="sm"
            disabled={!allAnswered || !canRespond || props.submitting}
            onClick={() => {
              const answers: Record<string, string> = {};
              for (const q of questions) {
                const value = selected[q.id];
                if (value) answers[q.id] = value;
              }
              void props.onSubmit(props.pendingUserInput.requestId, answers);
            }}
          >
            <T>Continue</T>
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function TasksAndRoutinesView(props: {
  readonly tasks: ReadonlyArray<WebAssistantTaskEntry>;
  readonly routines: ReadonlyArray<ScheduledTask>;
  readonly routineBusyId: string | null;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly canManageRoutines: boolean;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onStopTask: (ref: ScopedThreadRef) => void;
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
    <div className="flex-1 overflow-y-auto px-6 py-6 scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-7 pb-10">
        {attention.length > 0 ? (
          <section className="space-y-2.5">
            <h2 className="text-xs font-semibold tracking-wide text-warning uppercase">
              <T>Needs your attention</T>
            </h2>
            <div className="space-y-2.5">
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

type AssistantModel = ReturnType<typeof useWebPersistentAssistant>;

function AssistantConversationMenu(props: {
  readonly assistant: AssistantModel;
  readonly ready: boolean;
  readonly nowMinuteMs: number;
  readonly onOpenComputers: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { assistant } = props;
  const hostLabel = assistant.selectedHost?.label ?? assistant.unreachableHost?.label ?? null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <AssistantRoundButton aria-label={gt("Assistant conversations")}>
            <MenuIcon />
          </AssistantRoundButton>
        }
      />
      <MenuPopup align="start" className="w-72">
        {assistant.assistantThreads.slice(0, 15).map((thread, index) => {
          const isSelected = thread.id === assistant.activeThreadId;
          const rel = formatRelativeTime(thread.updatedAt, props.nowMinuteMs, messages);
          return (
            <div
              key={thread.id}
              className={cn(
                "group flex items-center gap-1 rounded-md pr-1",
                isSelected && "bg-accent/70",
              )}
            >
              <MenuItem
                className="min-w-0 flex-1"
                onClick={() => assistant.selectConversation(thread.id)}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-foreground">
                    {index === 0 ? gt("Main thread") : thread.title}
                  </div>
                  {index === 0 && thread.title ? (
                    <div className="truncate text-2xs text-muted-foreground">{thread.title}</div>
                  ) : null}
                </div>
                {rel ? (
                  <span className="shrink-0 text-2xs text-muted-foreground">{rel.value}</span>
                ) : null}
              </MenuItem>
              {/* Out of the tab order so opening the menu never focuses a destructive action. */}
              <button
                type="button"
                tabIndex={-1}
                aria-label={gt("Delete conversation")}
                onClick={(event) => {
                  event.stopPropagation();
                  void assistant.deleteConversation(thread.id);
                }}
                className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
              >
                <Trash2Icon className="size-3.5" />
              </button>
            </div>
          );
        })}
        {assistant.assistantThreads.length > 0 ? <MenuSeparator /> : null}
        <MenuItem disabled={!props.ready} onClick={() => assistant.selectConversation(null)}>
          <PlusIcon className="size-3.5" />
          <T>New side conversation</T>
        </MenuItem>
        <MenuSeparator />
        {assistant.hosts.length > 1 || assistant.unreachableHost ? (
          <MenuGroup>
            <MenuGroupLabel>
              <T>Assistant computer</T>
            </MenuGroupLabel>
            <MenuRadioGroup
              value={
                assistant.selectedHost?.environmentId ?? assistant.unreachableHost?.environmentId
              }
              onValueChange={(value) => assistant.selectHost(value as EnvironmentId)}
            >
              {assistant.hosts.map((host) => (
                <MenuRadioItem key={host.environmentId} value={host.environmentId} closeOnClick>
                  {host.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            {assistant.unreachableHost && assistant.canUseThisComputer ? (
              <MenuItem onClick={assistant.switchToThisComputer}>
                <T>Use this computer's Assistant</T>
              </MenuItem>
            ) : null}
          </MenuGroup>
        ) : hostLabel ? (
          <MenuGroup>
            <MenuGroupLabel>
              <T>Assistant computer</T>
            </MenuGroupLabel>
            <div className="flex items-center gap-2 px-2 py-1 text-xs text-foreground">
              <LaptopIcon className="size-3.5 text-muted-foreground" />
              <span className="truncate">{hostLabel}</span>
            </div>
          </MenuGroup>
        ) : null}
        <MenuItem onClick={props.onOpenComputers}>
          <LaptopIcon className="size-3.5" />
          <T>Manage computers</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function AssistantComposer(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly preserveScrollDuring: (resize: () => void) => void;
  readonly draftText: string;
  readonly placeholder: string;
  readonly busy: boolean;
  readonly onDraftChange: (text: string) => void;
  readonly onSend: (text: string) => Promise<unknown>;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { draftText, preserveScrollDuring } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sizes the textarea to its value, including when a send clears it
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || textarea.value !== draftText) return;
    preserveScrollDuring(() => {
      textarea.style.height = "auto";
      textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
    });
  }, [draftText, preserveScrollDuring]);
  const speech = useTextFieldSpeech({
    environmentId: props.environmentId,
    projectId: props.projectId,
    ownerKey: JSON.stringify(["assistant-composer", props.environmentId]),
    text: props.draftText,
    textareaRef,
    onTextChange: props.onDraftChange,
    offerSetup: true,
  });
  const submit = () =>
    speech.submitAfterDictation((text) => {
      void props.onSend(text).then(() => textareaRef.current?.focus());
    });
  const sendDisabled =
    speech.preparing || (props.draftText.trim().length === 0 && !speech.blocksSubmission);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="flex flex-wrap items-end gap-2 rounded-4xl border border-border bg-card py-2 pr-2 pl-4 shadow-sm focus-within:border-ring"
    >
      <textarea
        ref={textareaRef}
        rows={1}
        value={props.draftText}
        aria-label={gt("Message Assistant")}
        readOnly={speech.freezesEditor}
        onChange={(event) => props.onDraftChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (!event.repeat) submit();
          }
        }}
        placeholder={props.placeholder}
        className="max-h-40 min-h-[24px] flex-1 resize-none self-center bg-transparent py-1 text-sm leading-6 text-foreground placeholder:text-muted-foreground outline-none"
      />
      <div className="flex shrink-0 items-center gap-1.5">
        <TextFieldSpeechControls speech={speech} />
        {props.busy ? (
          <Button
            type="button"
            size="icon-sm-pill"
            variant="outline"
            aria-label={gt("Stop response")}
            onClick={props.onStop}
          >
            <SquareIcon className="size-3.5 fill-current" />
          </Button>
        ) : null}
        <Button
          type="submit"
          size="icon-sm-pill"
          variant="default"
          disabled={sendDisabled}
          aria-label={gt("Send message")}
        >
          <ArrowUpIcon className="size-4" />
        </Button>
      </div>
    </form>
  );
}

export function AssistantPage() {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const nowMinuteMs = Date.parse(`${nowMinute}:00.000Z`);
  const navigate = useNavigate();
  const assistant = useWebPersistentAssistant();
  const { attachScroll, attachContent, stickToBottom, preserveScrollDuring } = useStickToBottom();

  const openThread = (ref: ScopedThreadRef) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  };
  const openComputers = () => void navigate({ to: "/settings/connections" });
  const openGeneralSettings = () => void navigate({ to: "/settings/general" });

  // Build Duet-style message stream from the persistent OrchestrationV2 thread projection.
  const rows: ReadonlyArray<FeedRow> = (() => {
    const out: FeedRow[] = [];
    const seenSubagentIds = new Set<string>();

    for (const projected of assistant.visibleTurnItems) {
      if (projected.visibility === "synthetic") continue;
      const item = projected.item;

      if (item.type === "user_message") {
        if (
          item.senderThreadId ||
          item.linkedSender ||
          item.idleCompaction ||
          item.workflowScript
        ) {
          continue;
        }
        const text = item.text.trim();
        const preset = routinePresetFromPrompt(text);
        if (preset) {
          out.push({
            kind: "user",
            id: item.id,
            text: "",
            routineKind: preset.id,
            routineLabel:
              preset.id === "morning_brief" ? gt("Morning briefing") : gt("Periodic check-in"),
          });
        } else if (item.scheduledTaskId) {
          out.push({
            kind: "user",
            id: item.id,
            text: "",
            routineKind: "scheduled",
            routineLabel: gt("Scheduled check-in"),
          });
        } else if (text.length > 0 || item.attachments.length > 0) {
          const fallback = item.attachments.map((file) => file.name).join("\n");
          out.push({
            kind: "user",
            id: item.id,
            text: text || fallback,
            routineKind: null,
            routineLabel: null,
          });
        }
        continue;
      }

      if (item.type === "assistant_message") {
        if (item.phase === "commentary") continue;
        const { text, briefing } = splitAssistantBriefing(item.text.trim());
        if (!text && !briefing) continue;
        out.push({
          kind: "assistant",
          id: item.id,
          text,
          briefing,
          streaming: item.streaming === true,
          followsAssistant: out.at(-1)?.kind === "assistant",
        });
        continue;
      }

      if (item.type === "subagent") {
        seenSubagentIds.add(item.subagentId);
        const childKey = item.remoteChild
          ? scopedThreadKey(
              scopeThreadRef(item.remoteChild.environmentId, item.remoteChild.threadId),
            )
          : item.childThreadId && assistant.environmentId
            ? scopedThreadKey(scopeThreadRef(assistant.environmentId, item.childThreadId))
            : null;
        const existing =
          (childKey ? assistant.taskByChildKey.get(childKey) : undefined) ??
          assistant.taskByChildKey.get(item.subagentId);

        if (existing) {
          out.push({ kind: "task", id: item.id, entry: existing });
        } else {
          const fallbackSubagent: AssistantSubagentSummary = {
            id: item.subagentId,
            threadId: item.threadId,
            childThreadId: item.childThreadId,
            model: null,
            driver: item.driver,
            providerInstanceId: item.providerInstanceId,
            title: item.title,
            prompt: item.prompt,
            status: item.status,
            progress: item.progress,
            result: item.result,
            startedAt: item.startedAt,
            completedAt: item.completedAt,
            remoteChild: item.remoteChild,
          };
          const targetThreadRef: ScopedThreadRef | null = item.remoteChild
            ? scopeThreadRef(item.remoteChild.environmentId, item.remoteChild.threadId)
            : item.childThreadId && assistant.environmentId
              ? scopeThreadRef(assistant.environmentId, item.childThreadId)
              : null;
          out.push({
            kind: "task",
            id: item.id,
            entry: {
              subagent: fallbackSubagent,
              childApproval: null,
              isActive: isActiveSubagentStatus(item.status),
              needsAttention: false,
              targetProjectName: null,
              targetEnvironmentLabel: item.remoteChild?.label ?? null,
              targetThreadRef,
            },
          });
        }
        continue;
      }

      if (item.type === "dynamic_tool") {
        const sent = sentMessageFromToolItem(item);
        if (sent && sent.trim().length > 0) {
          out.push({
            kind: "assistant",
            id: `${item.id}:sent`,
            text: sent.trim(),
            briefing: null,
            streaming: false,
            followsAssistant: out.at(-1)?.kind === "assistant",
          });
        }
        const htmlRender = htmlRenderFromToolItem(item);
        if (htmlRender) {
          out.push({
            kind: "html",
            id: `${item.id}:html`,
            render: htmlRender,
          });
        }
      }
    }

    return out;
  })();

  const lastRow = rows.at(-1);
  // Shown in a fixed-height slot after the rows, so it coming and going between streamed
  // messages and tool calls never changes the list height.
  const liveStatusLabel =
    assistant.activeThreadBusy && !(lastRow?.kind === "assistant" && lastRow.streaming)
      ? liveActivityLabel(assistant.visibleTurnItems, gt)
      : null;
  const showFeed = rows.length > 0 || liveStatusLabel !== null;

  const activeThreadKey = assistant.activeThreadRef
    ? scopedThreadKey(assistant.activeThreadRef)
    : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a newly opened conversation starts at its latest message
  useLayoutEffect(() => {
    if (activeThreadKey !== null) stickToBottom();
  }, [activeThreadKey, stickToBottom]);

  const handleSend = async (text: string, fromDraft: boolean) => {
    if (!text.trim()) return;
    stickToBottom();
    await assistant.sendText(text, fromDraft);
  };

  const now = new Date(nowMinuteMs);
  const greeting = useAssistantGreeting(assistant.briefing?.name ?? null, now);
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
      },
      {
        kind: "code",
        title: gt("Delegate a coding task"),
        detail: gt(
          "I'll list your active projects so you can pick one, then start the work in the background.",
        ),
        prompt: gt("List my active projects so I can pick one for a background task."),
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
      },
    ],
  };

  const tasksBadgeCount = assistant.attentionCount + assistant.activeTaskCount;
  const composerPlaceholder =
    assistant.pendingApprovals.length > 0
      ? gt("Tell Assistant what to change, or approve above…")
      : assistant.activeThreadBusy
        ? gt("Add a follow-up while Assistant works…")
        : gt("Ask Assistant anything…");

  const ready = Boolean(assistant.environmentId && assistant.assistantModel);

  return (
    <SidebarInset className="flex min-h-0 flex-1 flex-col">
      <WorkspacePageHeader electron={isElectron}>
        <AssistantTopBar
          menu={
            <AssistantConversationMenu
              assistant={assistant}
              ready={ready}
              nowMinuteMs={nowMinuteMs}
              onOpenComputers={openComputers}
            />
          }
          working={assistant.activeThreadBusy}
          attention={assistant.attentionCount > 0}
          tasksActive={assistant.view === "tasks"}
          tasksBadge={tasksBadgeCount}
          ready={ready}
          onAvatarPress={() => assistant.setView("chat")}
          onTasksPress={() => assistant.setView(assistant.view === "tasks" ? "chat" : "tasks")}
          onNewConversation={() => assistant.selectConversation(null)}
        />
      </WorkspacePageHeader>

      {assistant.unreachableHost ? (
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
              Turn on “Run the Assistant on this computer” in Settings on the computer that should
              run it.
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
              Assistant runs directly on your Mac with your connected tools and delegates coding
              work in the background.
            </T>
          </p>
        </div>
      ) : assistant.view === "tasks" ? (
        <TasksAndRoutinesView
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
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            ref={attachScroll}
            className="flex-1 overflow-y-auto px-4 pt-4 pb-2 scrollbar-gutter-both sm:px-6 sm:pt-6"
          >
            <div ref={attachContent} className="mx-auto flex w-full max-w-3xl flex-col gap-5">
              {!showFeed ? (
                <AssistantBriefingCard
                  briefing={startBriefing}
                  greeting={greeting}
                  now={now}
                  onStart={(suggestion) => void handleSend(suggestion.prompt, false)}
                />
              ) : (
                rows.map((row) => {
                  if (row.kind === "user") {
                    if (row.routineLabel) {
                      const RoutineIcon =
                        row.routineKind === "morning_brief"
                          ? SunIcon
                          : row.routineKind === "periodic_checkin"
                            ? BellIcon
                            : CalendarClockIcon;
                      return (
                        <div key={row.id} className="flex justify-center py-1">
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-muted/50 px-3 py-1 text-xs font-medium text-muted-foreground">
                            <RoutineIcon className="size-3.5" />
                            <span>{row.routineLabel}</span>
                          </span>
                        </div>
                      );
                    }
                    return (
                      <div key={row.id} className="flex justify-end">
                        <div className="max-w-[82%] rounded-2xl bg-primary px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words text-primary-foreground">
                          {row.text}
                        </div>
                      </div>
                    );
                  }

                  if (row.kind === "assistant") {
                    return (
                      <div
                        key={row.id}
                        className={cn(
                          "flex min-w-0 flex-col gap-4 text-sm leading-relaxed text-foreground",
                          row.followsAssistant && "border-t border-border/60 pt-5",
                        )}
                      >
                        {row.text ? (
                          <ChatMarkdown
                            text={row.text}
                            cwd={assistant.assistantProject?.workspaceRoot}
                            threadRef={assistant.activeThreadRef ?? undefined}
                            environmentId={assistant.environmentId ?? undefined}
                            isStreaming={row.streaming}
                          />
                        ) : null}
                        {row.briefing ? (
                          <AssistantBriefingCard
                            briefing={row.briefing}
                            now={now}
                            onStart={(suggestion) => void handleSend(suggestion.prompt, false)}
                          />
                        ) : null}
                      </div>
                    );
                  }

                  if (row.kind === "task") {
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
                  }

                  if (row.kind === "html" && assistant.environmentId) {
                    return (
                      <div
                        key={row.id}
                        className="overflow-hidden rounded-xl border border-border/80 bg-card"
                      >
                        <HtmlRenderFrame
                          environmentId={assistant.environmentId}
                          htmlRender={row.render}
                          threadRef={assistant.activeThreadRef ?? undefined}
                        />
                      </div>
                    );
                  }

                  return null;
                })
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
              <AssistantDisclaimer />
            </div>
          </div>

          {/* Inline approvals, questions, errors, and non-blocking composer */}
          <div className="shrink-0 bg-background px-4 pt-2 pb-3 sm:px-6 sm:pb-4">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
              {assistant.error ? (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                >
                  <span>{assistant.error}</span>
                  <button
                    type="button"
                    aria-label={gt("Dismiss error")}
                    onClick={assistant.clearError}
                    className="rounded p-0.5 hover:bg-destructive/15"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              ) : null}

              {assistant.pendingApprovals.map((approval) => (
                <WebAssistantApprovalCard
                  key={approval.requestId}
                  approval={approval}
                  respondingApprovalId={assistant.respondingApprovalId}
                  onRespond={(requestId, decision) =>
                    assistant.respondToApproval(requestId, decision)
                  }
                />
              ))}

              {assistant.pendingUserInputs.map((userInput) => (
                <WebAssistantQuestionCard
                  key={userInput.requestId}
                  pendingUserInput={userInput}
                  submitting={assistant.respondingUserInputId === userInput.requestId}
                  onSubmit={assistant.respondToUserInput}
                  onDismiss={assistant.dismissUserInput}
                />
              ))}

              {assistant.environmentId ? (
                <AssistantComposer
                  environmentId={assistant.environmentId}
                  projectId={assistant.assistantProject?.id ?? null}
                  preserveScrollDuring={preserveScrollDuring}
                  draftText={assistant.draftText}
                  placeholder={composerPlaceholder}
                  busy={assistant.activeThreadBusy}
                  onDraftChange={assistant.setDraftText}
                  onSend={(text) => handleSend(text, true)}
                  onStop={() => void assistant.stopActiveTurn()}
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
      <div className="shrink-0 px-4 pb-3 md:hidden">
        <AssistantBottomBar
          view={assistant.view}
          ready={ready}
          onChat={() => assistant.setView("chat")}
          onTasks={() => assistant.setView("tasks")}
          onCompose={() => assistant.selectConversation(null)}
          onComputers={openComputers}
        />
      </div>
    </SidebarInset>
  );
}
