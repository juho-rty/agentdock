import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import type {
  AssistantLocalMessageInput,
  AssistantQueuedRunInput,
} from "@t3tools/client-runtime/assistant-feed";
import {
  classifyMarkdownImageSource,
  markdownImageSourceFragment,
} from "@t3tools/client-runtime/markdown-images";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type {
  AssistantTask,
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2Subagent,
  OrchestrationV2UserMessageInputIntent,
  ProviderApprovalDecision,
  RuntimeRequestId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import {
  extractAssistantTaskCandidates,
  planAssistantMessageTaskActions,
  type AssistantTaskDraftCandidate,
} from "@t3tools/shared/assistantTaskDraft";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { useGT, useMessages } from "gt-react-native";
import {
  type ComponentPropsWithRef,
  type RefObject,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  View,
  useWindowDimensions,
} from "react-native";
import Animated, { type SharedValue } from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { normalizeNativeMarkdownUrl } from "../../lib/markdownLinks";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import type { MarkdownImageRenderer } from "../../native/SelectableMarkdownText.types";
import { useMarkdownImageSource } from "../../native/useMarkdownImageSource";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ThreadHtmlRender } from "../threads/HtmlRenderWebView";
import {
  MarkdownImageAvailableWidthContext,
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "../threads/ThreadMarkdownImage";
import { ShimmeringWorkContent } from "../threads/thread-work-log";
import { resolveUserMessageIntentBadge } from "../threads/userMessageIntentBadge";
import { AssistantBriefingCard } from "./AssistantBriefingCard";
import { buildAssistantFeedRows } from "./assistantFeedRows";
import { AssistantTaskCard } from "./AssistantTaskCard";
import { markdownImageFileName, type AssistantTaskTarget } from "./assistantTasks";

const FOLLOW_END = { animated: false, on: { dataChange: true, itemLayout: true, layout: true } };
/** How far a wide table scrolls past the text, into the card's padding. */
const CARD_PADDING = 16;
const ROUTINE_ICONS = {
  morning_brief: "sun.max",
  periodic_checkin: "bell.badge",
  scheduled: "calendar.badge.clock",
} as const;

// Register the feed scroll view with UIKit so header material & native scroll tracking work cleanly.
function AssistantFeedScrollView(props: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <Animated.ScrollView {...props} />
    </NativeScrollViewMarker>
  );
}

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
  return gt("Thinking");
}

