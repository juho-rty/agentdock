import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { AssistantBriefing } from "@t3tools/shared/assistantBriefing";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import {
  Alert,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  View,
  useWindowDimensions,
} from "react-native";
import {
  KeyboardController,
  KeyboardStickyView,
  useKeyboardState,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { COMPOSER_BOTTOM_GUTTER, useComposerBottomInset } from "../../components/ComposerSurface";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useHardwareBack } from "../../lib/backHandler";
import { cn } from "../../lib/cn";
import { relativeTime } from "../../lib/time";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { ThreadComposer } from "../threads/ThreadComposer";
import { AssistantApprovalCard, AssistantQuestionCard } from "./AssistantApprovalCard";
import { AssistantAvatar } from "./AssistantAvatar";
import {
  AssistantBottomBar,
  AssistantBriefingCard,
  AssistantDisclaimer,
  useAssistantGreeting,
} from "./AssistantBriefingCard";
import { AssistantFeed } from "./AssistantFeed";
import { AssistantTasksView } from "./AssistantTasksView";
import { usePersistentAssistant } from "./usePersistentAssistant";

type Model = ReturnType<typeof usePersistentAssistant>;

/** Breathing room between the last message row and the floating composer overlay. */
const FEED_END_GAP = 12;
/** Compact composer pill height before its first layout measurement arrives. */
const ESTIMATED_COMPOSER_PILL_HEIGHT = 56;
/** Local SQLite thread cache reads finish well within this, avoiding a spinner flash. */
const HYDRATION_SPINNER_DELAY_MS = 400;
/** The Assistant's own tab bar and the gap above it, where no workspace tab bar sits beneath. */
const BOTTOM_BAR_CLEARANCE = 52 + 10;

export function AssistantWorkspaceScreen() {
  return <Assistant workspace />;
}

export function AssistantScreen({
  route,
}: StaticScreenProps<{ readonly source?: ScopedThreadRef }>) {
  return <Assistant workspace={false} source={route.params.source} />;
}

