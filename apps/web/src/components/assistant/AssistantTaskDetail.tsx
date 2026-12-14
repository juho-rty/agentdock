import type {
  AssistantRemindersSyncState,
  AssistantTask,
  AssistantTaskResource,
  AssistantTaskStep,
  AssistantTaskUpdate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  BellIcon,
  CalendarIcon,
  CalendarPlusIcon,
  CheckIcon,
  ChevronLeftIcon,
  EllipsisIcon,
  FileIcon,
  FileTextIcon,
  LinkIcon,
  MailIcon,
  MessageSquareIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatCalendarDate, formatWeekdayTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "../ui/menu";
import {
  AssistantFloatingHeader,
  AssistantGlassPill,
  AssistantHeaderSpacer,
} from "./AssistantChrome";
import { AssistantWavyDivider } from "./AssistantIllustrations";
import type { AssistantTaskDetail as AssistantTaskDetailModel } from "./assistantPage.logic";
import { AssistantCheckCircle, assistantRemindersNotice } from "./AssistantTasksView";

const UPDATE_ICONS: Record<AssistantTaskUpdate["kind"], typeof MailIcon | null> = {
  mail: MailIcon,
  calendar: CalendarIcon,
  thread: MessageSquareIcon,
  reminder: BellIcon,
  decision: ArrowUpRightIcon,
  note: null,
};

const RESOURCE_ICONS: Record<AssistantTaskResource["kind"], typeof MailIcon> = {
  email: MailIcon,
  event: CalendarIcon,
  file: FileIcon,
  thread: MessageSquareIcon,
  link: LinkIcon,
  reminder: BellIcon,
};

function useResourceTypeLabel() {
  const gt = useGT();
  return (kind: AssistantTaskResource["kind"]) => {
    switch (kind) {
      case "email":
        return gt("Email", { $context: "kind of task resource" });
      case "event":
        return gt("Event", { $context: "kind of task resource, a calendar event" });
      case "file":
        return gt("File", { $context: "kind of task resource" });
      case "thread":
        return gt("Thread", { $context: "kind of task resource, an AgentDock conversation" });
      case "link":
        return gt("Link", { $context: "kind of task resource, a web link" });
      case "reminder":
        return gt("Reminder", { $context: "kind of task resource" });
    }
  };
}

function DetailSection(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="text-sm font-semibold text-foreground">{props.title}</h2>
      <ul className="mt-2">{props.children}</ul>
    </section>
  );
}

