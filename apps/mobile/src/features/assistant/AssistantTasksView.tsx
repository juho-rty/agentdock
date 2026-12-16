import { LegendList } from "@legendapp/list/react-native";
import {
  assistantTaskSourceKind,
  groupAssistantTasksForDuetView,
  type AssistantTaskSourceBadgeKind,
  type AssistantTasksFilterMode,
} from "@t3tools/client-runtime/assistant-feed";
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
import { useGT } from "gt-react-native";
import { type ComponentProps, type ReactNode, use, useMemo, useState } from "react";
import { Alert, Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import type { PendingApproval } from "../../lib/threadActivity";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { HIDDEN_HEADER_SCROLL_EDGE_EFFECTS } from "../../native/scrollEdgeEffects";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AssistantApprovalCard, type AssistantApprovalRespond } from "./AssistantApprovalCard";
import { AssistantGmailMark } from "./AssistantArt";
import { AssistantPaneVisible } from "./AssistantPane";
import { AssistantTaskCard, type AssistantSubagent } from "./AssistantTaskCard";
import { confirmDeleteAssistantTask } from "./AssistantTaskDetailView";

export interface AssistantTaskEntry {
  readonly subagent: AssistantSubagent;
  readonly childApproval: ChildThreadApproval | null;
  readonly isActive: boolean;
  readonly needsAttention: boolean;
}

function TaskScrollView(props: ComponentProps<typeof NativeScrollView>) {
  const visible = use(AssistantPaneVisible);
  return (
    <NativeScrollView
      {...props}
      scrollEnabled={visible && props.scrollEnabled !== false}
      scrollsToTop={false}
      contentInsetAdjustmentBehavior="never"
      scrollEdgeEffects={HIDDEN_HEADER_SCROLL_EDGE_EFFECTS}
    />
  );
}

type TaskRow =
  | { kind: "todo"; key: string; task: AssistantTask }
  | { kind: "background"; key: string; entry: AssistantTaskEntry }
  | { kind: "content"; key: string; content: ReactNode };

interface AssistantTasksViewProps {
  readonly environmentId: EnvironmentId | null;
  readonly topInset: number;
  readonly canOperate: boolean;
  /** Null when the host has no Assistant tasks; the All tasks section is left out. */
  readonly todos: ReadonlyArray<AssistantTask> | null;
  readonly remindersStatus: AssistantRemindersSyncStatus | null;
  readonly remindersMessage: string | null;
  readonly syncingReminders: boolean;
  readonly onSyncReminders: () => void;
  readonly onOpenTodo: (task: AssistantTask) => void;
  readonly onStartTodo: (task: AssistantTask) => void;
  readonly onSetTodoDone: (task: AssistantTask, done: boolean) => void;
  readonly onDeleteTodo: (task: AssistantTask, deleteReminder: boolean) => void;
  readonly pendingApprovals: ReadonlyArray<PendingApproval>;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespondApproval: AssistantApprovalRespond;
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
}