function Assistant({
  workspace,
  source,
}: {
  readonly workspace: boolean;
  readonly source?: ScopedThreadRef | undefined;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const tabs = useWorkspaceTabs();
  const bar = useBarOverlap();
  const insets = useSafeAreaInsets();
  const composerInset = useComposerBottomInset();
  const state = usePersistentAssistant(workspace, source);
  const isHistory = state.view === "history";
  // Resting tab-bar clearance stays constant while the keyboard animates so the composer and
  // chat feed never double-shift or bounce when the keyboard opens or closes.
  const restingTabClearance = workspace
    ? (tabs?.restingBottomClearance ?? tabs?.bottomClearance ?? 0)
    : 0;
  // Like the reference phone layout, the Assistant brings its own tab bar where the workspace's
  // isn't beneath it; it stays put under the keyboard, as a tab bar does.
  const showBottomBar = restingTabClearance === 0;
  const bottomBarOffset = Math.max(10, insets.bottom);
  const bottomClearance = showBottomBar
    ? bottomBarOffset + BOTTOM_BAR_CLEARANCE
    : restingTabClearance;
  const restingBottom = Math.max(10, insets.bottom, bottomClearance);
  const composerBottomInset = Math.max(composerInset, bottomClearance - COMPOSER_BOTTOM_GUTTER);
  const openComputers = () => void navigation.navigate("Connections");

  useHardwareBack(state.view !== "chat", () => {
    if (workspace && tabs && !tabs.isTabActive("assistant")) return false;
    state.setView("chat");
    return true;
  });

  const openHistory: AppBarAction = {
    icon: "line.3.horizontal",
    accessibilityLabel: gt("Assistant conversations"),
    onPress: () => {
      state.collapseComposer();
      state.setView("history");
    },
    disabled: !state.environmentId,
  };
  // One shared capsule on iOS, as the reference's pill of two buttons.
  const pillButtons: AppBarAction[] = [
    {
      icon: "square.grid.2x2",
      accessibilityLabel: gt("Tasks and routines"),
      selected: state.view === "tasks",
      separateBackground: false,
      onPress: () => {
        state.collapseComposer();
        state.setView(state.view === "tasks" ? "chat" : "tasks");
      },
      disabled: !state.environmentId,
    },
    {
      icon: "square.and.pencil",
      accessibilityLabel: gt("New conversation"),
      separateBackground: false,
      onPress: () => state.selectConversation(null),
      disabled: !state.environmentId,
    },
  ];
  // iOS lays out trailing bar items from the edge inward.
  const pillActions = Platform.OS === "ios" ? [...pillButtons].reverse() : pillButtons;

  const menus: AppBarMenu[] = isHistory
    ? [
        {
          title: gt("Assistant computer"),
          icon: "laptopcomputer",
          items: [
            ...state.hosts.map((host) => ({
              id: host.environmentId,
              title: host.environmentLabel,
              selected: host.environmentId === state.environmentId,
              onPress: () => state.selectHost(host.environmentId),
            })),
            { id: "manage-computers", title: gt("Manage computers"), onPress: openComputers },
          ],
        },
      ]
    : [];

  const header = {
    title: isHistory ? gt("Conversations") : gt("Assistant"),
    ...(menus.length > 0 ? { menus } : {}),
  };

  const working = state.activeThreadBusy;
  const attention = state.attentionCount > 0;
  // The Assistant's face, centred in the bar, shows whether it is working.
  const titleContent = !isHistory ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={working ? gt("Assistant is working") : gt("Assistant")}
      onPress={() => state.setView("chat")}
      className={cn(
        "size-10 items-center justify-center rounded-full border bg-card",
        working ? "border-primary" : "border-border/80",
      )}
    >
      <AssistantAvatar size={28} />
      {working || attention ? (
        <View
          className={cn(
            "absolute right-0 bottom-0 size-3 rounded-full border-2 border-card",
            attention ? "bg-warning-foreground" : "bg-primary",
          )}
        />
      ) : null}
    </Pressable>
  ) : undefined;

  return (
    <View className={workspace ? "flex-1 bg-thread-canvas" : "flex-1 bg-sheet"} collapsable={false}>
      {workspace ? (
        <AppBar
          {...header}
          {...(titleContent ? { titleContent, leadingAction: openHistory } : {})}
          actions={isHistory ? [] : pillActions}
          optionsVersion={[state.view, state.environmentId, state.hosts.length, working, attention]}
          {...(isHistory
            ? {
                onBack: () => state.setView("chat"),
                guardBack: true,
                backInSplitView: { accessibilityLabel: gt("Back"), icon: "chevron.left" },
              }
            : {})}
        />
      ) : (
        <SheetHeader
          {...header}
          actions={isHistory ? [] : [openHistory, ...pillActions]}
          onClose={isHistory ? () => state.setView("chat") : () => navigation.goBack()}
        />
      )}

      <ScreenContent surface={workspace ? "canvas" : "sheet"}>
        <View
          className="min-h-0 flex-1"
          style={{
            paddingTop: bar + 4,
            paddingBottom: isHistory ? restingBottom : 0,
          }}
        >
          {state.error && !isHistory ? (
            <Pressable onPress={state.clearError} className="px-4 py-1.5">
              <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
                {state.error}
              </Text>
            </Pressable>
          ) : state.statusNotice && !isHistory ? (
            <Text className="px-4 py-1.5 text-sm text-foreground-muted">{state.statusNotice}</Text>
          ) : null}

          {isHistory ? (
            <ConversationHistory state={state} />
          ) : state.view === "tasks" ? (
            <AssistantTasksView
              environmentId={state.environmentId}
              bottomInset={restingBottom}
              canOperate={state.canOperate}
              pendingApprovals={state.pendingApprovals}
              respondingApprovalId={state.respondingApprovalId}
              onRespondApproval={state.respondToApproval}
              tasks={state.tasks}
              onOpenThread={state.openThread}
              onRespondChildApproval={state.respondToChildApproval}
              onStopTask={(ref) => void state.stopTask(ref)}
              routines={state.routines}
              routineBusyId={state.routineBusyId}
              onTogglePresetRoutine={(id, enabled) => void state.togglePresetRoutine(id, enabled)}
              onToggleRoutine={(task, enabled) => void state.toggleRoutine(task, enabled)}
              onRunRoutineNow={(task) => void state.runRoutineNow(task)}
              onDeleteRoutine={(task) => void state.deleteRoutine(task)}
            />
          ) : (
            <AssistantChatPane state={state} bottomInset={composerBottomInset} />
          )}
        </View>
      </ScreenContent>
      {showBottomBar ? (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", left: 16, right: 16, bottom: bottomBarOffset }}
        >
          <AssistantBottomBar
            view={state.view}
            ready={state.environmentId !== null}
            onChat={() => state.setView("chat")}
            onTasks={() => {
              state.collapseComposer();
              state.setView("tasks");
            }}
            onCompose={() => state.selectConversation(null)}
            onComputers={openComputers}
          />
        </View>
      ) : null}
    </View>
  );
}

