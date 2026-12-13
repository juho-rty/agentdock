import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type {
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
import { Alert, Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import type { PendingApproval } from "../../lib/threadActivity";
import { AssistantApprovalCard } from "./AssistantApprovalCard";
import { AssistantTaskCard, type AssistantSubagent } from "./AssistantTaskCard";

export interface AssistantTaskEntry {
  readonly subagent: AssistantSubagent;
  readonly childApproval: ChildThreadApproval | null;
  readonly isActive: boolean;
  readonly needsAttention: boolean;
}

/** Duet-style Tasks & Routines hub showing approvals, background tasks, and proactive routines. */
export function AssistantTasksView(props: {
  readonly environmentId: EnvironmentId | null;
  readonly bottomInset: number;
  readonly canOperate: boolean;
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
    <ScrollView
      className="flex-1"
      contentContainerClassName="gap-5 px-4 pt-3"
      contentContainerStyle={{ paddingBottom: props.bottomInset + 24 }}
      keyboardShouldPersistTaps="handled"
    >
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
    </ScrollView>
  );
}

function Section(props: {
  readonly title: string;
  readonly count?: number;
  readonly children: React.ReactNode;
}) {
  return (
    <View className="gap-2">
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
      {props.children}
    </View>
  );
}