/** The Tasks view: to-dos, approvals, background tasks and proactive routines. */
export function AssistantTasksView(props: AssistantTasksViewProps) {
  const gt = useGT();
  const { controls, todoRows } = useTodoRows(props);
  const rows: TaskRow[] = props.todos ? [...todoRows] : [];
  const needsYouTasks = props.tasks.filter((entry) => entry.needsAttention);
  const activeTasks = props.tasks.filter((entry) => entry.isActive && !entry.needsAttention);
  const completedTasks = props.tasks.filter((entry) => !entry.isActive && !entry.needsAttention);

  const addSection = (key: string, title: string, count: number) => {
    rows.push({
      kind: "content",
      key,
      content: (
        <View className={props.todos || rows.length > 0 ? "pt-5" : undefined}>
          <SectionHeader title={title} count={count} />
        </View>
      ),
    });
  };
  const addTasks = (entries: ReadonlyArray<AssistantTaskEntry>) => {
    if (!props.environmentId) return;
    for (const entry of entries) {
      rows.push({ kind: "background", key: `agent:${entry.subagent.id}`, entry });
    }
  };

  const attentionCount = props.pendingApprovals.length + needsYouTasks.length;
  if (attentionCount > 0) {
    addSection("attention", gt("Needs your attention"), attentionCount);
    for (const approval of props.pendingApprovals) {
      rows.push({
        kind: "content",
        key: `approval:${approval.requestId}`,
        content: (
          <View className="pt-2">
            <AssistantApprovalCard
              canOperateThread={props.canOperate}
              approval={approval}
              respondingApprovalId={props.respondingApprovalId}
              onRespond={props.onRespondApproval}
            />
          </View>
        ),
      });
    }
    addTasks(needsYouTasks);
  }
  addSection("active", gt("Active tasks"), activeTasks.length);
  if (activeTasks.length && props.environmentId) {
    addTasks(activeTasks);
  } else {
    rows.push({
      kind: "content",
      key: "idle",
      content: (
        <View className="pt-2">
          <View className="rounded-2xl border border-border/70 bg-card/50 px-4 py-4">
            <Text className="text-sm text-foreground-muted">
              {gt("No background tasks running right now.")}
            </Text>
          </View>
        </View>
      ),
    });
  }
  if (completedTasks.length && props.environmentId) {
    addSection("completed", gt("Completed"), completedTasks.length);
    addTasks(completedTasks.slice(0, 12));
  }
  rows.push({ kind: "content", key: "routines", content: <RoutinesSection {...props} /> });

  return (
    <LegendList
      data={rows}
      keyExtractor={(item) => item.key}
      getItemType={(item) => item.kind}
      renderScrollComponent={TaskScrollView}
      ListHeaderComponent={props.todos ? controls : null}
      estimatedItemSize={80}
      estimatedHeaderSize={props.todos ? 80 : 0}
      drawDistance={120}
      recycleItems={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        paddingHorizontal: 16,
        paddingTop: props.topInset + 12,
        paddingBottom: 24,
      }}
      renderItem={({ item }) => {
        if (item.kind === "content") return item.content;
        if (item.kind === "todo") {
          return (
            <View className="px-1 pt-1">
              <AssistantDuetTaskRow
                task={item.task}
                canOperate={props.canOperate}
                onOpen={props.onOpenTodo}
                onStart={props.onStartTodo}
                onSetDone={props.onSetTodoDone}
                onDelete={props.onDeleteTodo}
              />
            </View>
          );
        }
        if (!props.environmentId) return null;
        const { entry } = item;
        return (
          <View className="pt-2">
            <AssistantTaskCard
              environmentId={props.environmentId}
              subagent={entry.subagent}
              childApproval={entry.childApproval}
              onOpen={props.onOpenThread}
              onRespondChildApproval={props.onRespondChildApproval}
              onStop={props.onStopTask}
            />
          </View>
        );
      }}
    />
  );
}

function RoutinesSection(props: AssistantTasksViewProps) {
  const gt = useGT();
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

  return (
    <View className="gap-2 pt-5">
      <SectionHeader title={gt("Proactive routines")} />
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
    </View>
  );
}

const SUGGESTED_PREVIEW_COUNT = 3;

function MobileTaskSourceBadge(props: { readonly kind: AssistantTaskSourceBadgeKind }) {
  switch (props.kind) {
    case "email":
      return <AssistantGmailMark size={20} />;
    case "calendar":
      return <SymbolView name="calendar" size={18} tintColorClassName="accent-primary" />;
    case "reminder":
      return <SymbolView name="bell" size={18} tintColorClassName="accent-warning-foreground" />;
    case "thread":
      return (
        <SymbolView
          name="bubble.left.and.bubble.right"
          size={17}
          tintColorClassName="accent-icon-muted"
        />
      );
    case "file":
      return <SymbolView name="doc.text" size={17} tintColorClassName="accent-icon-muted" />;
    case "link":
      return <SymbolView name="link" size={17} tintColorClassName="accent-icon-muted" />;
    case "task":
      return <SymbolView name="circle.dashed" size={20} tintColorClassName="accent-icon-muted" />;
  }
}

function DuetGroupHeader(props: {
  readonly label: string;
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.expanded }}
      onPress={props.onToggle}
      className="flex-row items-center gap-1.5 self-start py-1 active:opacity-60"
    >
      <Text className="text-[14.5px] font-t3-medium text-foreground-muted">
        {`${props.label} · ${props.count}`}
      </Text>
      <SymbolView
        name={props.expanded ? "chevron.down" : "chevron.right"}
        size={11}
        tintColorClassName="accent-icon-muted"
      />
    </Pressable>
  );
}