function AssistantChatPane({
  state,
  bottomInset,
}: {
  readonly state: Model;
  readonly bottomInset: number;
}) {
  const gt = useGT();
  const reduceMotion = useReducedMotion();
  const windowHeight = useWindowDimensions().height;
  const listRef = useRef<LegendListRef | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [paneHeight, setPaneHeight] = useState<number>(windowHeight);
  const [sendingWithKeyboard, setSendingWithKeyboard] = useState(false);
  const isKeyboardVisible = useKeyboardState((k) => k.isVisible);
  if (sendingWithKeyboard && !isKeyboardVisible) setSendingWithKeyboard(false);

  const estimatedOverlayHeight =
    (state.environmentId
      ? ESTIMATED_COMPOSER_PILL_HEIGHT + bottomInset + COMPOSER_BOTTOM_GUTTER
      : 0) + FEED_END_GAP;
  const contentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });
  const { height: keyboardTranslation } = useReanimatedKeyboardAnimation();

  const handlePaneLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.height);
    if (next > 0) setPaneHeight((current) => (Math.abs(current - next) <= 1 ? current : next));
  };

  const handleOverlayLayout = (event: LayoutChangeEvent) => {
    contentInsetEndAdjustment.set(event.nativeEvent.layout.height + FEED_END_GAP);
  };

  const emptyStateBottomStyle = useAnimatedStyle(() => ({
    paddingBottom:
      contentInsetEndAdjustment.value + Math.max(0, -keyboardTranslation.value - bottomInset),
  }));

  const approvalPanelStyle = useAnimatedStyle(() => {
    const keyboardLift = Math.max(0, -keyboardTranslation.value - bottomInset);
    const available = paneHeight - keyboardLift - bottomInset - ESTIMATED_COMPOSER_PILL_HEIGHT - 48;
    return {
      maxHeight: Math.max(120, Math.min(340, available)),
    };
  });

  const handleSendFromComposer = async (action?: unknown, stillSendable?: () => boolean) => {
    const keyboardWasOpen = KeyboardController.isVisible();
    if (keyboardWasOpen) setSendingWithKeyboard(true);
    const messageId = await state.sendFromComposer(action, stillSendable);
    if (messageId === null) {
      if (keyboardWasOpen) setSendingWithKeyboard(false);
      return null;
    }
    if (keyboardWasOpen) {
      // Wait one frame for the optimistic user message to commit before smoothly closing
      // the keyboard and resting at the end without scroll bounce.
      requestAnimationFrame(() => {
        void KeyboardController.dismiss()
          .then(() => scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false }))
          .catch(() => {
            freeze.set(false);
          });
      });
    } else {
      state.blurComposer();
    }
    return messageId;
  };

  const hasConversation =
    state.activeThreadId !== null &&
    (state.visibleTurnItems.length > 0 ||
      state.activeQueuedMessages.length > 0 ||
      state.activeThreadBusy);
  const showHydratingIndicator =
    useDelayedStatus(
      `assistant:hydrating:${state.activeThreadId ?? "none"}`,
      state.isHydratingActiveThread ? "loading" : null,
      HYDRATION_SPINNER_DELAY_MS,
    ) !== null;
  const activeApproval = state.pendingApprovals[0] ?? null;
  const activeQuestion = state.pendingUserInputs[0] ?? null;
  // Read once per mount: the greeting follows the time of day the pane opened at.
  const [now] = useState(() => new Date());
  const greeting = useAssistantGreeting(state.briefing?.name ?? null, now);
  const startBriefing: AssistantBriefing = state.briefing ?? {
    name: null,
    summary: gt(
      "Your briefing appears here after the Assistant's morning check-in. Until then, start with one of these.",
    ),
    suggestions: [
      {
        kind: "task",
        title: gt("Today's briefing"),
        detail: gt(
          "I'll check pending approvals, active threads and urgent mail, and lead with what needs you.",
        ),
        prompt: gt("Give me today's briefing: pending approvals, active threads, and urgent mail."),
      },
      {
        kind: "research",
        title: gt("Needs my attention"),
        detail: gt(
          "I'll look for approvals, questions and stuck tasks waiting on you across your computers.",
        ),
        prompt: gt("What needs my attention or decision right now?"),
      },
      {
        kind: "mail",
        title: gt("Recent mail"),
        detail: gt(
          "I'll summarize your recent important emails and point out anything that needs a reply.",
        ),
        prompt: gt(
          "Summarize my recent important emails and highlight anything that needs a reply.",
        ),
      },
    ],
  };

  return (
    <View className="min-h-0 flex-1" onLayout={handlePaneLayout}>
      <View
        className="min-h-0 flex-1"
        onTouchStart={(event) => {
          touchStart.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
        }}
        onTouchMove={(event) => {
          const start = touchStart.current;
          if (
            start &&
            Math.hypot(event.nativeEvent.pageX - start.x, event.nativeEvent.pageY - start.y) > 8
          ) {
            touchStart.current = null;
          }
        }}
        onTouchEnd={() => {
          if (touchStart.current) state.blurComposer();
          touchStart.current = null;
        }}
        onTouchCancel={() => {
          touchStart.current = null;
        }}
      >
        {hasConversation && state.environmentId && state.activeThreadId ? (
          <AssistantFeed
            environmentId={state.environmentId}
            threadId={state.activeThreadId}
            items={state.visibleTurnItems}
            subagents={state.subagents}
            childApprovals={state.childApprovals}
            queuedMessages={state.activeQueuedMessages}
            busy={state.activeThreadBusy}
            listKey={`${state.environmentId}:${state.activeThreadId}`}
            listRef={listRef}
            contentInsetEndAdjustment={contentInsetEndAdjustment}
            keyboardOffset={bottomInset}
            freeze={freeze}
            sendingWithKeyboard={sendingWithKeyboard}
            onOpenThread={state.openThread}
            onStartSuggestion={(suggestion) => state.sendPrompt(suggestion.prompt)}
            onRespondChildApproval={state.respondToChildApproval}
          />
        ) : state.isHydratingActiveThread ? (
          <Animated.View
            className="flex-1 items-center justify-center gap-2 px-8"
            style={emptyStateBottomStyle}
          >
            {showHydratingIndicator ? (
              state.hostConnectionState === "offline" ||
              state.hostConnectionState === "error" ||
              state.hostConnectionState === "unsupported" ? (
                <>
                  <Text className="text-center text-base font-t3-semibold text-foreground">
                    {gt("Messages not cached")}
                  </Text>
                  <Text className="text-center text-sm text-foreground-muted">
                    {gt("Reconnect this environment to load the conversation.")}
                  </Text>
                </>
              ) : (
                <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
              )
            ) : null}
          </Animated.View>
        ) : (
          <Animated.View className="flex-1" style={emptyStateBottomStyle}>
            <NativeScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerClassName="gap-3 px-4 pt-2 pb-4"
            >
              {state.about ? (
                <View className="max-w-full flex-row items-center gap-1.5 self-start rounded-full border border-border bg-card px-3.5 py-1.5">
                  <SymbolView name="text.bubble" size={13} tintColorClassName="accent-icon-muted" />
                  <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
                    {state.about}
                  </Text>
                </View>
              ) : null}
              <AssistantBriefingCard
                briefing={startBriefing}
                greeting={greeting}
                now={now}
                disabled={!state.canSend}
                onStart={(suggestion) => state.sendPrompt(suggestion.prompt)}
              />
              <AssistantDisclaimer />
            </NativeScrollView>
          </Animated.View>
        )}
      </View>

      {state.environmentId ? (
        <KeyboardStickyView
          pointerEvents="box-none"
          style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}
          offset={{ closed: 0, opened: bottomInset }}
        >
          <View
            pointerEvents="box-none"
            style={{ position: "absolute", bottom: 0, left: 0, right: 0 }}
            onLayout={handleOverlayLayout}
          >
            {activeApproval || activeQuestion ? (
              <Animated.View style={approvalPanelStyle} className="px-4 pb-2">
                <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
                  <View className="gap-2">
                    {activeApproval ? (
                      <AssistantApprovalCard
                        canOperateThread={state.canOperate}
                        approval={activeApproval}
                        respondingApprovalId={state.respondingApprovalId}
                        onRespond={state.respondToApproval}
                      />
                    ) : null}
                    {activeQuestion ? (
                      <AssistantQuestionCard
                        canOperateThread={state.canOperate}
                        pendingUserInput={activeQuestion}
                        submitting={state.respondingUserInputId === activeQuestion.requestId}
                        onSubmit={state.respondToUserInput}
                        onDismiss={state.dismissUserInput}
                      />
                    ) : null}
                  </View>
                </ScrollView>
              </Animated.View>
            ) : null}

            <ThreadComposer
              selectedThread={null}
              draftKey={state.draftKey}
              editorRef={state.editorRef}
              environmentId={state.environmentId}
              environmentLabel={null}
              serverConfig={state.config}
              connectionState={state.hostConnectionState}
              canOperateThread={state.canSend}
              placeholder={activeApproval ? gt("Reply to revise or decline…") : gt("Ask Assistant")}
              bottomInset={bottomInset}
              interactionLocked={!state.canSend}
              hasCompactableConversation={false}
              queueCount={state.activeQueuedMessages.length}
              activeThreadBusy={state.activeThreadBusy}
              redirectsApproval={activeApproval !== null}
              canStopThread={
                state.canOperate && state.activeThreadBusy && state.activeThreadRef !== null
              }
              projectCwd={null}
              followUpBehavior={activeApproval !== null ? "steer" : "queue"}
              canSteerActiveTurn={activeApproval !== null}
              hidden={false}
              canSwitchProvider={false}
              onChangeDraftMessage={state.setText}
              {...state.attachmentActions}
              onRemoveDraftImage={state.removeAttachment}
              onSendMessage={handleSendFromComposer}
              onStopThread={() => void state.stopAssistant()}
              onResumeQueue={null}
              onShowUsageLimits={() => {}}
            />
          </View>
        </KeyboardStickyView>
      ) : null}
    </View>
  );
}

