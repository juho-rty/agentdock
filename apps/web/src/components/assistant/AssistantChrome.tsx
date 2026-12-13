import type {
  AssistantBriefing,
  AssistantBriefingSuggestion,
  AssistantBriefingSuggestionKind,
} from "@t3tools/shared/assistantBriefing";
import { assistantDayPeriod } from "@t3tools/shared/assistantBriefing";
import { useGT } from "gt-react";
import {
  CalendarIcon,
  CodeIcon,
  LaptopIcon,
  LayoutGridIcon,
  ListChecksIcon,
  MailIcon,
  MessageCircleIcon,
  MessageSquareIcon,
  MoonIcon,
  SearchIcon,
  SquarePenIcon,
  SunIcon,
  SunriseIcon,
} from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "../../lib/utils";
import { AgentDockMark } from "../AgentDockMark";

/** The bordered round control the Assistant's bars are built from. */
export function AssistantRoundButton({ className, ...props }: ComponentPropsWithoutRef<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card text-foreground shadow-xs outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-60 [&_svg]:size-4.5",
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
        "relative inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-60 [&_svg]:size-4",
        active && "bg-accent",
        className,
      )}
      {...props}
    />
  );
}

export function AssistantTopBar(props: {
  /** The conversation menu; its trigger should be an `AssistantRoundButton`. */
  readonly menu: ReactNode;
  readonly working: boolean;
  readonly attention: boolean;
  readonly tasksActive: boolean;
  readonly tasksBadge: number;
  readonly ready: boolean;
  readonly onAvatarPress: () => void;
  readonly onTasksPress: () => void;
  readonly onNewConversation: () => void;
}) {
  const gt = useGT();
  return (
    <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3">
      <div className="flex min-w-0 items-center [-webkit-app-region:no-drag]">{props.menu}</div>
      <AssistantRoundButton
        className={cn(
          "size-10 [-webkit-app-region:no-drag]",
          props.working && "border-primary/70 ring-2 ring-primary/25",
        )}
        aria-label={props.working ? gt("Assistant is working") : gt("Assistant")}
        onClick={props.onAvatarPress}
      >
        <AgentDockMark className="size-5! text-foreground" />
        {props.working || props.attention ? (
          <span
            aria-hidden
            className={cn(
              "absolute right-0.5 bottom-0.5 size-2.5 rounded-full border-2 border-card",
              props.attention ? "bg-warning" : "bg-primary",
            )}
          />
        ) : null}
      </AssistantRoundButton>
      <div className="flex justify-end [-webkit-app-region:no-drag]">
        <div className="flex items-center gap-0.5 rounded-full border border-border/80 bg-card p-0.5 shadow-xs">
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
                  "absolute -top-0.5 -right-0.5 inline-flex min-w-4 items-center justify-center rounded-full px-1 text-3xs font-semibold tabular-nums",
                  props.attention
                    ? "bg-warning text-warning-foreground"
                    : "bg-primary text-primary-foreground",
                )}
              >
                {props.tasksBadge}
              </span>
            ) : null}
          </PillIconButton>
          <PillIconButton
            aria-label={gt("New conversation")}
            disabled={!props.ready}
            onClick={props.onNewConversation}
          >
            <SquarePenIcon />
          </PillIconButton>
        </div>
      </div>
    </div>
  );
}

const SUGGESTION_ICONS: Record<AssistantBriefingSuggestionKind, typeof MailIcon> = {
  mail: MailIcon,
  calendar: CalendarIcon,
  code: CodeIcon,
  research: SearchIcon,
  task: MessageCircleIcon,
};

export function useAssistantGreeting(name: string | null, now: Date) {
  const gt = useGT();
  const period = assistantDayPeriod(now.getHours());
  if (name) {
    if (period === "morning") return gt("Good morning, {name}", { name });
    if (period === "afternoon") return gt("Good afternoon, {name}", { name });
    return gt("Good evening, {name}", { name });
  }
  if (period === "morning") return gt("Good morning", { $context: "Assistant greeting" });
  if (period === "afternoon") return gt("Good afternoon", { $context: "Assistant greeting" });
  return gt("Good evening", { $context: "Assistant greeting" });
}

