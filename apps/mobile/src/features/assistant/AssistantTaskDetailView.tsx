import type {
  AssistantTask,
  AssistantTaskResource,
  AssistantTaskResourceKind,
  AssistantTaskStep,
  AssistantTaskUpdateKind,
} from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { useMemo, useState } from "react";
import { Alert, Platform, Pressable, View } from "react-native";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { HIDDEN_HEADER_SCROLL_EDGE_EFFECTS } from "../../native/scrollEdgeEffects";
import { AssistantWavyDivider } from "./AssistantArt";
import type { AssistantTaskDetail } from "./assistantTasks";

const UPDATE_ICONS: Record<AssistantTaskUpdateKind, AppSymbolName> = {
  mail: "envelope",
  calendar: "calendar",
  thread: "bubble.left.and.bubble.right",
  reminder: "bell",
  decision: "arrow.up.right",
  note: "circle.fill",
};

const RESOURCE_ICONS: Record<AssistantTaskResourceKind, AppSymbolName> = {
  email: "envelope",
  event: "calendar",
  file: "doc",
  thread: "bubble.left.and.bubble.right",
  link: "link",
  reminder: "bell",
};

type Translate = ReturnType<typeof useGT>;

function resourceKindLabel(kind: AssistantTaskResourceKind, gt: Translate): string {
  switch (kind) {
    case "email":
      return gt("Email", { $context: "kind of task resource" });
    case "event":
      return gt("Event", { $context: "kind of task resource, a calendar event" });
    case "file":
      return gt("File", { $context: "kind of task resource" });
    case "thread":
      return gt("Thread", { $context: "kind of task resource, a conversation" });
    case "link":
      return gt("Link", { $context: "kind of task resource" });
    case "reminder":
      return gt("Reminder", { $context: "kind of task resource" });
  }
}

/** Asks before deleting; the mirrored Apple Reminders item goes only when the user says so. */
export function confirmDeleteAssistantTask(
  gt: Translate,
  task: AssistantTask,
  onDelete: (deleteReminder: boolean) => void,
) {
  Alert.alert(gt("Delete this task?"), task.title, [
    { text: gt("Cancel"), style: "cancel" },
    { text: gt("Delete"), style: "destructive", onPress: () => onDelete(false) },
    ...(task.reminder
      ? [
          {
            text: gt("Also delete the reminder"),
            style: "destructive" as const,
            onPress: () => onDelete(true),
          },
        ]
      : []),
  ]);
}

function useTaskTimeFormats() {
  const locale = useLocale();
  return useMemo(() => {
    const time = new Intl.DateTimeFormat(locale, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    });
    const day = new Intl.DateTimeFormat(locale, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    return {
      time: (iso: string) => {
        const value = Date.parse(iso);
        return Number.isNaN(value) ? null : time.format(value);
      },
      // A plain date is a calendar day, not UTC midnight, so it never shifts a day west of UTC.
      date: (value: string) => {
        const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
        if (plain) return day.format(new Date(+plain[1]!, +plain[2]! - 1, +plain[3]!));
        const parsed = Date.parse(value);
        return Number.isNaN(parsed) ? value : time.format(parsed);
      },
    };
  }, [locale]);
}

