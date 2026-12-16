import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import {
  type AssistantLocalMessageInput,
  type AssistantQueuedRunInput,
  savedTaskGroupTailRowIds,
} from "@t3tools/client-runtime/assistant-feed";
import {
  classifyMarkdownImageSource,
  markdownImageSourceFragment,
} from "@t3tools/client-runtime/markdown-images";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type {
  AssistantTask,
  ChatAttachment,
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2Subagent,
  OrchestrationV2UserMessageInputIntent,
  ProviderApprovalDecision,
  RuntimeRequestId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { imageMimeType } from "@t3tools/shared/image";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { useGT, useMessages } from "gt-react-native";
import {
  type ComponentPropsWithRef,
  type RefObject,
  memo,
  use,
  useCallback,
  useEffect,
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
import { Menu } from "../../components/ui/Menu";
import { normalizeNativeMarkdownUrl } from "../../lib/markdownLinks";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { HIDDEN_HEADER_SCROLL_EDGE_EFFECTS } from "../../native/scrollEdgeEffects";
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
import { AssistantPaneVisible } from "./AssistantPane";
import { AssistantDuetTaskRow } from "./AssistantTasksView";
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
  const visible = use(AssistantPaneVisible);
  return (
    <NativeScrollViewMarker
      style={{ flex: 1 }}
      scrollEdgeEffects={HIDDEN_HEADER_SCROLL_EDGE_EFFECTS}
    >
      <Animated.ScrollView
        {...props}
        scrollEnabled={visible && props.scrollEnabled !== false}
        scrollsToTop={false}
      />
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

function AssistantMessageAttachments(props: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly previewUrls?: Readonly<Record<string, string>> | undefined;
  readonly maxWidth: number;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  if (props.attachments.length === 0) return null;
  const images = props.attachments.filter(
    (attachment) => attachment.type === "image" || imageMimeType(attachment) !== null,
  );
  const files = props.attachments.filter(
    (attachment) => attachment.type !== "image" && imageMimeType(attachment) === null,
  );
  const imageWidth = Math.min(220, Math.max(120, Math.round(props.maxWidth * 0.72)));

  return (
    <View className="items-end gap-1.5">
      {images.length > 0 ? (
        <MarkdownImageAvailableWidthContext value={imageWidth}>
          <View className="flex-row flex-wrap justify-end gap-1.5">
            {images.map((attachment) => {
              const localPreviewUri = props.previewUrls?.[attachment.id];
              const resource = {
                _tag: "attachment" as const,
                attachmentId: attachment.id,
                fileName: attachment.name,
                mimeType: attachment.mimeType,
              };
              return localPreviewUri ? (
                <ThreadMarkdownImageView
                  key={attachment.id}
                  uri={localPreviewUri}
                  sourceKey={`pending:${attachment.id}`}
                  unavailable={false}
                  alt={null}
                  actionsSource={{
                    name: attachment.name,
                    mimeType: attachment.mimeType,
                    environmentId: props.environmentId,
                    resource,
                  }}
                  onPressPreview={props.onPressPreview}
                />
              ) : (
                <ThreadMarkdownImage
                  key={attachment.id}
                  environmentId={props.environmentId}
                  resource={resource}
                  alt={null}
                  compactUnavailableName={attachment.name}
                  actionsSource={{
                    name: attachment.name,
                    mimeType: attachment.mimeType,
                    environmentId: props.environmentId,
                    resource,
                  }}
                  onPressPreview={props.onPressPreview}
                />
              );
            })}
          </View>
        </MarkdownImageAvailableWidthContext>
      ) : null}
      {files.length > 0 ? (
        <View className="flex-row flex-wrap justify-end gap-1.5">
          {files.map((file) => (
            <View
              key={file.id}
              className="flex-row items-center gap-1.5 rounded-full bg-grouped-card px-3 py-1.5"
            >
              <SymbolView name="doc.text" size={12} tintColorClassName="accent-icon-muted" />
              <Text numberOfLines={1} className="max-w-[200px] text-xs text-foreground">
                {file.name}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function UserBubble(props: {
  readonly environmentId: EnvironmentId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly intent: OrchestrationV2UserMessageInputIntent | undefined;
  readonly maxWidth: number;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const resolve = useMessages();
  const badge = resolveUserMessageIntentBadge(props.intent, false, resolve);
  return (
    <View className="items-end gap-1.5 py-2">
      <AssistantMessageAttachments
        environmentId={props.environmentId}
        attachments={props.attachments}
        maxWidth={props.maxWidth}
        onPressPreview={props.onPressPreview}
      />
      {props.text.length > 0 ? (
        <View className="max-w-[85%] rounded-[20px] bg-user-bubble px-3.5 py-2.5">
          <Text selectable className="text-base text-user-bubble-foreground">
            {props.text}
          </Text>
        </View>
      ) : null}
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
export const AssistantFeed = memo(function AssistantFeed(props: {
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
  readonly tasksLoaded: boolean;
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
  readonly onShowTasks: () => void;
  readonly onAddTaskFromMessage: (messageId: string, text: string) => void;
  readonly onSetTaskDone: (task: AssistantTask, done: boolean) => void;
  readonly onStartTask: (task: AssistantTask) => void;
  readonly onDeleteTask?: ((task: AssistantTask, deleteReminder: boolean) => void) | undefined;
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
    if (!list) return;
    const bottom = contentInsetEndAdjustment.get();
    if (bottom > 0) list.reportContentInset({ bottom });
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconnect the scroll button when task detail releases the retained feed
  useEffect(() => {
    onFarFromEndChange(farFromEnd.current);
    return () => onFarFromEndChange(false);
  }, [onFarFromEndChange]);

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
  const statusLabel = props.busy ? liveActivityLabel(props.items, gt) : "";
  const savedTaskById = useMemo(
    () => new Map(props.savedTasks.map((task) => [task.id, task] as const)),
    [props.savedTasks],
  );
  const savedTaskRowIdsInFeed = useMemo(
    () => new Set(rows.flatMap((row) => (row.kind === "saved-task" ? [row.taskId] : []))),
    [rows],
  );
  const manualTasksByMessageId = useMemo(() => {
    const byMessage = new Map<string, Array<AssistantTask>>();
    for (const task of props.savedTasks) {
      if (!task.sourceMessageId || task.status === "dismissed") continue;
      if (savedTaskRowIdsInFeed.has(task.id)) continue;
      const list = byMessage.get(task.sourceMessageId);
      if (list) list.push(task);
      else byMessage.set(task.sourceMessageId, [task]);
    }
    return byMessage;
  }, [props.savedTasks, savedTaskRowIdsInFeed]);
  const savedTaskTailRowIds = useMemo(() => {
    const linkedTaskCountByMessageId = new Map<string, number>();
    for (const [messageId, list] of manualTasksByMessageId) {
      linkedTaskCountByMessageId.set(messageId, list.length);
    }
    return savedTaskGroupTailRowIds(
      rows.map((row) =>
        row.kind === "saved-task"
          ? { id: row.id, kind: row.kind, taskId: row.taskId }
          : row.kind === "assistant"
            ? {
                id: row.id,
                kind: row.kind,
                hasText: row.text.length > 0,
                hasBriefing: row.briefing !== null,
              }
            : { id: row.id, kind: row.kind },
      ),
      {
        tasksLoaded: props.tasksLoaded,
        savedTaskById,
        linkedTaskCountByMessageId,
      },
    );
  }, [manualTasksByMessageId, props.tasksLoaded, rows, savedTaskById]);

  const frameWidth = Math.max(240, (viewportSize.width > 0 ? viewportSize.width : width) - 32);
  const markdownWidth = frameWidth - CARD_PADDING * 2;

  const renderImage: MarkdownImageRenderer = useCallback(
    (image) => {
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
    },
    [props.environmentId, props.threadId, props.workspaceRoot],
  );

  const handleLinkPress = useCallback((href: string) => {
    if (/^https?:\/\//i.test(href)) {
      void tryOpenExternalUrl(href, "markdown-link");
    }
  }, []);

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
        data={rows}
        extraData={[
          styles.nativeTextStyle,
          statusLabel,
          props.childApprovals,
          props.doneTaskIds,
          props.savedTasks,
          savedTaskTailRowIds,
          props.tasksLoaded,
          props.canAddTask,
          props.canOperateTasks,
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
              return (
                <UserBubble
                  environmentId={props.environmentId}
                  text={item.text}
                  attachments={item.attachments}
                  intent={item.intent}
                  maxWidth={frameWidth}
                  onPressPreview={setPreview}
                />
              );

            case "pending":
              return (
                <View className="items-end gap-1.5 py-2">
                  <AssistantMessageAttachments
                    environmentId={props.environmentId}
                    attachments={item.attachments}
                    previewUrls={item.previewUrls}
                    maxWidth={frameWidth}
                    onPressPreview={setPreview}
                  />
                  {item.text.length > 0 ? (
                    <View className="max-w-[85%] rounded-[20px] bg-user-bubble px-3.5 py-2.5">
                      <Text className="text-base text-user-bubble-foreground-muted">
                        {item.text}
                      </Text>
                    </View>
                  ) : null}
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
                item.text.trim().length > 0;
              const linkedTasks = manualTasksByMessageId.get(item.id) ?? [];
              // Each message is its own card, so consecutive messages never read as one.
              return (
                <View className="gap-3 py-2">
                  {item.text ? (
                    <View className="relative overflow-hidden rounded-[24px] bg-grouped-card px-4 py-3.5">
                      {showAddTask ? (
                        <View className="absolute top-2.5 right-2.5 z-10">
                          <Menu
                            accessible
                            accessibilityRole="button"
                            accessibilityLabel={gt("Message actions")}
                            actions={[
                              { id: "add-task", title: gt("Add as task"), image: "plus.circle" },
                            ]}
                            onPressAction={({ nativeEvent }) => {
                              if (nativeEvent.event === "add-task") {
                                props.onAddTaskFromMessage(item.id, item.text);
                              }
                            }}
                          >
                            <View className="h-7 w-7 items-center justify-center rounded-full opacity-60">
                              <SymbolView
                                name="ellipsis"
                                size={15}
                                tintColorClassName="accent-icon-muted"
                              />
                            </View>
                          </Menu>
                        </View>
                      ) : null}
                      <View className={showAddTask ? "pr-7" : undefined}>
                        <MarkdownImageAvailableWidthContext value={markdownWidth}>
                          <SelectableMarkdownText
                            markdown={item.text}
                            writingDirection={markdownProseDirection(item.text)}
                            textStyle={styles.nativeTextStyle}
                            tableHorizontalOverflow={CARD_PADDING}
                            renderImage={renderImage}
                            resolveImageSource={resolveImageSource}
                            onLinkPress={handleLinkPress}
                          />
                        </MarkdownImageAvailableWidthContext>
                      </View>
                    </View>
                  ) : null}
                  {linkedTasks.length > 0 ? (
                    <View className="gap-2">
                      {linkedTasks.map((linked) => (
                        <AssistantDuetTaskRow
                          key={linked.id}
                          variant="card"
                          task={linked}
                          canOperate={props.canOperateTasks}
                          onOpen={(task) =>
                            props.onOpenTask({ kind: "task", taskId: task.id, title: task.title })
                          }
                          onStart={props.onStartTask}
                          onSetDone={props.onSetTaskDone}
                          onDelete={props.onDeleteTask}
                        />
                      ))}
                      {savedTaskTailRowIds.has(item.id) ? (
                        <ViewAllTasksButton
                          label={gt("View all tasks")}
                          onPress={props.onShowTasks}
                        />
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
              if (live?.status === "dismissed" || (props.tasksLoaded && !live)) return null;
              const showViewAllTasks = savedTaskTailRowIds.has(item.id);
              return (
                <View className="gap-2 py-1.5">
                  {live ? (
                    <AssistantDuetTaskRow
                      variant="card"
                      task={live}
                      canOperate={props.canOperateTasks}
                      onOpen={(task) =>
                        props.onOpenTask({ kind: "task", taskId: task.id, title: task.title })
                      }
                      onStart={props.onStartTask}
                      onSetDone={props.onSetTaskDone}
                      onDelete={props.onDeleteTask}
                    />
                  ) : (
                    <View className="flex-row items-center gap-3 rounded-2xl border border-border/70 bg-grouped-card px-3.5 py-2.5">
                      <View className="w-6 items-center justify-center">
                        <SymbolView
                          name="circle.dashed"
                          size={20}
                          tintColorClassName="accent-icon-muted"
                        />
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityHint={gt("Opens the task")}
                        onPress={() =>
                          props.onOpenTask({ kind: "task", taskId: item.taskId, title: item.title })
                        }
                        className="min-w-0 flex-1 gap-0.5 active:opacity-60"
                      >
                        <Text
                          numberOfLines={1}
                          className="text-[15.5px] leading-5 font-t3-semibold text-foreground"
                        >
                          {item.title}
                        </Text>
                        <Text
                          numberOfLines={1}
                          className="text-[13.5px] leading-5 text-foreground-muted"
                        >
                          {gt("Suggested", { $context: "task status, proposed by the Assistant" })}
                        </Text>
                      </Pressable>
                      <View className="h-9 items-center justify-center rounded-full border border-border/80 bg-card px-4 opacity-45">
                        <Text className="text-sm font-t3-semibold text-foreground">
                          {gt("Start")}
                        </Text>
                      </View>
                    </View>
                  )}
                  {showViewAllTasks ? (
                    <ViewAllTasksButton label={gt("View all tasks")} onPress={props.onShowTasks} />
                  ) : null}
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
});

function ViewAllTasksButton(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      className="mt-0.5 self-start flex-row items-center gap-1.5 rounded-full border border-border/80 bg-card px-3.5 py-2 active:opacity-70"
    >
      <SymbolView name="checklist" size={14} tintColorClassName="accent-foreground" />
      <Text numberOfLines={1} className="text-sm font-t3-medium text-foreground">
        {props.label}
      </Text>
      <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}
