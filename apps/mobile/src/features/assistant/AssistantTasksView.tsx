import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type {
  AssistantRemindersSyncStatus,
  AssistantTask,
  EnvironmentId,
  ProviderApprovalDecision,
  RuntimeRequestId,
  ScheduledTask,
  ScopedThreadRef,
} from "@t3tools/contracts";
import {
  ASSISTANT_ROUTINE_PRESETS,
  formatRoutineScheduleSummary,
  matchAssistantRoutinePreset,
  type AssistantRoutinePresetId,
} from "@t3tools/shared/assistantRoutines";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Alert, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { cn } from "../../lib/cn";
import type { PendingApproval } from "../../lib/threadActivity";
import { relativeTime } from "../../lib/time";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { AssistantApprovalCard } from "./AssistantApprovalCard";
import { AssistantTaskCard, type AssistantSubagent } from "./AssistantTaskCard";
import { confirmDeleteAssistantTask } from "./AssistantTaskDetailView";

export interface AssistantTaskEntry {
  readonly subagent: AssistantSubagent;
  readonly childApproval: ChildThreadApproval | null;
  readonly isActive: boolean;
  readonly needsAttention: boolean;
}

/** The Tasks view: to-dos, approvals, background tasks and proactive routines. */
export function AssistantTasksView(props: {
  readonly environmentId: EnvironmentId | null;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly canOperate: boolean;
  /** Null when the host has no Assistant tasks; the To-dos section is left out. */
  readonly todos: {
    readonly open: ReadonlyArray<AssistantTask>;
    readonly done: ReadonlyArray<AssistantTask>;
  } | null;
  readonly remindersStatus: AssistantRemindersSyncStatus | null;
  readonly remindersMessage: string | null;
  readonly syncingReminders: boolean;
  readonly onAddTodo: () => void;
  readonly onSyncReminders: () => void;
  readonly onOpenTodo: (task: AssistantTask) => void;
  readonly onSetTodoDone: (task: AssistantTask, done: boolean) => void;
  readonly onDeleteTodo: (task: AssistantTask, deleteReminder: boolean) => void;
  readonly pendingApprovals: ReadonlyArray<PendingApproval>;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespondApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  readonly tasks: ReadonlyArray<AssistantTaskEntry>;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onRespondChildApproval: (
    ref: ScopedThreadRef,
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  readonly onStopTask: (ref: ScopedThreadRef) => void;
  readonly routines: ReadonlyArray<ScheduledTask>;
  readonly routineBusyId: string | null;
  readonly onTogglePresetRoutine: (presetId: AssistantRoutinePresetId, enabled: boolean) => void;
  readonly onToggleRoutine: (task: ScheduledTask, enabled: boolean) => void;
  readonly onRunRoutineNow: (task: ScheduledTask) => void;
  readonly onDeleteRoutine: (task: ScheduledTask) => void;
}) {
  const gt = useGT();

  const needsYouTasks = props.tasks.filter((entry) => entry.needsAttention);
  const activeTasks = props.tasks.filter((entry) => entry.isActive && !entry.needsAttention);
  const completedTasks = props.tasks.filter((entry) => !entry.isActive && !entry.needsAttention);

  const presetTasks = new Map<AssistantRoutinePresetId, ScheduledTask>();
  const customRoutines: ScheduledTask[] = [];
  for (const task of props.routines) {
    const preset = matchAssistantRoutinePreset(task);
    if (preset && !presetTasks.has(preset.id)) {
      presetTasks.set(preset.id, task);
    } else {
      customRoutines.push(task);
    }
  }

  const hasAttention = props.pendingApprovals.length > 0 || needsYouTasks.length > 0;

  return (
    <NativeScrollView
      className="flex-1"
      contentContainerClassName="gap-5 px-4"
      contentContainerStyle={{
        paddingTop: props.topInset + 12,
        paddingBottom: props.bottomInset + 24,
      }}
      keyboardShouldPersistTaps="handled"
    >
      {props.todos ? (
        <TodosSection
          todos={props.todos}
          remindersStatus={props.remindersStatus}
          remindersMessage={props.remindersMessage}
          syncingReminders={props.syncingReminders}
          canOperate={props.canOperate}
          onAdd={props.onAddTodo}
          onSyncReminders={props.onSyncReminders}
          onOpen={props.onOpenTodo}
          onSetDone={props.onSetTodoDone}
          onDelete={props.onDeleteTodo}
        />
      ) : null}

      {hasAttention ? (
        <Section
          title={gt("Needs your attention")}
          count={props.pendingApprovals.length + needsYouTasks.length}
        >
          {props.pendingApprovals.map((approval) => (
            <AssistantApprovalCard
              key={approval.requestId}
              canOperateThread={props.canOperate}
              approval={approval}
              respondingApprovalId={props.respondingApprovalId}
              onRespond={props.onRespondApproval}
            />
          ))}
          {props.environmentId
            ? needsYouTasks.map((entry) => (
                <AssistantTaskCard
                  key={entry.subagent.id}
                  environmentId={props.environmentId!}
                  subagent={entry.subagent}
                  childApproval={entry.childApproval}
                  onOpen={props.onOpenThread}
                  onRespondChildApproval={props.onRespondChildApproval}
                  onStop={props.onStopTask}
                />
              ))
            : null}
        </Section>
      ) : null}

      <Section title={gt("Active tasks")} count={activeTasks.length}>
        {activeTasks.length > 0 && props.environmentId ? (
          activeTasks.map((entry) => (
            <AssistantTaskCard
              key={entry.subagent.id}
              environmentId={props.environmentId!}
              subagent={entry.subagent}
              childApproval={entry.childApproval}
              onOpen={props.onOpenThread}
              onRespondChildApproval={props.onRespondChildApproval}
              onStop={props.onStopTask}
            />
          ))
        ) : (
          <View className="rounded-2xl border border-border/70 bg-card/50 px-4 py-4">
            <Text className="text-sm text-foreground-muted">
              {gt("No background tasks running right now.")}
            </Text>
          </View>
        )}
      </Section>

      {completedTasks.length > 0 && props.environmentId ? (
        <Section title={gt("Completed")} count={completedTasks.length}>
          {completedTasks.slice(0, 12).map((entry) => (
            <AssistantTaskCard
              key={entry.subagent.id}
              environmentId={props.environmentId!}
              subagent={entry.subagent}
              onOpen={props.onOpenThread}
            />
          ))}
        </Section>
      ) : null}

      <Section title={gt("Proactive routines")}>
        <View className="overflow-hidden rounded-2xl border border-border bg-card">
          {ASSISTANT_ROUTINE_PRESETS.map((preset, index) => {
            const existing = presetTasks.get(preset.id) ?? null;
            const enabled = existing?.enabled ?? false;
            const busy = props.routineBusyId === preset.id || props.routineBusyId === existing?.id;
            const label =
              preset.id === "morning_brief" ? gt("Morning briefing") : gt("Periodic check-in");
            const scheduleText = formatRoutineScheduleSummary(
              existing?.schedule ?? preset.defaultSchedule,
            );
            const description =
              preset.id === "morning_brief"
                ? `${scheduleText} · ${gt("Threads, mail & today's priorities")}`
                : `${scheduleText} · ${gt("Surface waiting approvals & urgent mail")}`;
            return (
              <View key={preset.id} className={index > 0 ? "border-t border-border/70" : undefined}>
                <ListToggleRow
                  icon={preset.id === "morning_brief" ? "sun.max" : "bell.badge"}
                  label={label}
                  description={description}
                  value={enabled}
                  disabled={!props.canOperate || !props.environmentId || busy}
                  onValueChange={(next) => props.onTogglePresetRoutine(preset.id, next)}
                />
                {existing && enabled ? (
                  <View className="flex-row justify-end px-4 pb-2.5">
                    <Button
                      size="compact"
                      tone="secondary"
                      icon="play"
                      label={gt("Run now")}
                      disabled={!props.canOperate || busy}
                      onPress={() => props.onRunRoutineNow(existing)}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}

          {customRoutines.map((task) => {
            const busy = props.routineBusyId === task.id;
            return (
              <View key={task.id} className="border-t border-border/70">
                <ListToggleRow
                  icon="calendar.badge.clock"
                  label={task.title}
                  description={formatRoutineScheduleSummary(task.schedule)}
                  value={task.enabled}
                  disabled={!props.canOperate || busy}
                  onValueChange={(next) => props.onToggleRoutine(task, next)}
                />
                <View className="flex-row items-center justify-end gap-2 px-4 pb-2.5">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Delete routine")}
                    disabled={!props.canOperate || busy}
                    onPress={() =>
                      Alert.alert(gt("Delete routine"), task.title, [
                        { text: gt("Cancel"), style: "cancel" },
                        {
                          text: gt("Delete"),
                          style: "destructive",
                          onPress: () => props.onDeleteRoutine(task),
                        },
                      ])
                    }
                    className="rounded-full px-2.5 py-1 active:bg-subtle"
                  >
                    <SymbolView name="trash" size={14} tintColorClassName="accent-icon-muted" />
                  </Pressable>
                  <Button
                    size="compact"
                    tone="secondary"
                    icon="play"
                    label={gt("Run now")}
                    disabled={!props.canOperate || busy}
                    onPress={() => props.onRunRoutineNow(task)}
                  />
                </View>
              </View>
            );
          })}
        </View>
        <Text className="px-1 text-xs leading-4 text-foreground-muted">
          {gt("You can also ask Assistant in chat to schedule custom briefings or reminders.")}
        </Text>
      </Section>
    </NativeScrollView>
  );
}

function TodosSection(props: {
  readonly todos: {
    readonly open: ReadonlyArray<AssistantTask>;
    readonly done: ReadonlyArray<AssistantTask>;
  };
  readonly remindersStatus: AssistantRemindersSyncStatus | null;
  readonly remindersMessage: string | null;
  readonly syncingReminders: boolean;
  readonly canOperate: boolean;
  readonly onAdd: () => void;
  readonly onSyncReminders: () => void;
  readonly onOpen: (task: AssistantTask) => void;
  readonly onSetDone: (task: AssistantTask, done: boolean) => void;
  readonly onDelete: (task: AssistantTask, deleteReminder: boolean) => void;
}) {
  const gt = useGT();
  const [showDone, setShowDone] = useState(false);
  const [now] = useState(Date.now);
  const { open, done } = props.todos;
  const canRetrySync = props.remindersStatus === "pending" || props.remindersStatus === "error";
  const rows = (tasks: ReadonlyArray<AssistantTask>) => (
    <View className="overflow-hidden rounded-2xl bg-grouped-card">
      {tasks.map((task, index) => (
        <TodoRow
          key={task.id}
          task={task}
          first={index === 0}
          now={now}
          canOperate={props.canOperate}
          onOpen={props.onOpen}
          onSetDone={props.onSetDone}
          onDelete={props.onDelete}
        />
      ))}
    </View>
  );
  return (
    <Section
      title={gt("To-dos")}
      count={open.length}
      trailing={
        <Pressable
          accessibilityRole="button"
          disabled={!props.canOperate}
          onPress={props.onAdd}
          className="flex-row items-center gap-1 rounded-full px-2 py-1 active:opacity-60"
          style={{ opacity: props.canOperate ? 1 : 0.45 }}
        >
          <SymbolView name="plus" size={12} tintColorClassName="accent-icon" />
          <Text className="text-xs font-t3-medium text-foreground">{gt("Add task")}</Text>
        </Pressable>
      }
    >
      {props.remindersMessage ? (
        <View className="flex-row flex-wrap items-center gap-2 px-1">
          <Text className="min-w-0 flex-1 text-xs leading-4 text-foreground-muted">
            {props.remindersMessage}
          </Text>
          {canRetrySync ? (
            <Button
              size="compact"
              tone="secondary"
              icon="arrow.clockwise"
              label={gt("Sync now")}
              disabled={!props.canOperate || props.syncingReminders}
              onPress={props.onSyncReminders}
            />
          ) : null}
        </View>
      ) : null}
      {open.length > 0 ? (
        rows(open)
      ) : (
        <Text className="px-1 text-sm text-foreground-muted">
          {gt("No to-dos right now. Add one below, or start one from a briefing.")}
        </Text>
      )}
      {done.length > 0 ? (
        <View className="gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showDone }}
            onPress={() => setShowDone((current) => !current)}
            className="flex-row items-center gap-1 self-start px-1 py-1 active:opacity-60"
          >
            <SymbolView
              name={showDone ? "chevron.down" : "chevron.right"}
              size={12}
              tintColorClassName="accent-icon-muted"
            />
            <Text className="text-xs font-t3-medium text-foreground-muted">
              {gt("Done · {count}", { count: done.length })}
            </Text>
          </Pressable>
          {showDone ? rows(done) : null}
        </View>
      ) : null}
    </Section>
  );
}

function TodoRow(props: {
  readonly task: AssistantTask;
  readonly first: boolean;
  readonly now: number;
  readonly canOperate: boolean;
  readonly onOpen: (task: AssistantTask) => void;
  readonly onSetDone: (task: AssistantTask, done: boolean) => void;
  readonly onDelete: (task: AssistantTask, deleteReminder: boolean) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { task } = props;
  const done = task.status === "done";
  const detail =
    task.summary ??
    (task.status === "started"
      ? gt("Started", { $context: "task status" })
      : gt("Suggested", { $context: "task status, proposed by the Assistant" }));
  const doneSteps = task.steps.filter((step) => step.done).length;
  const stepLabel =
    task.steps.length > 0
      ? gt("{done}/{total} steps", { done: doneSteps, total: task.steps.length })
      : null;
  const when = relativeTime(task.completedAt ?? task.updatedAt, props.now, resolve);
  const meta = [detail, stepLabel, when].filter(Boolean).join(" · ");
  const confirmDelete = () =>
    confirmDeleteAssistantTask(gt, task, (deleteReminder) => props.onDelete(task, deleteReminder));
  return (
    <View
      className={cn(
        "flex-row items-center gap-3 px-3.5 py-3",
        !props.first && "border-t border-border/60",
      )}
    >
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={done ? gt("Reopen") : gt("Mark as done")}
        accessibilityState={{ checked: done, disabled: !props.canOperate }}
        disabled={!props.canOperate}
        hitSlop={8}
        onPress={() => props.onSetDone(task, !done)}
        className="active:opacity-60"
      >
        <SymbolView
          name={done ? "checkmark.circle.fill" : "circle.dashed"}
          size={22}
          tintColorClassName={done ? "accent-icon-muted" : "accent-icon"}
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt("Opens the task")}
        accessibilityActions={
          props.canOperate ? [{ name: "delete", label: gt("Delete task") }] : undefined
        }
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "delete") confirmDelete();
        }}
        onPress={() => props.onOpen(task)}
        onLongPress={props.canOperate ? confirmDelete : undefined}
        className="min-w-0 flex-1 gap-0.5 active:opacity-60"
      >
        <Text
          numberOfLines={1}
          className={cn("text-base", done ? "text-foreground-muted" : "text-foreground")}
          style={done ? { textDecorationLine: "line-through" } : undefined}
        >
          {task.title}
        </Text>
        <Text numberOfLines={1} className="text-sm text-foreground-muted">
          {meta}
        </Text>
      </Pressable>
    </View>
  );
}

function Section(props: {
  readonly title: string;
  readonly count?: number;
  readonly trailing?: React.ReactNode;
  readonly children: React.ReactNode;
}) {
  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between gap-2 px-1">
        <View className="flex-row items-center gap-2">
          <Text className="font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
            {props.title}
          </Text>
          {props.count !== undefined && props.count > 0 ? (
            <View className="rounded-full bg-subtle px-1.5 py-0.5">
              <Text className="text-2xs font-t3-semibold tabular-nums text-foreground-secondary">
                {props.count}
              </Text>
            </View>
          ) : null}
        </View>
        {props.trailing}
      </View>
      {props.children}
    </View>
  );
}
