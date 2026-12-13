import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2Subagent,
  ProviderApprovalDecision,
  RuntimeRequestId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import {
  splitAssistantBriefing,
  type AssistantBriefing,
  type AssistantBriefingSuggestion,
} from "@t3tools/shared/assistantBriefing";
import { routinePresetFromPrompt } from "@t3tools/shared/assistantRoutines";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { htmlRenderFromToolItem, sentMessageFromToolItem } from "@t3tools/shared/toolOutput";
import { useGT } from "gt-react-native";
import { type ComponentPropsWithRef, type RefObject, useMemo, useState } from "react";
import { type LayoutChangeEvent, Platform, View, useWindowDimensions } from "react-native";
import Animated, { type SharedValue } from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ThreadHtmlRender } from "../threads/HtmlRenderWebView";
import { ShimmeringWorkContent } from "../threads/thread-work-log";
import { AssistantBriefingCard } from "./AssistantBriefingCard";
import { AssistantTaskCard, type AssistantSubagent } from "./AssistantTaskCard";

type FeedRow =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly text: string;
      readonly routineLabel: string | null;
      readonly routineIcon: "sun.max" | "bell.badge" | "calendar.badge.clock" | null;
      readonly queued?: boolean;
    }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly text: string;
      readonly briefing: AssistantBriefing | null;
      readonly streaming: boolean;
    }
  | {
      readonly kind: "task";
      readonly id: string;
      readonly subagent: AssistantSubagent;
      readonly childApproval: ChildThreadApproval | null;
    }
  | {
      readonly kind: "html";
      readonly id: string;
      readonly render: HtmlRenderReference;
    }
  | {
      readonly kind: "status";
      readonly id: string;
      readonly label: string;
    };

const FOLLOW_END = { animated: false, on: { dataChange: true, itemLayout: true, layout: true } };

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

/**
 * Duet-style live streaming conversation feed for the persistent Assistant thread.
 * Uses KeyboardAwareLegendList with UI-thread contentInset syncing so opening/closing the
 * keyboard never resizes the list or causes scroll bounce.
 */