function useTodoRows(props: AssistantTasksViewProps) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const placeholderColor = themeVariables["--color-foreground-muted"] ?? "#8e8e93";
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState<AssistantTasksFilterMode>("all");
  const [importantExpanded, setImportantExpanded] = useState(true);
  const [suggestedExpanded, setSuggestedExpanded] = useState(true);
  const [showAllSuggested, setShowAllSuggested] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const now = useNowMinuteMs();

  const grouped = useMemo(
    () => groupAssistantTasksForDuetView({ tasks: props.todos ?? [], query, filter, nowMs: now }),
    [props.todos, query, filter, now],
  );
  const visibleSuggested =
    showAllSuggested || query.trim().length > 0
      ? grouped.suggested
      : grouped.suggested.slice(0, SUGGESTED_PREVIEW_COUNT);
  const hiddenSuggestedCount = grouped.suggested.length - visibleSuggested.length;
  const canRetrySync = props.remindersStatus === "pending" || props.remindersStatus === "error";
  const hasAnyVisible =
    grouped.important.length > 0 || grouped.suggested.length > 0 || grouped.done.length > 0;

  const filterOptions: ReadonlyArray<{
    readonly id: AssistantTasksFilterMode;
    readonly label: string;
  }> = [
    { id: "all", label: gt("All") },
    { id: "important", label: gt("Important") },
    { id: "suggested", label: gt("Suggested") },
    { id: "done", label: gt("Done") },
  ];

  const controls = (
    <View className="gap-4">
      <View className="flex-row items-center justify-between gap-2 px-1">
        <Text
          accessibilityRole="header"
          className="text-[22px] leading-7 font-t3-semibold text-foreground"
        >
          {gt("All tasks")}
        </Text>
        <View className="flex-row items-center gap-1">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Search tasks")}
            accessibilityState={{ selected: searchOpen }}
            hitSlop={6}
            onPress={() => {
              setSearchOpen((open) => {
                if (open) setQuery("");
                return !open;
              });
            }}
            className={cn(
              "size-9 items-center justify-center rounded-full active:opacity-60",
              (searchOpen || query.length > 0) && "bg-subtle",
            )}
          >
            <SymbolView name="magnifyingglass" size={18} tintColorClassName="accent-icon" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Filter tasks")}
            accessibilityState={{ selected: filterOpen }}
            hitSlop={6}
            onPress={() => setFilterOpen((open) => !open)}
            className={cn(
              "size-9 items-center justify-center rounded-full active:opacity-60",
              (filterOpen || filter !== "all") && "bg-subtle",
            )}
          >
            <SymbolView
              name="line.3.horizontal.decrease"
              size={18}
              tintColorClassName="accent-icon"
            />
          </Pressable>
        </View>
      </View>

      {searchOpen ? (
        <View className="flex-row items-center gap-2 rounded-full border border-border bg-card px-3.5 py-2">
          <SymbolView name="magnifyingglass" size={15} tintColorClassName="accent-icon-muted" />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={gt("Search tasks…")}
            placeholderTextColor={placeholderColor}
            returnKeyType="search"
            className="min-w-0 flex-1 text-sm text-foreground"
          />
          {query.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Clear search")}
              hitSlop={8}
              onPress={() => setQuery("")}
            >
              <SymbolView
                name="xmark.circle.fill"
                size={16}
                tintColorClassName="accent-icon-muted"
              />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {filterOpen ? (
        <View className="flex-row flex-wrap gap-1.5 px-1">
          {filterOptions.map((opt) => {
            const selected = filter === opt.id;
            return (
              <Pressable
                key={opt.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  setFilter(opt.id);
                  if (opt.id === "done") setShowDone(true);
                }}
                className={cn(
                  "rounded-full border px-3 py-1.5 active:opacity-70",
                  selected
                    ? "border-prominent-action bg-prominent-action"
                    : "border-border bg-card",
                )}
              >
                <Text
                  className={cn(
                    "text-xs font-t3-medium",
                    selected ? "text-prominent-action-foreground" : "text-foreground-muted",
                  )}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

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
    </View>
  );
  const todoRows: TaskRow[] = [];
  const addGroup = (
    key: string,
    label: string,
    tasks: readonly AssistantTask[],
    expanded: boolean,
    toggle: () => void,
    total?: number,
  ) => {
    const count = total ?? tasks.length;
    if (count === 0) return;
    todoRows.push({
      kind: "content",
      key,
      content: (
        <View className="px-1 pb-1 pt-4">
          <DuetGroupHeader label={label} count={count} expanded={expanded} onToggle={toggle} />
        </View>
      ),
    });
    if (expanded) {
      for (const task of tasks) todoRows.push({ kind: "todo", key: `todo:${task.id}`, task });
    }
  };

  addGroup("important", gt("Important"), grouped.important, importantExpanded, () =>
    setImportantExpanded((current) => !current),
  );
  addGroup(
    "suggested",
    gt("Suggested"),
    visibleSuggested,
    suggestedExpanded,
    () => setSuggestedExpanded((current) => !current),
    grouped.suggested.length,
  );
  if (
    suggestedExpanded &&
    (hiddenSuggestedCount > 0 ||
      (showAllSuggested && grouped.suggested.length > SUGGESTED_PREVIEW_COUNT))
  ) {
    todoRows.push({
      kind: "content",
      key: "expand-suggested",
      content: (
        <Pressable
          accessibilityRole="button"
          onPress={() => setShowAllSuggested(hiddenSuggestedCount > 0)}
          className="self-start pt-3.5 pb-1.5 pl-9 active:opacity-60"
        >
          <Text className="text-[15px] font-t3-medium text-foreground-muted">
            {hiddenSuggestedCount > 0
              ? gt("Show {count} more", { count: hiddenSuggestedCount })
              : gt("Show less")}
          </Text>
        </Pressable>
      ),
    });
  }
  if (!hasAnyVisible) {
    todoRows.push({
      kind: "content",
      key: "empty",
      content: (
        <Text className="px-1 pt-4 text-sm text-foreground-muted">
          {query.trim()
            ? gt("No tasks match your search.")
            : gt("No tasks right now. Add one below, or start one from a briefing.")}
        </Text>
      ),
    });
  }
  addGroup("done", gt("Done"), grouped.done, showDone, () => setShowDone((current) => !current));
  return { controls, todoRows };
}

export function AssistantDuetTaskRow(props: {
  readonly task: AssistantTask;
  readonly canOperate: boolean;
  readonly variant?: "list" | "card";
  readonly onOpen: (task: AssistantTask) => void;
  readonly onStart: (task: AssistantTask) => void;
  readonly onSetDone: (task: AssistantTask, done: boolean) => void;
  readonly onDelete?: ((task: AssistantTask, deleteReminder: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const { task } = props;
  const done = task.status === "done";
  const started = task.status === "started";
  const card = props.variant === "card";
  const sourceKind = assistantTaskSourceKind(task);
  const subtitle =
    task.summary?.trim() ||
    task.description.split("\n")[0]?.trim() ||
    (started
      ? gt("Started", { $context: "task status" })
      : gt("Suggested", { $context: "task status, proposed by the Assistant" }));
  const confirmDelete = props.onDelete
    ? () => {
        const onDelete = props.onDelete;
        if (onDelete) {
          confirmDeleteAssistantTask(gt, task, (deleteReminder) => onDelete(task, deleteReminder));
        }
      }
    : undefined;

  return (
    <View
      className={cn(
        "flex-row items-center gap-3",
        card ? "rounded-2xl border border-border/70 bg-grouped-card px-3.5 py-2.5" : "py-2",
      )}
    >
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={done ? gt("Reopen") : gt("Mark as done")}
        accessibilityState={{ checked: done, disabled: !props.canOperate }}
        disabled={!props.canOperate}
        hitSlop={8}
        onPress={() => props.onSetDone(task, !done)}
        className="w-6 items-center justify-center active:opacity-60"
      >
        {done ? (
          <SymbolView
            name="checkmark.circle.fill"
            size={20}
            tintColorClassName="accent-icon-muted"
          />
        ) : (
          <MobileTaskSourceBadge kind={sourceKind} />
        )}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={gt("Opens the task")}
        accessibilityActions={
          props.canOperate && confirmDelete
            ? [{ name: "delete", label: gt("Delete task") }]
            : undefined
        }
        onAccessibilityAction={
          confirmDelete
            ? (event) => {
                if (event.nativeEvent.actionName === "delete") confirmDelete();
              }
            : undefined
        }
        onPress={() => props.onOpen(task)}
        onLongPress={props.canOperate && confirmDelete ? confirmDelete : undefined}
        className="min-w-0 flex-1 gap-0.5 active:opacity-60"
      >
        <Text
          numberOfLines={1}
          className={cn(
            "text-[15.5px] leading-5 font-t3-semibold",
            done ? "text-foreground-muted" : "text-foreground",
          )}
          style={done ? { textDecorationLine: "line-through" } : undefined}
        >
          {task.title}
        </Text>
        <Text numberOfLines={1} className="text-[13.5px] leading-5 text-foreground-muted">
          {subtitle}
        </Text>
      </Pressable>
      <View className="flex-row items-center gap-1.5">
        {confirmDelete ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Delete task")}
            disabled={!props.canOperate}
            hitSlop={8}
            onPress={confirmDelete}
            className="size-8 items-center justify-center rounded-full active:opacity-60"
            style={{ opacity: props.canOperate ? 1 : 0.45 }}
          >
            <SymbolView name="trash" size={16} tintColorClassName="accent-icon-muted" />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={!props.canOperate}
          onPress={() => (done ? props.onSetDone(task, false) : props.onStart(task))}
          className="h-9 items-center justify-center rounded-full border border-border/80 bg-card px-4 active:opacity-70"
          style={{ opacity: props.canOperate ? 1 : 0.45 }}
        >
          <Text className="text-sm font-t3-semibold text-foreground">
            {done ? gt("Reopen") : started ? gt("Open") : gt("Start")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function SectionHeader(props: { readonly title: string; readonly count?: number }) {
  return (
    <View className="flex-row items-center gap-2 px-1">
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
  );
}