function UserBubble(props: {
  readonly text: string;
  readonly intent: OrchestrationV2UserMessageInputIntent | undefined;
}) {
  const resolve = useMessages();
  const badge = resolveUserMessageIntentBadge(props.intent, false, resolve);
  return (
    <View className="items-end gap-1 py-2">
      <View className="max-w-[85%] rounded-[20px] bg-user-bubble px-3.5 py-2.5">
        <Text selectable className="text-base text-user-bubble-foreground">
          {props.text}
        </Text>
      </View>
      {badge ? (
        <View
          accessible
          accessibilityLabel={badge.accessibilityLabel}
          className="flex-row items-center gap-1 pr-1"
        >
          <SymbolView name="arrow.uturn.forward" size={11} tintColorClassName="accent-icon-muted" />
          <Text className="text-xs font-t3-medium text-foreground-muted">{badge.label}</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The Assistant conversation. Uses KeyboardAwareLegendList with UI-thread contentInset syncing so
 * opening/closing the keyboard never resizes the list or causes scroll bounce.
 */
export function AssistantFeed(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly childApprovals: ReadonlyArray<ChildThreadApproval>;
  readonly pendingInputs: {
    readonly queuedRuns: ReadonlyArray<AssistantQueuedRunInput>;
    readonly local: ReadonlyArray<AssistantLocalMessageInput>;
    readonly knownMessageIds: ReadonlySet<string>;
  };
  readonly busy: boolean;
  readonly doneTaskIds: ReadonlySet<string>;
  readonly savedTasks: ReadonlyArray<AssistantTask>;
  readonly suggestedTitles?: Readonly<Record<string, string>>;
  readonly onSuggestTaskTitles?: (
    candidates: ReadonlyArray<AssistantTaskDraftCandidate>,
  ) => Promise<unknown>;
  readonly canAddTask: boolean;
  readonly canOperateTasks: boolean;
  /** Room for the bar the feed scrolls under. */
  readonly topInset: number;
  readonly listKey: string;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly freeze: SharedValue<boolean>;
  readonly sendingWithKeyboard: boolean;
  /** Pass a stable function, such as a state setter: the feed reports false when it unmounts. */
  readonly onFarFromEndChange: (far: boolean) => void;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onOpenTask: (target: AssistantTaskTarget) => void;
  readonly onAddTaskFromMessage: (
    messageId: string,
    text: string,
    candidate?: AssistantTaskDraftCandidate | null,
  ) => void;
  readonly onSetTaskDone: (task: AssistantTask, done: boolean) => void;
  readonly onStartTask: (task: AssistantTask) => void;
  readonly onRespondChildApproval: (
    ref: ScopedThreadRef,
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  const theme = useAppearancePreferences();
  const iconColor = theme.themeVariables["--color-icon-muted"] ?? "#8e8e93";
  const { width } = useWindowDimensions();
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const resolveImageSource = useMarkdownImageSource({
    environmentId: props.environmentId,
    threadId: props.threadId,
    workspaceRoot: props.workspaceRoot,
  });

  const { listRef, contentInsetEndAdjustment, onFarFromEndChange } = props;
  const attachList = (list: LegendListRef | null) => {
    listRef.current = list;
    const bottom = contentInsetEndAdjustment.get();
    if (list && bottom > 0) list.reportContentInset({ bottom });
  };

  const farFromEnd = useRef(false);
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const far =
      contentSize.height - contentOffset.y - layoutMeasurement.height > layoutMeasurement.height;
    if (far === farFromEnd.current) return;
    farFromEnd.current = far;
    onFarFromEndChange(far);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a feed that is gone is not scrolled away from its end, so the parent hides its scroll button
  useEffect(() => () => onFarFromEndChange(false), [onFarFromEndChange]);

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    setViewportSize((current) =>
      Math.abs(current.width - nextWidth) <= 1 && Math.abs(current.height - nextHeight) <= 1
        ? current
        : { width: nextWidth, height: nextHeight },
    );
  };

  const { queuedRuns, local, knownMessageIds } = props.pendingInputs;
  const rows = useMemo(
    () =>
      buildAssistantFeedRows({
        environmentId: props.environmentId,
        items: props.items,
        subagents: props.subagents,
        childApprovals: props.childApprovals,
        queuedRuns,
        local,
        knownMessageIds,
        working: props.busy,
      }),
    [
      props.environmentId,
      props.items,
      props.subagents,
      props.childApprovals,
      queuedRuns,
      local,
      knownMessageIds,
      props.busy,
    ],
  );
  const recentCandidateTrigger = useMemo(
    () =>
      rows
        .filter((row) => row.kind === "assistant" && !row.streaming && row.briefing === null)
        .slice(-3)
        .map((row) => row.id)
        .join(","),
    [rows],
  );
  const requestRecentChipTitles = useEffectEvent(() => {
    const suggest = props.onSuggestTaskTitles;
    if (!suggest) return;
    const recentRows = rows
      .filter((row) => row.kind === "assistant" && !row.streaming && row.briefing === null)
      .slice(-3);
    const candidates = recentRows.flatMap((row) =>
      row.kind === "assistant" ? extractAssistantTaskCandidates(row.text) : [],
    );
    if (candidates.length > 0) {
      void suggest(candidates);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server's text generator to refine multi-job chip labels for newly finished replies
  useEffect(() => {
    if (!props.canAddTask || !props.environmentId || !recentCandidateTrigger) {
      return;
    }
    requestRecentChipTitles();
  }, [props.canAddTask, props.environmentId, recentCandidateTrigger]);
  const statusLabel = props.busy ? liveActivityLabel(props.items, gt) : "";
  const savedTaskById = useMemo(
    () => new Map(props.savedTasks.map((task) => [task.id, task] as const)),
    [props.savedTasks],
  );

  const frameWidth = Math.max(240, (viewportSize.width > 0 ? viewportSize.width : width) - 32);
  const markdownWidth = frameWidth - CARD_PADDING * 2;

  const renderImage: MarkdownImageRenderer = (image) => {
    const name = markdownImageFileName(image.href);
    const source = classifyMarkdownImageSource(image.href, props.workspaceRoot);
    if (source._tag === "Direct") {
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(source.uri)}
          sourceKey={source.uri}
          format={
            /\.svg(?:[?#]|$)/i.test(source.uri) || source.uri.startsWith("data:image/svg+xml")
              ? "svg"
              : undefined
          }
          unavailable={false}
          alt={image.alt}
          compactUnavailableName={name}
          onPressPreview={setPreview}
        />
      );
    }
    if (source._tag === "Blocked") {
      return <ThreadMarkdownImageUnavailable alt={image.alt} compactUnavailableName={name} />;
    }
    return (
      <ThreadMarkdownImage
        environmentId={props.environmentId}
        resource={{ _tag: "media-file", threadId: props.threadId, path: source.path }}
        alt={image.alt}
        srcFragment={markdownImageSourceFragment(image.href)}
        compactUnavailableName={name}
        onPressPreview={setPreview}
      />
    );
  };

  return (
    <View className="flex-1" onLayout={handleViewportLayout}>
      {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- AssistantFeedScrollView is passed through the iOS-only spread below; the prop rejects undefined. */}
      <KeyboardAwareLegendList
        ref={attachList}
        dataKey={props.listKey}
        style={{ flex: 1 }}
        applyWorkaroundForContentInsetHitTestBug
        {...(Platform.OS === "ios" ? { ScrollViewComponent: AssistantFeedScrollView } : {})}
        contentInsetAdjustmentBehavior="never"
        scrollIndicatorInsets={{ top: props.topInset, bottom: 0 }}
        contentInsetEndAdjustment={contentInsetEndAdjustment}
        keyboardOffset={props.keyboardOffset}
        freeze={props.freeze}
        maintainScrollAtEnd={FOLLOW_END}
        maintainVisibleContentPosition
        keyboardLiftBehavior={props.sendingWithKeyboard ? "persistent" : "whenAtEnd"}
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="none"
        scrollsChildToFocus={false}
        scrollToOverflowEnabled
        onScroll={handleScroll}
        scrollEventThrottle={32}
        {...(viewportSize.height > 0 && viewportSize.width > 0
          ? { estimatedListSize: viewportSize }
          : {})}
        contentContainerStyle={{ paddingTop: props.topInset + 8, paddingHorizontal: 16 }}
        estimatedItemSize={110}
        recycleItems={false}
        initialScrollAtEnd
        alignItemsAtEnd
        data={rows}
        extraData={[
          styles.nativeTextStyle,
          statusLabel,
          props.childApprovals,
          props.doneTaskIds,
          props.savedTasks,
          props.canAddTask,
        ]}
        keyExtractor={(row) => row.id}
        getItemType={(row) => row.kind}
        renderItem={({ item }) => {
          switch (item.kind) {
            case "routine":
              return (
                <View className="items-center py-2">
                  <View className="flex-row items-center gap-1.5 rounded-full bg-grouped-card px-3 py-1">
                    <SymbolView
                      name={ROUTINE_ICONS[item.routine]}
                      size={12}
                      tintColorClassName="accent-icon-muted"
                    />
                    <Text className="text-xs font-t3-medium text-foreground-muted">
                      {item.routine === "morning_brief"
                        ? gt("Morning briefing")
                        : item.routine === "periodic_checkin"
                          ? gt("Periodic check-in")
                          : gt("Scheduled check-in")}
                    </Text>
                  </View>
                </View>
              );

            case "task-start":
              return (
                <View className="items-center py-2">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityHint={gt("Opens the task")}
                    onPress={() =>
                      props.onOpenTask({ kind: "task", taskId: item.taskId, title: item.title })
                    }
                    className="max-w-full flex-row items-center gap-1.5 rounded-full bg-grouped-card px-3 py-1.5 active:opacity-70"
                  >
                    <SymbolView name="doc.text" size={12} tintColorClassName="accent-icon-muted" />
                    <Text
                      numberOfLines={1}
                      className="shrink text-xs font-t3-medium text-foreground-muted"
                    >
                      {gt("Started · {title}", { title: item.title })}
                    </Text>
                  </Pressable>
                </View>
              );

            case "user":
              return <UserBubble text={item.text} intent={item.intent} />;

            case "pending":
              return (
                <View className="items-end gap-1 py-2">
                  <View className="max-w-[85%] rounded-[20px] bg-user-bubble px-3.5 py-2.5">
                    <Text className="text-base text-user-bubble-foreground-muted">{item.text}</Text>
                  </View>
                  <Text className="pr-1 text-xs font-t3-medium text-foreground-muted">
                    {item.status === "sending"
                      ? gt("Sending…", { $context: "a message on its way to the Assistant" })
                      : item.held
                        ? gt("Queued · paused", {
                            $context: "a waiting message whose conversation queue is paused",
                          })
                        : gt("Queued", { $context: "a message waiting for the current reply" })}
                  </Text>
                </View>
              );

            case "assistant": {
              const showAddTask =
                props.canAddTask &&
                !item.streaming &&
                item.briefing === null &&
                item.text.length > 0;
              const taskPlan =
                showAddTask ||
                props.savedTasks.some(
                  (task) => task.sourceMessageId === item.id && task.status !== "dismissed",
                )
                  ? planAssistantMessageTaskActions({
                      messageId: item.id,
                      text: item.text,
                      savedTasks: props.savedTasks,
                      suggestedTitles: props.suggestedTitles,
                    })
                  : null;
              const showTaskBar =
                taskPlan !== null &&
                (showAddTask ||
                  (taskPlan.mode === "per-candidate"
                    ? taskPlan.slots.some((slot) => slot.kind === "saved")
                    : taskPlan.linkedTasks.length > 0));
              const renderLinkedChip = (linked: AssistantTask) => {
                const done = linked.status === "done";
                return (
                  <Pressable
                    key={linked.id}
                    accessibilityRole="button"
                    accessibilityHint={gt("Opens the task")}
                    onPress={() =>
                      props.onOpenTask({
                        kind: "task",
                        taskId: linked.id,
                        title: linked.title,
                      })
                    }
                    className="max-w-full flex-row items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 py-1 active:opacity-70"
                  >
                    <SymbolView
                      name={done ? "checkmark.circle.fill" : "circle.dashed"}
                      size={13}
                      tintColorClassName={done ? "accent-icon-muted" : "accent-icon"}
                    />
                    <Text
                      numberOfLines={1}
                      className={
                        done
                          ? "shrink text-xs font-t3-medium text-foreground-muted"
                          : "shrink text-xs font-t3-medium text-foreground"
                      }
                      style={done ? { textDecorationLine: "line-through" } : undefined}
                    >
                      {linked.title}
                    </Text>
                    <SymbolView
                      name="chevron.right"
                      size={10}
                      tintColorClassName="accent-icon-muted"
                    />
                  </Pressable>
                );
              };
              // Each message is its own card, so consecutive messages never read as one.
              return (
                <View className="gap-3 py-2">
                  {item.text ? (
                    <View className="overflow-hidden rounded-[24px] bg-grouped-card px-4 py-3.5">
                      <MarkdownImageAvailableWidthContext value={markdownWidth}>
                        <SelectableMarkdownText
                          markdown={item.text}
                          writingDirection={markdownProseDirection(item.text)}
                          textStyle={styles.nativeTextStyle}
                          tableHorizontalOverflow={CARD_PADDING}
                          renderImage={renderImage}
                          resolveImageSource={resolveImageSource}
                          onLinkPress={(href) => {
                            if (/^https?:\/\//i.test(href)) {
                              void tryOpenExternalUrl(href, "markdown-link");
                            }
                          }}
                        />
                      </MarkdownImageAvailableWidthContext>
                      {showTaskBar && taskPlan ? (
                        <View className="mt-3 flex-row flex-wrap items-center gap-2 border-t border-border/50 pt-2.5">
                          {taskPlan.mode === "per-candidate" ? (
                            <>
                              {taskPlan.slots.map((slot) =>
                                slot.kind === "saved" ? (
                                  renderLinkedChip(slot.task)
                                ) : showAddTask ? (
                                  <Pressable
                                    key={slot.candidate.title}
                                    accessibilityRole="button"
                                    accessibilityLabel={gt("Add task: {title}", {
                                      title: slot.candidate.title,
                                    })}
                                    onPress={() =>
                                      props.onAddTaskFromMessage(item.id, item.text, slot.candidate)
                                    }
                                    className="max-w-full flex-row items-center gap-1 rounded-full border border-dashed border-border/80 bg-card/80 px-2.5 py-1 active:opacity-70"
                                  >
                                    <SymbolView
                                      name="plus"
                                      size={12}
                                      tintColorClassName="accent-icon-muted"
                                    />
                                    <Text
                                      numberOfLines={1}
                                      className="shrink text-xs font-t3-medium text-foreground-muted"
                                    >
                                      {slot.candidate.title}
                                    </Text>
                                  </Pressable>
                                ) : null,
                              )}
                              {showAddTask && taskPlan.unaddedCandidates.length === 0 ? (
                                <Pressable
                                  accessibilityRole="button"
                                  onPress={() =>
                                    props.onAddTaskFromMessage(item.id, item.text, null)
                                  }
                                  className="flex-row items-center gap-1 rounded-full border border-border/70 bg-card/80 px-2.5 py-1 active:opacity-70"
                                >
                                  <SymbolView
                                    name="plus"
                                    size={12}
                                    tintColorClassName="accent-icon-muted"
                                  />
                                  <Text className="text-xs font-t3-medium text-foreground-muted">
                                    {gt("Add another task")}
                                  </Text>
                                </Pressable>
                              ) : null}
                            </>
                          ) : (
                            <>
                              {taskPlan.linkedTasks.map(renderLinkedChip)}
                              {showAddTask ? (
                                <Pressable
                                  accessibilityRole="button"
                                  onPress={() =>
                                    props.onAddTaskFromMessage(
                                      item.id,
                                      item.text,
                                      taskPlan.linkedTasks.length > 0
                                        ? null
                                        : taskPlan.defaultDraft,
                                    )
                                  }
                                  className="flex-row items-center gap-1 rounded-full border border-border/70 bg-card/80 px-2.5 py-1 active:opacity-70"
                                >
                                  <SymbolView
                                    name="plus"
                                    size={12}
                                    tintColorClassName="accent-icon-muted"
                                  />
                                  <Text className="text-xs font-t3-medium text-foreground-muted">
                                    {taskPlan.linkedTasks.length > 0
                                      ? gt("Add another task")
                                      : gt("Add to tasks")}
                                  </Text>
                                </Pressable>
                              ) : null}
                            </>
                          )}
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                  {item.briefing ? (
                    <AssistantBriefingCard
                      briefing={item.briefing}
                      at={item.at}
                      doneTaskIds={props.doneTaskIds}
                      onOpen={(suggestion) => props.onOpenTask({ kind: "suggestion", suggestion })}
                    />
                  ) : null}
                </View>
              );
            }

            case "saved-task": {
              const live = savedTaskById.get(item.taskId as AssistantTask["id"]) ?? null;
              if (live?.status === "dismissed") return null;
              const done = live?.status === "done";
              const started = live?.status === "started";
              const title = live?.title ?? item.title;
              const summary = live?.summary ?? null;
              const doneSteps = live ? live.steps.filter((step) => step.done).length : 0;
              const totalSteps = live?.steps.length ?? 0;
              const meta = [
                summary,
                totalSteps > 0
                  ? gt("{done}/{total} steps", { done: doneSteps, total: totalSteps })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <View className="py-1.5">
                  <View className="flex-row items-center gap-3 rounded-2xl border border-border/70 bg-card px-3.5 py-3">
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityLabel={done ? gt("Reopen") : gt("Mark as done")}
                      accessibilityState={{
                        checked: done,
                        disabled: !live || !props.canOperateTasks,
                      }}
                      disabled={!live || !props.canOperateTasks}
                      hitSlop={8}
                      onPress={() => live && props.onSetTaskDone(live, !done)}
                      className="active:opacity-60"
                    >
                      <SymbolView
                        name={done ? "checkmark.circle.fill" : "circle.dashed"}
                        size={20}
                        tintColorClassName={done ? "accent-icon-muted" : "accent-icon"}
                      />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityHint={gt("Opens the task")}
                      onPress={() => props.onOpenTask({ kind: "task", taskId: item.taskId, title })}
                      className="min-w-0 flex-1 gap-0.5 active:opacity-60"
                    >
                      <Text
                        numberOfLines={2}
                        className={
                          done
                            ? "text-base font-t3-medium text-foreground-muted"
                            : "text-base font-t3-medium text-primary-text"
                        }
                        style={{ textDecorationLine: done ? "line-through" : "underline" }}
                      >
                        {title}
                      </Text>
                      {meta ? (
                        <Text numberOfLines={1} className="text-xs text-foreground-muted">
                          {meta}
                        </Text>
                      ) : null}
                    </Pressable>
                    {live && !done && !started && props.canOperateTasks ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => props.onStartTask(live)}
                        className="rounded-full border border-border px-3 py-1.5 active:opacity-70"
                      >
                        <Text className="text-xs font-t3-semibold text-foreground">
                          {gt("Start")}
                        </Text>
                      </Pressable>
                    ) : (
                      <SymbolView
                        name="chevron.right"
                        size={13}
                        tintColorClassName="accent-icon-muted"
                      />
                    )}
                  </View>
                </View>
              );
            }

            case "task":
              return (
                <View className="py-1.5">
                  <AssistantTaskCard
                    environmentId={props.environmentId}
                    subagent={item.subagent}
                    childApproval={item.childApproval}
                    onOpen={props.onOpenThread}
                    onRespondChildApproval={props.onRespondChildApproval}
                  />
                </View>
              );

            case "html":
              return (
                <View className="py-1.5">
                  <ThreadHtmlRender
                    environmentId={props.environmentId}
                    threadId={props.threadId}
                    render={item.render}
                    frameWidth={frameWidth}
                    iconColor={iconColor}
                  />
                </View>
              );

            case "status":
              return (
                <View
                  accessible
                  accessibilityLabel={statusLabel}
                  className="min-h-8 flex-row items-center py-1"
                >
                  <ShimmeringWorkContent
                    icon="brain"
                    iconSubtleColor="transparent"
                    label={statusLabel}
                    showIcon={false}
                  />
                </View>
              );
          }
        }}
      />
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}