/** The Assistant's briefing: a greeting, the day in a line or two, then tasks to start. */
export function AssistantBriefingCard(props: {
  readonly briefing: AssistantBriefing;
  /** Shown on the start screen; briefings inside the conversation omit it. */
  readonly greeting?: string | undefined;
  readonly now: Date;
  readonly disabled?: boolean;
  readonly onStart: (suggestion: AssistantBriefingSuggestion) => void;
}) {
  const period = assistantDayPeriod(props.now.getHours());
  const Illustration =
    period === "morning" ? SunriseIcon : period === "afternoon" ? SunIcon : MoonIcon;
  return (
    <section className="rounded-3xl border border-border/70 bg-muted px-5 py-5 text-foreground sm:px-6">
      <span
        aria-hidden
        className="flex size-11 items-center justify-center rounded-2xl border border-border/70 bg-card text-foreground/80"
      >
        <Illustration className="size-5" strokeWidth={1.5} />
      </span>
      {props.greeting ? (
        <h2 className="mt-3 text-base font-semibold tracking-tight">{props.greeting}</h2>
      ) : null}
      {props.briefing.summary ? (
        <p className={cn("text-base leading-relaxed", props.greeting ? "mt-1" : "mt-3")}>
          {props.briefing.summary}
        </p>
      ) : null}
      {props.briefing.suggestions.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-4">
          {props.briefing.suggestions.map((suggestion) => {
            const Icon = SUGGESTION_ICONS[suggestion.kind];
            return (
              <li key={suggestion.title} className="flex gap-2.5">
                <Icon aria-hidden className="mt-1 size-4 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    disabled={props.disabled}
                    onClick={() => props.onStart(suggestion)}
                    className="cursor-pointer text-left text-base leading-snug font-medium text-primary underline decoration-primary/40 underline-offset-4 outline-none hover:decoration-primary focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-60"
                  >
                    {suggestion.title}
                  </button>
                  {suggestion.detail ? (
                    <p className="mt-1 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                      {suggestion.detail}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

export function AssistantDisclaimer() {
  const gt = useGT();
  return (
    <p className="px-1 text-xs text-muted-foreground/80">
      {gt("Assistant is AI and can make mistakes.")}
    </p>
  );
}

/** Narrow screens get the phone layout's tab bar; wide ones navigate with the sidebar. */
export function AssistantBottomBar(props: {
  readonly view: "chat" | "tasks";
  readonly ready: boolean;
  readonly onChat: () => void;
  readonly onTasks: () => void;
  readonly onCompose: () => void;
  readonly onComputers: () => void;
}) {
  const gt = useGT();
  const tab = (active: boolean) =>
    cn(
      "flex h-10 flex-1 cursor-pointer items-center justify-center rounded-full text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-60 [&_svg]:size-5",
      active ? "bg-accent" : "hover:bg-accent/60",
    );
  return (
    <nav aria-label={gt("Assistant")} className="flex items-center gap-2">
      <div className="flex flex-1 items-center gap-1 rounded-full border border-border/80 bg-card p-1 shadow-xs">
        <button
          type="button"
          className={tab(props.view === "chat")}
          aria-label={gt("Chat")}
          aria-current={props.view === "chat" ? "page" : undefined}
          onClick={props.onChat}
        >
          <MessageSquareIcon />
        </button>
        <button
          type="button"
          className={tab(props.view === "tasks")}
          aria-label={gt("Tasks")}
          aria-current={props.view === "tasks" ? "page" : undefined}
          disabled={!props.ready}
          onClick={props.onTasks}
        >
          <ListChecksIcon />
        </button>
        <button
          type="button"
          className={tab(false)}
          aria-label={gt("New conversation")}
          disabled={!props.ready}
          onClick={props.onCompose}
        >
          <SquarePenIcon />
        </button>
      </div>
      <AssistantRoundButton
        className="size-12"
        aria-label={gt("Computers")}
        onClick={props.onComputers}
      >
        <LaptopIcon />
      </AssistantRoundButton>
    </nav>
  );
}
