import type {
  AssistantBriefing,
  AssistantBriefingSuggestion,
} from "@t3tools/shared/assistantBriefing";
import { assistantDayPeriod } from "@t3tools/shared/assistantBriefing";
import { useGT } from "gt-react";
import {
  CircleCheckIcon,
  LayoutGridIcon,
  ListChecksIcon,
  MessageCircleIcon,
  PlusIcon,
} from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "../../lib/utils";
import { AgentDockMark } from "../AgentDockMark";
import { Button } from "../ui/button";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { AssistantBriefingIllustration } from "./AssistantIllustrations";

/**
 * The Assistant's top controls float over the content, which scrolls beneath them; a fade
 * from the page background keeps them legible. Content starts below an equal spacer.
 */
export function AssistantFloatingHeader(props: {
  readonly electron: boolean;
  readonly children: ReactNode;
}) {
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[calc(var(--workspace-topbar-height)+1.5rem)] bg-linear-to-b from-background from-45% to-transparent"
      />
      <WorkspacePageHeader electron={props.electron} className="absolute inset-x-0 top-0 z-20">
        <div className="mx-auto w-full max-w-[45rem]">{props.children}</div>
      </WorkspacePageHeader>
    </>
  );
}

/** Reserves the floating header's height at the top of a scrolling view. */
export function AssistantHeaderSpacer() {
  return <div aria-hidden className="h-[var(--workspace-topbar-height)] shrink-0" />;
}

/** The glassy pill the Assistant's floating controls sit in. */
export function AssistantGlassPill({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return (
    <div
      className={cn(
        "surface-glass flex items-center gap-0.5 rounded-full border border-border/60 p-0.5 shadow-sm",
        className,
      )}
      {...props}
    />
  );
}

function PillIconButton({
  active = false,
  className,
  ...props
}: ComponentPropsWithoutRef<"button"> & { readonly active?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "relative inline-flex size-10 cursor-pointer items-center justify-center rounded-full text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-60 sm:size-9 [&_svg]:size-4.5",
        active && "bg-accent",
        className,
      )}
      {...props}
    />
  );
}

/** Floats over the conversation: view toggle left, monochrome avatar centered, Tasks and Add task on the right. */
export function AssistantTopBar(props: {
  readonly working: boolean;
  readonly attention: boolean;
  readonly tasksActive: boolean;
  readonly tasksBadge: number;
  readonly ready: boolean;
  readonly onToggleView: () => void;
  readonly onAvatarPress: () => void;
  readonly onTasksPress: () => void;
  readonly onAddTask: () => void;
}) {
  const gt = useGT();
  return (
    <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3">
      <div className="flex justify-start">
        <Button
          variant="glass"
          size="icon-xl"
          aria-label={props.tasksActive ? gt("Show chat") : gt("Show tasks")}
          disabled={!props.ready}
          onClick={props.onToggleView}
        >
          {props.tasksActive ? <ListChecksIcon /> : <MessageCircleIcon />}
        </Button>
      </div>
      {props.tasksActive ? (
        <span className="text-base font-semibold tracking-tight text-foreground">
          {gt("Tasks")}
        </span>
      ) : (
        <Button
          variant="glass"
          size="icon-xl"
          aria-label={props.working ? gt("Assistant is working") : gt("Assistant")}
          onClick={props.onAvatarPress}
        >
          <AgentDockMark className="size-5 text-foreground" />
          {props.working || props.attention ? (
            <span
              aria-hidden
              className={cn(
                "absolute right-0.5 bottom-0.5 size-2.5 rounded-full ring-2 ring-background",
                props.attention ? "bg-warning" : "bg-foreground",
              )}
            />
          ) : null}
        </Button>
      )}
      <div className="flex justify-end">
        <AssistantGlassPill>
          <PillIconButton
            active={props.tasksActive}
            aria-pressed={props.tasksActive}
            aria-label={gt("Tasks and routines")}
            disabled={!props.ready}
            onClick={props.onTasksPress}
          >
            <LayoutGridIcon />
            {props.tasksBadge > 0 ? (
              <span
                className={cn(
                  "absolute top-0 right-0 inline-flex min-w-4 items-center justify-center rounded-full px-1 text-3xs font-semibold tabular-nums",
                  props.attention
                    ? "bg-warning text-warning-foreground"
                    : "bg-foreground text-background",
                )}
              >
                {props.tasksBadge}
              </span>
            ) : null}
          </PillIconButton>
          <PillIconButton
            aria-label={gt("Add task")}
            disabled={!props.ready}
            onClick={props.onAddTask}
          >
            <PlusIcon />
          </PillIconButton>
        </AssistantGlassPill>
      </div>
    </div>
  );
}

function useAssistantGreeting(name: string | null, at: Date) {
  const gt = useGT();
  const period = assistantDayPeriod(at.getHours());
  if (name) {
    if (period === "morning") return gt("Good morning, {name}!", { name });
    if (period === "afternoon") return gt("Good afternoon, {name}!", { name });
    return gt("Good evening, {name}!", { name });
  }
  if (period === "morning") return gt("Good morning!", { $context: "Assistant greeting" });
  if (period === "afternoon") return gt("Good afternoon!", { $context: "Assistant greeting" });
  return gt("Good evening!", { $context: "Assistant greeting" });
}

/** The Assistant's briefing: a greeting, the day in a line or two, then tasks to open. */
export function AssistantBriefingCard(props: {
  readonly briefing: AssistantBriefing;
  /** When the briefing was written, or now on the start screen; sets the greeting. */
  readonly at: Date;
  readonly doneTaskIds: ReadonlySet<string>;
  readonly onOpenSuggestion: (suggestion: AssistantBriefingSuggestion) => void;
}) {
  const greeting = useAssistantGreeting(props.briefing.name, props.at);
  const evening = assistantDayPeriod(props.at.getHours()) === "evening";
  return (
    <section className="rounded-3xl bg-message px-5 py-5 text-message-foreground sm:px-7 sm:py-6">
      <AssistantBriefingIllustration evening={evening} />
      <h2 className="mt-3 text-base leading-6 font-bold tracking-tight">{greeting}</h2>
      {props.briefing.summary ? (
        <p className="mt-1.5 text-base leading-relaxed">{props.briefing.summary}</p>
      ) : null}
      {props.briefing.suggestions.length > 0 ? (
        <ul className="mt-4 flex list-disc flex-col gap-4 ps-5">
          {props.briefing.suggestions.map((suggestion) => {
            const done = suggestion.taskId !== null && props.doneTaskIds.has(suggestion.taskId);
            const Icon = done ? CircleCheckIcon : MessageCircleIcon;
            return (
              <li key={suggestion.taskId ?? suggestion.title}>
                <button
                  type="button"
                  onClick={() => props.onOpenSuggestion(suggestion)}
                  className={cn(
                    "cursor-pointer text-left text-base leading-snug font-medium underline underline-offset-4 outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    done
                      ? "text-muted-foreground line-through decoration-muted-foreground/60"
                      : "text-primary decoration-primary/55 hover:decoration-primary",
                  )}
                >
                  <Icon aria-hidden className="-mt-0.5 me-1.5 inline-block size-4 align-middle" />
                  {suggestion.title}
                </button>
                {suggestion.detail ? (
                  <p className="mt-1 line-clamp-4 text-sm leading-relaxed text-message-foreground/90">
                    {suggestion.detail}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