/** A saved task or a briefing suggestion: what it is, its steps and history, and how to start. */
export function AssistantTaskDetail(props: {
  readonly detail: AssistantTaskDetailModel;
  readonly reminders: AssistantRemindersSyncState | null;
  readonly busy: boolean;
  readonly ready: boolean;
  readonly electron: boolean;
  /** Shown above the bottom button, such as an error from the last task action. */
  readonly banner: ReactNode;
  readonly resourceAction: (resource: AssistantTaskResource) => (() => void) | null;
  readonly onBack: () => void;
  readonly onSetDone: (task: AssistantTask, done: boolean) => void;
  readonly onToggleStep: (task: AssistantTask, step: AssistantTaskStep) => void;
  readonly onAddToCalendar: (task: AssistantTask, step: AssistantTaskStep) => void;
  readonly onDelete: (task: AssistantTask) => void;
  readonly onStart: () => void;
  readonly onOpenChat: () => void;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);
  const resourceTypeLabel = useResourceTypeLabel();
  const { detail } = props;
  const task = detail.task;
  const notice = task ? assistantRemindersNotice(props.reminders) : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <AssistantFloatingHeader electron={props.electron}>
        <div className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
          <Button variant="glass" size="icon-xl" aria-label={gt("Back")} onClick={props.onBack}>
            <ChevronLeftIcon />
          </Button>
          <AssistantGlassPill className="h-11 min-w-0 gap-2.5 ps-1.5 pe-4 sm:h-10">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background">
              <FileTextIcon aria-hidden className="size-3.5 text-muted-foreground" />
            </span>
            <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-sm font-semibold [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent_100%)]">
              {detail.title}
            </span>
          </AssistantGlassPill>
          {task ? (
            <div className="flex items-center gap-2">
              <Menu>
                <MenuTrigger
                  render={<Button variant="glass" size="icon-xl" aria-label={gt("More actions")} />}
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem variant="destructive" onClick={() => props.onDelete(task)}>
                    <Trash2Icon />
                    <MenuItemLabel>{gt("Delete task")}</MenuItemLabel>
                  </MenuItem>
                </MenuPopup>
              </Menu>
              <button
                type="button"
                aria-label={detail.done ? gt("Reopen") : gt("Mark as done")}
                aria-pressed={detail.done}
                disabled={props.busy}
                onClick={() => props.onSetDone(task, !detail.done)}
                className={cn(
                  "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border shadow-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-60 sm:size-10 [&_svg]:size-5",
                  detail.done
                    ? "border-foreground bg-foreground text-background"
                    : "surface-glass border-border/60 text-foreground hover:border-border",
                )}
              >
                <CheckIcon />
              </button>
            </div>
          ) : (
            <span aria-hidden className="size-11 sm:size-10" />
          )}
        </div>
      </AssistantFloatingHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 scrollbar-gutter-both sm:px-6">
        <AssistantHeaderSpacer />
        <article className="mx-auto w-full max-w-[45rem] pt-4 pb-8">
          <h1 className="text-2xl leading-tight font-bold tracking-tight text-foreground">
            {detail.title}
          </h1>
          {detail.description ? (
            <p className="mt-3 text-base leading-relaxed whitespace-pre-wrap text-foreground">
              {detail.description}
            </p>
          ) : null}
          {detail.noticedAt || task?.dueAt ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
              {detail.noticedAt ? (
                <span>
                  {gt("Noticed {time}", {
                    time: formatWeekdayTimestamp(detail.noticedAt, timestampFormat, nowMs),
                  })}
                </span>
              ) : null}
              {task?.dueAt ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 text-xs font-medium text-foreground/80">
                  <CalendarIcon aria-hidden className="size-3" />
                  {formatCalendarDate(task.dueAt, timestampFormat, nowMs)}
                </span>
              ) : null}
            </div>
          ) : null}

          {detail.steps.length > 0 ? (
            <DetailSection title={gt("Suggested steps")}>
              {detail.steps.map((step) => (
                <li key={step.id} className="flex items-start gap-2.5 py-1.5">
                  <button
                    type="button"
                    aria-label={step.done ? gt("Mark step as not done") : gt("Mark step as done")}
                    aria-pressed={step.done}
                    disabled={!task || props.busy}
                    onClick={() => task && props.onToggleStep(task, step)}
                    className="group/step flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-xl py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default"
                  >
                    <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full transition-colors group-hover/step:bg-accent">
                      <AssistantCheckCircle done={step.done} />
                    </span>
                    <span
                      className={cn(
                        "min-w-0 flex-1 pt-0.5 text-base leading-relaxed",
                        step.done ? "text-muted-foreground line-through" : "text-foreground",
                      )}
                    >
                      {step.text}
                    </span>
                  </button>
                  {step.date ? (
                    <div className="mt-1 flex shrink-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <CalendarIcon aria-hidden className="size-3.5" />
                        {formatCalendarDate(step.date, timestampFormat, nowMs)}
                      </span>
                      {task && !step.done ? (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={!props.ready}
                          onClick={() => props.onAddToCalendar(task, step)}
                        >
                          <CalendarPlusIcon />
                          {gt("Add to calendar")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </DetailSection>
          ) : null}

          {detail.updates.length > 0 || detail.resources.length > 0 ? (
            <AssistantWavyDivider className="mt-6" />
          ) : null}

          {detail.updates.length > 0 ? (
            <DetailSection title={gt("Decisions and updates")}>
              {detail.updates.map((update) => {
                const Icon = UPDATE_ICONS[update.kind];
                return (
                  <li key={update.id} className="flex items-start gap-3 py-2">
                    <span className="flex size-7 shrink-0 items-center justify-center text-foreground/80">
                      {Icon ? (
                        <Icon aria-hidden className="size-4" />
                      ) : (
                        <span aria-hidden className="size-1.5 rounded-full bg-foreground/80" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <p className="text-base leading-relaxed text-foreground">
                        {update.text}
                        {update.source ? (
                          <span className="text-muted-foreground"> · {update.source}</span>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatWeekdayTimestamp(update.at, timestampFormat, nowMs)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </DetailSection>
          ) : null}

          {detail.resources.length > 0 ? (
            <DetailSection title={gt("Resources")}>
              {detail.resources.map((resource) => {
                const Icon = RESOURCE_ICONS[resource.kind];
                const open = props.resourceAction(resource);
                const content = (
                  <>
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-accent text-foreground/80">
                      <Icon aria-hidden className="size-4.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base text-foreground">
                        {resource.title}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {resourceTypeLabel(resource.kind)}
                      </span>
                    </span>
                  </>
                );
                return (
                  <li key={resource.id}>
                    {open ? (
                      <button
                        type="button"
                        onClick={open}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-xl py-2 text-left outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="flex items-center gap-3 py-2">{content}</div>
                    )}
                  </li>
                );
              })}
            </DetailSection>
          ) : null}

          {notice ? <p className="mt-8 text-xs text-muted-foreground">{notice}</p> : null}
        </article>
      </div>

      {detail.done && !props.banner ? null : (
        <div className="shrink-0 px-4 pt-2 pb-4 sm:px-6">
          <div className="mx-auto flex w-full max-w-[45rem] flex-col gap-3">
            {props.banner}
            {detail.done ? null : (
              <button
                type="button"
                disabled={!props.ready && !detail.started}
                onClick={detail.started ? props.onOpenChat : props.onStart}
                className="h-13 w-full cursor-pointer rounded-full bg-foreground text-base font-semibold text-background outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-50"
              >
                {detail.started ? gt("Open chat") : gt("Start task")}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