function ConversationHistory({ state }: { readonly state: Model }) {
  const gt = useGT();
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      className="flex-1 px-4"
      estimatedItemSize={74}
      data={state.assistantThreads}
      keyExtractor={(item) => item.id}
      ListEmptyComponent={
        <Text className="py-8 text-center text-foreground-muted">{gt("No conversations yet")}</Text>
      }
      renderItem={({ item }) => {
        const active = item.id === state.activeThreadId;
        return (
          <View className="flex-row items-center gap-2 border-b border-border">
            <Pressable
              className="flex-1 gap-1 py-3"
              accessibilityRole="button"
              onPress={() => state.selectConversation(item.id)}
            >
              <View className="flex-row items-center gap-2">
                <Text
                  className={cn("flex-1 font-t3-medium", active && "text-primary")}
                  numberOfLines={2}
                >
                  {item.title}
                </Text>
              </View>
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {relativeTime(item.updatedAt)}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Delete conversation")}
              className="size-11 items-center justify-center"
              onPress={() => {
                Alert.alert(gt("Delete conversation"), item.title.slice(0, 100), [
                  { text: gt("Cancel"), style: "cancel" },
                  {
                    text: gt("Delete"),
                    style: "destructive",
                    onPress: () => void state.deleteConversation(item.id),
                  },
                ]);
              }}
            >
              <SymbolView name="trash" size={16} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </View>
        );
      }}
    />
  );
}