export function AssistantFeed(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly childApprovals: ReadonlyArray<ChildThreadApproval>;
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  readonly busy: boolean;
  readonly listKey: string;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly freeze: SharedValue<boolean>;
  readonly sendingWithKeyboard: boolean;
  readonly onOpenThread: (ref: ScopedThreadRef) => void;
  readonly onStartSuggestion: (suggestion: AssistantBriefingSuggestion) => void;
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

  const { listRef, contentInsetEndAdjustment } = props;
  const attachList = (list: LegendListRef | null) => {
    listRef.current = list;
    const bottom = contentInsetEndAdjustment.get();
    if (list && bottom > 0) list.reportContentInset({ bottom });
  };

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    setViewportSize((current) =>
      Math.abs(current.width - nextWidth) <= 1 && Math.abs(current.height - nextHeight) <= 1
        ? current
        : { width: nextWidth, height: nextHeight },
    );
  };

  const rows = useMemo<FeedRow[]>(() => {
    const subagentById = new Map(props.subagents.map((s) => [s.id, s] as const));
    const approvalByChildKey = new Map<string, ChildThreadApproval>();
    for (const entry of props.childApprovals) {
      approvalByChildKey.set(
        scopedThreadKey(entry.thread.environmentId, entry.thread.threadId),
        entry,
      );
    }

    const result: FeedRow[] = [];
    const seenMessageIds = new Set<string>();
    const seenSubagentIds = new Set<string>();

    for (const projected of props.items) {
      if (projected.visibility === "synthetic") continue;
      const item = projected.item;

      if (item.type === "user_message") {
        // Hide internal delegation-completion wakeups or compaction triggers from the user stream.
        if (
          item.senderThreadId ||
          item.linkedSender ||
          item.idleCompaction ||
          item.workflowScript
        ) {
          continue;
        }
        seenMessageIds.add(item.messageId);
        const text = item.text.trim();
        const preset = routinePresetFromPrompt(text);
        if (preset) {
          result.push({
            kind: "user",
            id: item.id,
            text: "",
            routineLabel:
              preset.id === "morning_brief" ? gt("Morning briefing") : gt("Periodic check-in"),
            routineIcon: preset.id === "morning_brief" ? "sun.max" : "bell.badge",
          });
        } else if (item.scheduledTaskId) {
          result.push({
            kind: "user",
            id: item.id,
            text: "",
            routineLabel: gt("Scheduled check-in"),
            routineIcon: "calendar.badge.clock",
          });
        } else if (text.length > 0 || item.attachments.length > 0) {
          const fallback = item.attachments.map((file) => file.name).join("\n");
          result.push({
            kind: "user",
            id: item.id,
            text: text || fallback,
            routineLabel: null,
            routineIcon: null,
          });
        }
        continue;
      }

      if (item.type === "assistant_message") {
        if (item.phase === "commentary") continue;
        const { text, briefing } = splitAssistantBriefing(item.text.trim());
        if (!text && !briefing) continue;
        result.push({
          kind: "assistant",
          id: item.id,
          text,
          briefing,
          streaming: item.streaming === true,
        });
        continue;
      }

      if (item.type === "subagent") {
        const live = subagentById.get(item.subagentId);
        const merged: AssistantSubagent = {
          id: item.subagentId,
          threadId: item.threadId,
          childThreadId: live?.childThreadId ?? item.childThreadId,
          model: live?.model ?? null,
          modelSelection: live?.modelSelection,
          driver: live?.driver ?? item.driver,
          providerInstanceId: live?.providerInstanceId ?? item.providerInstanceId,
          title: live?.title ?? item.title,
          prompt: live?.prompt ?? item.prompt,
          status: live?.status ?? item.status,
          progress: live?.progress ?? item.progress,
          result: live?.result ?? item.result,
          startedAt: live?.startedAt ?? item.startedAt,
          completedAt: live?.completedAt ?? item.completedAt,
          remoteChild: live?.remoteChild ?? item.remoteChild,
        };
        seenSubagentIds.add(merged.id);
        const childKey = merged.remoteChild
          ? scopedThreadKey(merged.remoteChild.environmentId, merged.remoteChild.threadId)
          : merged.childThreadId
            ? scopedThreadKey(props.environmentId, merged.childThreadId)
            : null;
        result.push({
          kind: "task",
          id: item.id,
          subagent: merged,
          childApproval: childKey ? (approvalByChildKey.get(childKey) ?? null) : null,
        });
        continue;
      }

      if (item.type === "dynamic_tool") {
        const sent = sentMessageFromToolItem(item);
        if (sent && sent.trim().length > 0) {
          result.push({
            kind: "assistant",
            id: `${item.id}:sent`,
            text: sent.trim(),
            briefing: null,
            streaming: false,
          });
        }
        const render = htmlRenderFromToolItem(item);
        if (render) {
          result.push({
            kind: "html",
            id: `${item.id}:html`,
            render,
          });
        }
      }
    }

    // Include any live subagents not yet mirrored into visibleTurnItems.
    for (const subagent of props.subagents) {
      if (seenSubagentIds.has(subagent.id)) continue;
      const childKey = subagent.remoteChild
        ? scopedThreadKey(subagent.remoteChild.environmentId, subagent.remoteChild.threadId)
        : subagent.childThreadId
          ? scopedThreadKey(props.environmentId, subagent.childThreadId)
          : null;
      result.push({
        kind: "task",
        id: `subagent:${subagent.id}`,
        subagent,
        childApproval: childKey ? (approvalByChildKey.get(childKey) ?? null) : null,
      });
    }

    // Show optimistic messages immediately while the server accepts them.
    for (const queued of props.queuedMessages) {
      if (seenMessageIds.has(queued.messageId)) continue;
      const text = queued.text.trim() || queued.attachments.map((file) => file.name).join("\n");
      if (!text) continue;
      result.push({
        kind: "user",
        id: `queued:${queued.messageId}`,
        text,
        routineLabel: null,
        routineIcon: null,
        queued: true,
      });
    }

    const lastRow = result.at(-1);
    const alreadyStreamingText = lastRow?.kind === "assistant" && lastRow.streaming;
    if (props.busy && !alreadyStreamingText) {
      result.push({
        kind: "status",
        id: "assistant-live-status",
        label: liveActivityLabel(props.items, gt),
      });
    }

    return result;
  }, [
    props.items,
    props.subagents,
    props.childApprovals,
    props.queuedMessages,
    props.busy,
    props.environmentId,
    gt,
  ]);

  const frameWidth = Math.max(240, (viewportSize.width > 0 ? viewportSize.width : width) - 32);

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
        scrollIndicatorInsets={{ top: 0, bottom: 0 }}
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
        {...(viewportSize.height > 0 && viewportSize.width > 0
          ? { estimatedListSize: viewportSize }
          : {})}
        contentContainerStyle={{ paddingTop: 8, paddingHorizontal: 16 }}
        estimatedItemSize={110}
        initialScrollAtEnd
        alignItemsAtEnd
        data={rows}
        extraData={[styles.nativeTextStyle, props.busy, props.childApprovals]}
        keyExtractor={(row) => row.id}
        getItemType={(row) => row.kind}
        renderItem={({ item }) => {
          switch (item.kind) {
            case "user":
              if (item.routineLabel) {
                return (
                  <View className="items-center py-2">
                    <View className="flex-row items-center gap-1.5 rounded-full border border-border/70 bg-card px-3 py-1">
                      {item.routineIcon ? (
                        <SymbolView
                          name={item.routineIcon}
                          size={12}
                          tintColorClassName="accent-icon-muted"
                        />
                      ) : null}
                      <Text className="text-xs font-t3-medium text-foreground-muted">
                        {item.routineLabel}
                      </Text>
                    </View>
                  </View>
                );
              }
              return (
                <View className="py-2">
                  <View className="max-w-[85%] self-end rounded-[20px] bg-user-bubble px-3.5 py-2.5">
                    <Text selectable className="text-base text-user-bubble-foreground">
                      {item.text}
                    </Text>
                  </View>
                </View>
              );

            case "assistant":
              // Each message is its own card, so consecutive messages never read as one.
              return (
                <View className="gap-3 py-2">
                  {item.text ? (
                    <View className="rounded-[20px] border border-border/70 bg-card px-3.5 py-3">
                      <SelectableMarkdownText
                        markdown={item.text}
                        writingDirection={markdownProseDirection(item.text)}
                        textStyle={styles.nativeTextStyle}
                        onLinkPress={(href) => {
                          if (/^https?:\/\//i.test(href)) {
                            void tryOpenExternalUrl(href, "markdown-link");
                          }
                        }}
                      />
                    </View>
                  ) : null}
                  {item.briefing ? (
                    <AssistantBriefingCard
                      briefing={item.briefing}
                      onStart={props.onStartSuggestion}
                    />
                  ) : null}
                </View>
              );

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
                  accessibilityLabel={item.label}
                  className="min-h-8 flex-row items-center py-1"
                >
                  <ShimmeringWorkContent
                    icon="brain"
                    iconSubtleColor="transparent"
                    label={item.label}
                    showIcon={false}
                  />
                </View>
              );
          }
        }}
      />
    </View>
  );
}