export function AssistantTaskDetailView(props: {
  readonly detail: AssistantTaskDetail;
  readonly remindersMessage: string | null;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly canStart: boolean;
  readonly canOpenResource: (resource: AssistantTaskResource) => boolean;
  readonly onToggleStep: (step: AssistantTaskStep, done: boolean) => Promise<boolean>;
  readonly onAddToCalendar: (step: AssistantTaskStep & { readonly date: string }) => void;
  readonly onOpenResource: (resource: AssistantTaskResource) => void;
  readonly onAction: () => void;
}) {
  const gt = useGT();
  const formats = useTaskTimeFormats();
  // Steps tick at once; the server's copy replaces the override when the toggle settles.
  const [stepOverrides, setStepOverrides] = useState<Readonly<Record<string, boolean>>>({});
  const { detail } = props;
  const noticed = detail.noticedAt ? formats.time(detail.noticedAt) : null;
  const toggleStep = (step: AssistantTaskStep, done: boolean) => {
    setStepOverrides((current) => ({ ...current, [step.id]: done }));
    void props.onToggleStep(step, done).finally(() =>
      setStepOverrides((current) => {
        const rest = { ...current };
        delete rest[step.id];
        return rest;
      }),
    );
  };
  const hasHistory = detail.updates.length > 0 || detail.resources.length > 0;

  return (
    <View className="flex-1">
      <NativeScrollView
        keyboardShouldPersistTaps="handled"
        scrollEdgeEffects={HIDDEN_HEADER_SCROLL_EDGE_EFFECTS}
        contentContainerClassName="px-5"
        contentContainerStyle={{
          paddingTop: props.topInset + 8,
          paddingBottom: props.bottomInset + (detail.action ? 124 : 32),
        }}
      >
        <Text
          accessibilityRole="header"
          className="text-[26px] leading-[33px] font-t3-bold text-foreground"
        >
          {detail.title}
        </Text>
        {detail.description ? (
          <Text selectable className="mt-3 text-[15.5px] leading-[23px] text-foreground">
            {detail.description}
          </Text>
        ) : null}
        {noticed || detail.task?.dueAt ? (
          <View className="mt-2 flex-row flex-wrap items-center gap-2">
            {noticed ? (
              <Text className="text-sm text-foreground-muted">
                {gt("Noticed {time}", { time: noticed })}
              </Text>
            ) : null}
            {detail.task?.dueAt ? (
              <View className="flex-row items-center gap-1 rounded-full border border-border/70 bg-grouped-card px-2 py-0.5">
                <SymbolView name="calendar" size={11} tintColorClassName="accent-icon-muted" />
                <Text className="text-xs font-t3-medium text-foreground-secondary">
                  {formats.date(detail.task.dueAt)}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {detail.steps.length > 0 ? (
          <View className="mt-7">
            <Text className="mb-1.5 text-sm font-t3-semibold text-foreground">
              {gt("Suggested steps")}
            </Text>
            {detail.steps.map((step) => {
              const done = stepOverrides[step.id] ?? step.done;
              const date = step.date;
              return (
                <View key={step.id} className="gap-1.5 py-1.5">
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityLabel={step.text}
                    accessibilityState={{ checked: done, disabled: detail.task === null }}
                    disabled={detail.task === null}
                    hitSlop={6}
                    onPress={() => toggleStep(step, !done)}
                    className="flex-row items-start gap-3 active:opacity-65"
                  >
                    <View className="pt-0.5">
                      <SymbolView
                        name={done ? "checkmark.circle.fill" : "circle.dashed"}
                        size={20}
                        tintColorClassName={done ? "accent-icon" : "accent-icon-muted"}
                      />
                    </View>
                    <Text
                      className={
                        done
                          ? "min-w-0 flex-1 text-[15.5px] leading-[23px] text-foreground-muted"
                          : "min-w-0 flex-1 text-[15.5px] leading-[23px] text-foreground"
                      }
                      style={done ? { textDecorationLine: "line-through" } : undefined}
                    >
                      {step.text}
                    </Text>
                  </Pressable>
                  {date ? (
                    <View className="flex-row flex-wrap items-center gap-2 pl-8">
                      <Text className="text-sm text-foreground-muted">{formats.date(date)}</Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityHint={gt(
                          "Asks the Assistant to add this step to your calendar",
                        )}
                        disabled={!props.canStart}
                        onPress={() => props.onAddToCalendar({ ...step, date })}
                        className="flex-row items-center gap-1 rounded-full border border-border px-2.5 py-1 active:opacity-60"
                        style={{ opacity: props.canStart ? 1 : 0.5 }}
                      >
                        <SymbolView
                          name="calendar"
                          size={12}
                          tintColorClassName="accent-icon-muted"
                        />
                        <Text className="text-xs font-t3-medium text-foreground">
                          {gt("Add to calendar")}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}

        {detail.steps.length > 0 && hasHistory ? (
          <View className="mt-5">
            <AssistantWavyDivider />
          </View>
        ) : null}

        {detail.updates.length > 0 ? (
          <View className="mt-6 gap-3.5">
            <Text className="text-sm font-t3-semibold text-foreground">
              {gt("Decisions and updates")}
            </Text>
            {detail.updates.map((update) => {
              const at = formats.time(update.at);
              return (
                <View key={update.id} className="flex-row items-start gap-3">
                  <View className="h-6 w-5 items-center justify-center">
                    <SymbolView
                      name={UPDATE_ICONS[update.kind]}
                      size={update.kind === "note" ? 6 : 15}
                      tintColorClassName="accent-icon"
                    />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text selectable className="text-base leading-6 text-foreground">
                      {update.text}
                      {update.source ? (
                        <Text className="text-foreground-muted">{` · ${update.source}`}</Text>
                      ) : null}
                    </Text>
                    {at ? <Text className="text-xs text-foreground-muted">{at}</Text> : null}
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        {detail.resources.length > 0 ? (
          <View className="mt-6 gap-3">
            <Text className="text-sm font-t3-semibold text-foreground">{gt("Resources")}</Text>
            {detail.resources.map((resource) => {
              const openable = props.canOpenResource(resource);
              return (
                <Pressable
                  key={resource.id}
                  accessibilityRole={openable ? "button" : undefined}
                  disabled={!openable}
                  onPress={() => props.onOpenResource(resource)}
                  className="flex-row items-center gap-3 active:opacity-60"
                >
                  <View className="size-10 items-center justify-center rounded-xl bg-grouped-card">
                    <SymbolView
                      name={RESOURCE_ICONS[resource.kind]}
                      size={17}
                      tintColorClassName="accent-icon"
                    />
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text numberOfLines={2} className="text-base leading-6 text-foreground">
                      {resource.title}
                    </Text>
                    <Text className="text-sm text-foreground-muted">
                      {resourceKindLabel(resource.kind, gt)}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {props.remindersMessage ? (
          <Text className="mt-8 text-xs leading-4 text-foreground-muted">
            {props.remindersMessage}
          </Text>
        ) : null}
      </NativeScrollView>

      {detail.action ? (
        <View
          pointerEvents="box-none"
          className="absolute inset-x-0 bottom-0 px-5 pt-6"
          style={{ paddingBottom: props.bottomInset + 12 }}
        >
          <View
            pointerEvents="none"
            className={
              Platform.OS === "android"
                ? "hidden"
                : "absolute inset-0 bg-linear-to-b from-screen/0 via-screen/80 to-screen"
            }
          />
          <Pressable
            accessibilityRole="button"
            disabled={detail.action === "start" && !props.canStart}
            onPress={props.onAction}
            className="h-14 items-center justify-center rounded-full bg-prominent-action active:opacity-80"
            style={{ opacity: detail.action === "start" && !props.canStart ? 0.5 : 1 }}
          >
            <Text className="text-base font-t3-semibold text-prominent-action-foreground">
              {detail.action === "start" ? gt("Start task") : gt("Open chat")}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
