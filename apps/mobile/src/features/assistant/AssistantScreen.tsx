import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AssistantTaskResource, ScopedThreadRef } from "@t3tools/contracts";
import type { AssistantBriefing } from "@t3tools/shared/assistantBriefing";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useRef, useState } from "react";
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
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { relativeTime } from "../../lib/time";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { fileRoutePathSegments } from "../files/filePath";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { ThreadComposer } from "../threads/ThreadComposer";
import { AssistantApprovalCard, AssistantQuestionCard } from "./AssistantApprovalCard";
import { AssistantAvatar } from "./AssistantAvatar";
import { AssistantBriefingCard } from "./AssistantBriefingCard";
import {
  AssistantMicButton,
  AssistantViewToggle,
  AssistantVoiceBar,
} from "./AssistantComposerControls";
import { AssistantFeed } from "./AssistantFeed";
import { AssistantInlineBar } from "./AssistantInlineBar";
import { AssistantTaskDetailView, confirmDeleteAssistantTask } from "./AssistantTaskDetailView";
import { AssistantTasksView } from "./AssistantTasksView";
import { useAssistantVoice } from "./useAssistantVoice";
import { usePersistentAssistant } from "./usePersistentAssistant";

type Model = ReturnType<typeof usePersistentAssistant>;

interface AssistantHeader {
  readonly title: string;
  readonly titleContent: ReactNode;
  readonly leading: AppBarAction | null;
  readonly trailing: ReadonlyArray<AppBarAction>;
  readonly deleteTask: (() => void) | null;
  readonly back: (() => void) | null;
}

/** Breathing room between the last message row and the floating composer overlay. */
const FEED_END_GAP = 12;
/** Compact composer pill height before its first layout measurement arrives. */
const ESTIMATED_COMPOSER_PILL_HEIGHT = 56;
/** Local SQLite thread cache reads finish well within this, avoiding a spinner flash. */
const HYDRATION_SPINNER_DELAY_MS = 400;
/** Keeps the start screen's greeting clear of the floating notice. */
const NOTICE_CLEARANCE = 44;

export function AssistantWorkspaceScreen() {
  return <Assistant workspace />;
}

export function AssistantScreen({
  route,
}: StaticScreenProps<{ readonly source?: ScopedThreadRef }>) {
  return <Assistant workspace={false} source={route.params.source} />;
}

// iOS lays out trailing bar items from the edge inward.
function inBarOrder(actions: ReadonlyArray<AppBarAction>): AppBarAction[] {
  return Platform.OS === "ios" ? [...actions].reverse() : [...actions];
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
  // Resting tab-bar clearance stays constant while the keyboard animates so the composer and
  // chat feed never double-shift or bounce when the keyboard opens or closes.
  const restingTabClearance = workspace
    ? (tabs?.restingBottomClearance ?? tabs?.bottomClearance ?? 0)
    : 0;
  const restingBottom = Math.max(10, insets.bottom, restingTabClearance);
  const composerBottomInset = Math.max(composerInset, restingTabClearance - COMPOSER_BOTTOM_GUTTER);
  const { view } = state;
  const detail = view === "task" ? state.taskDetail : null;
  const ready = state.environmentId !== null;

  useHardwareBack(view !== "chat", () => {
    if (workspace && tabs && !tabs.isTabActive("assistant")) return false;
    if (view === "history" || view === "task") state.goBack();
    else state.showView("chat");
    return true;
  });

  const working = state.activeThreadBusy;
  const attention = state.attentionCount > 0;
  const taskBadge = state.attentionCount + state.activeTaskCount;
  const newConversation: AppBarAction = {
    icon: "square.and.pencil",
    accessibilityLabel: gt("New conversation"),
    separateBackground: false,
    onPress: () => state.selectConversation(null),
    disabled: !ready,
  };

  let header: AssistantHeader;
  if (view === "history") {
    header = {
      title: gt("Conversations"),
      titleContent: null,
      leading: null,
      trailing: [newConversation],
      deleteTask: null,
      back: state.goBack,
    };
  } else if (detail) {
    const task = detail.task;
    header = {
      title: detail.title,
      titleContent: (
        <View className="max-w-[240px] flex-row items-center gap-1.5 rounded-full border border-border/80 bg-card px-3 py-2">
          <SymbolView name="doc.text" size={13} tintColorClassName="accent-icon-muted" />
          <Text numberOfLines={1} className="shrink text-sm font-t3-medium text-foreground">
            {detail.title}
          </Text>
        </View>
      ),
      leading: null,
      trailing: task
        ? [
            {
              icon: detail.done ? "checkmark.circle.fill" : "checkmark",
              accessibilityLabel: detail.done ? gt("Reopen") : gt("Mark as done"),
              selected: detail.done,
              disabled: !state.canOperate,
              onPress: () => void state.setTaskDone(task, !detail.done),
            },
          ]
        : [],
      deleteTask:
        task && state.canOperate
          ? () =>
              confirmDeleteAssistantTask(gt, task, (deleteReminder) => {
                void state.deleteTask(task, deleteReminder);
              })
          : null,
      back: state.goBack,
    };
  } else {
    header = {
      title: gt("Assistant"),
      // The Assistant's face, centred in the bar, shows whether it is working or needs you.
      titleContent: (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            attention
              ? gt("Assistant needs your attention")
              : working
                ? gt("Assistant is working")
                : gt("Assistant")
          }
          onPress={() => state.showView("chat")}
          className="size-11 items-center justify-center rounded-full border border-border/80 bg-card"
        >
          <AssistantAvatar size={24} />
          {working || attention ? (
            <View
              className={cn(
                "absolute right-0.5 bottom-0.5 size-3 rounded-full border-2 border-card",
                attention ? "bg-warning-foreground" : "bg-foreground",
              )}
            />
          ) : null}
        </Pressable>
      ),
      leading: {
        icon: "text.alignleft",
        accessibilityLabel: gt("Conversations"),
        onPress: state.openHistory,
        disabled: !ready,
      },
      trailing: [
        {
          icon: "square.grid.2x2",
          accessibilityLabel: gt("Tasks"),
          selected: view === "tasks",
          badge: taskBadge,
          separateBackground: false,
          onPress: () => state.showView(view === "tasks" ? "chat" : "tasks"),
          disabled: !ready,
        },
        newConversation,
      ],
      deleteTask: null,
      back: null,
    };
  }
  const deleteAction: AppBarAction | null = header.deleteTask
    ? {
        icon: "trash",
        accessibilityLabel: gt("Delete task"),
        destructive: true,
        onPress: header.deleteTask,
      }
    : null;
  // iOS keeps delete in an overflow menu; Android and the sheet show it as a button.
  const deleteMenu: AppBarMenu | null =
    header.deleteTask && Platform.OS === "ios"
      ? {
          title: gt("More actions"),
          icon: "ellipsis",
          items: [
            {
              id: "delete-task",
              title: gt("Delete task"),
              icon: "trash",
              destructive: true,
              onPress: header.deleteTask,
            },
          ],
        }
      : null;
  const backAction: AppBarAction | null = header.back
    ? { icon: "arrow.left", accessibilityLabel: gt("Back"), onPress: header.back }
    : null;

  const notice = state.error
    ? { text: state.error, error: true }
    : state.statusNotice
      ? { text: state.statusNotice, error: false }
      : null;

  const openResource = (resource: AssistantTaskResource) => {
    if (resource.url) {
      void tryOpenExternalUrl(resource.url, "assistant-task");
    } else if (resource.threadId && state.environmentId) {
      state.openThread(scopeThreadRef(state.environmentId, resource.threadId));
    } else if (resource.path && state.environmentId && state.activeThreadId) {
      navigation.navigate("ThreadFile", {
        environmentId: String(state.environmentId),
        threadId: String(state.activeThreadId),
        path: fileRoutePathSegments(resource.path),
      });
    }
  };

  return (
    <View className={workspace ? "flex-1 bg-thread-canvas" : "flex-1 bg-sheet"} collapsable={false}>
      {workspace ? (
        <AppBar
          title={header.title}
          {...(header.titleContent ? { titleContent: header.titleContent } : {})}
          {...(header.leading ? { leadingAction: header.leading } : {})}
          actions={inBarOrder(
            deleteAction && !deleteMenu ? [...header.trailing, deleteAction] : header.trailing,
          )}
          {...(deleteMenu ? { menus: [deleteMenu] } : {})}
          {...(header.back ? { onBack: header.back, guardBack: true } : {})}
          optionsVersion={[
            view,
            ready,
            working,
            attention,
            taskBadge,
            detail?.title,
            detail?.done,
            header.deleteTask !== null,
            state.canOperate,
          ]}
        />
      ) : (
        <SheetHeader
          title={header.title}
          actions={inBarOrder([
            ...(header.leading ? [header.leading] : []),
            ...header.trailing,
            ...(deleteAction ? [deleteAction] : []),
          ])}
          {...(header.back
            ? { onClose: header.back, accessibilityLabel: gt("Back") }
            : { onClose: () => navigation.goBack() })}
        />
      )}

      <ScreenContent surface={workspace ? "canvas" : "sheet"}>
        <AssistantInlineBar
          leading={[
            ...(backAction ? [backAction] : []),
            ...(header.leading ? [header.leading] : []),
          ]}
          trailing={[...header.trailing, ...(deleteAction ? [deleteAction] : [])]}
        />
        <View className="min-h-0 flex-1">
          {view === "history" ? (
            <AssistantHistory
              state={state}
              topInset={bar}
              bottomInset={restingBottom}
              onOpenComputers={() => navigation.navigate("Connections")}
            />
          ) : detail ? (
            <AssistantTaskDetailView
              key={detail.task?.id ?? detail.title}
              detail={detail}
              remindersMessage={state.remindersMessage}
              topInset={bar}
              bottomInset={restingBottom}
              canStart={state.canSend}
              canOpenResource={(resource) =>
                resource.url !== undefined ||
                (ready && resource.threadId !== undefined) ||
                (ready && resource.path !== undefined && state.activeThreadId !== null)
              }
              onToggleStep={(step, done) =>
                detail.task ? state.toggleTaskStep(detail.task, step, done) : Promise.resolve(false)
              }
              onAddToCalendar={(step) => {
                if (detail.task) state.addStepToCalendar(detail.task, step);
              }}
              onOpenResource={openResource}
              onAction={() => void state.startTask(detail)}
            />
          ) : (
            <AssistantMainPane
              state={state}
              view={view === "tasks" ? "tasks" : "chat"}
              topInset={bar}
              bottomInset={composerBottomInset}
              noticeShown={notice !== null}
            />
          )}
          {notice ? (
            <View
              pointerEvents="box-none"
              className="absolute inset-x-0 items-center px-4"
              style={{ top: bar + 6 }}
            >
              <Pressable
                accessibilityRole={notice.error ? "alert" : "text"}
                disabled={!notice.error}
                onPress={state.clearError}
                className="max-w-full rounded-2xl bg-grouped-card px-3.5 py-2"
              >
                <Text
                  numberOfLines={3}
                  className={
                    notice.error
                      ? "text-sm text-danger-foreground"
                      : "text-sm text-foreground-muted"
                  }
                >
                  {notice.text}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </ScreenContent>
    </View>
  );
}

function AssistantHistory({
  state,
  topInset,
  bottomInset,
  onOpenComputers,
}: {
  readonly state: Model;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly onOpenComputers: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [now] = useState(Date.now);
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      style={{ flex: 1 }}
      contentContainerStyle={{
        paddingTop: topInset + 8,
        paddingBottom: bottomInset + 24,
        paddingHorizontal: 16,
      }}
      estimatedItemSize={66}
      recycleItems
      data={state.assistantThreads}
      keyExtractor={(item) => item.id}
      ListHeaderComponent={
        <Pressable
          accessibilityRole="button"
          disabled={state.environmentId === null}
          onPress={() => state.selectConversation(null)}
          className="mb-2 flex-row items-center gap-3 rounded-2xl bg-grouped-card px-4 py-3.5 active:opacity-70"
        >
          <SymbolView name="square.and.pencil" size={18} tintColorClassName="accent-icon" />
          <Text className="text-base font-t3-medium text-foreground">{gt("New conversation")}</Text>
        </Pressable>
      }
      ListEmptyComponent={
        <Text className="py-8 text-center text-foreground-muted">{gt("No conversations yet")}</Text>
      }
      ListFooterComponent={
        <Pressable
          accessibilityRole="button"
          onPress={onOpenComputers}
          className="mt-5 flex-row items-center gap-3 rounded-2xl bg-grouped-card px-4 py-3.5 active:opacity-70"
        >
          <SymbolView name="laptopcomputer" size={18} tintColorClassName="accent-icon" />
          <Text className="min-w-0 flex-1 text-base font-t3-medium text-foreground">
            {gt("Computers")}
          </Text>
          <SymbolView name="chevron.right" size={13} tintColorClassName="accent-icon-muted" />
        </Pressable>
      }
      renderItem={({ item }) => {
        const active = item.id === state.activeThreadId;
        return (
          <View className="flex-row items-center gap-2 border-b border-border/60">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => state.selectConversation(item.id)}
              className="min-w-0 flex-1 gap-1 py-3"
            >
              <View className="flex-row items-center gap-1.5">
                {active ? (
                  <SymbolView name="checkmark" size={13} tintColorClassName="accent-primary-text" />
                ) : null}
                <Text
                  numberOfLines={2}
                  className={cn(
                    "min-w-0 flex-1 text-base font-t3-medium",
                    active ? "text-primary-text" : "text-foreground",
                  )}
                >
                  {item.title}
                </Text>
              </View>
              <Text numberOfLines={1} className="text-xs text-foreground-muted">
                {relativeTime(item.updatedAt, now, resolve)}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Delete conversation")}
              onPress={() =>
                Alert.alert(gt("Delete conversation"), item.title.slice(0, 100), [
                  { text: gt("Cancel"), style: "cancel" },
                  {
                    text: gt("Delete"),
                    style: "destructive",
                    onPress: () => void state.deleteConversation(item.id),
                  },
                ])
              }
              className="size-11 items-center justify-center active:opacity-60"
            >
              <SymbolView name="trash" size={16} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </View>
        );
      }}
    />
  );
}

/** Chat and Tasks share one pane, so the composer below them stays put when the view switches. */
function AssistantMainPane({
  state,
  view,
  topInset,
  bottomInset,
  noticeShown,
}: {
  readonly state: Model;
  readonly view: "chat" | "tasks";
  readonly topInset: number;
  readonly bottomInset: number;
  readonly noticeShown: boolean;
}) {
  const gt = useGT();
  const reduceMotion = useReducedMotion();
  const windowHeight = useWindowDimensions().height;
  const listRef = useRef<LegendListRef | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [paneHeight, setPaneHeight] = useState<number>(windowHeight);
  const [sendingWithKeyboard, setSendingWithKeyboard] = useState(false);
  const [farFromEnd, setFarFromEnd] = useState(false);
  const isKeyboardVisible = useKeyboardState((k) => k.isVisible);
  if (sendingWithKeyboard && !isKeyboardVisible) setSendingWithKeyboard(false);

  const estimatedOverlayHeight =
    (state.environmentId
      ? ESTIMATED_COMPOSER_PILL_HEIGHT + bottomInset + COMPOSER_BOTTOM_GUTTER
      : 0) + FEED_END_GAP;
  const contentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });
  const { height: keyboardTranslation } = useReanimatedKeyboardAnimation();

  const voice = useAssistantVoice({
    draftKey: state.draftKey,
    items: state.visibleTurnItems,
    working: state.activeThreadBusy,
    blocked:
      view !== "chat" || state.pendingApprovals.length > 0 || state.pendingUserInputs.length > 0,
    send: state.sendVoiceText,
    onError: state.reportError,
  });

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
    if (view === "tasks") {
      const messageId = await state.sendFromComposer(action, stillSendable);
      if (messageId !== null && keyboardWasOpen) void KeyboardController.dismiss();
      return messageId;
    }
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
      state.pendingInputs.queuedRuns.length > 0 ||
      state.activeThreadBusy);
  const showHydratingIndicator =
    useDelayedStatus(
      `assistant:hydrating:${state.activeThreadId ?? "none"}`,
      state.isHydratingActiveThread ? "loading" : null,
      HYDRATION_SPINNER_DELAY_MS,
    ) !== null;
  const activeApproval = view === "chat" ? (state.pendingApprovals[0] ?? null) : null;
  const activeQuestion = view === "chat" ? (state.pendingUserInputs[0] ?? null) : null;
  const showFeed = view === "chat" && hasConversation;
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
        taskId: null,
      },
      {
        kind: "research",
        title: gt("Needs my attention"),
        detail: gt(
          "I'll look for approvals, questions and stuck tasks waiting on you across your computers.",
        ),
        prompt: gt("What needs my attention or decision right now?"),
        taskId: null,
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
        taskId: null,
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
        {view === "tasks" ? (
          <Animated.View className="flex-1" style={emptyStateBottomStyle}>
            <AssistantTasksView
              environmentId={state.environmentId}
              topInset={topInset}
              bottomInset={0}
              canOperate={state.canOperate}
              todos={state.tasksLoaded ? state.todoGroups : null}
              remindersMessage={state.remindersMessage}
              onOpenTodo={(task) =>
                state.openTaskDetail({ kind: "task", taskId: task.id, title: task.title })
              }
              onSetTodoDone={(task, done) => void state.setTaskDone(task, done)}
              onDeleteTodo={(task, deleteReminder) => void state.deleteTask(task, deleteReminder)}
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
          </Animated.View>
        ) : showFeed && state.environmentId && state.activeThreadId ? (
          <AssistantFeed
            environmentId={state.environmentId}
            threadId={state.activeThreadId}
            workspaceRoot={
              state.activeThreadShell?.worktreePath ?? state.assistantProject?.workspaceRoot ?? null
            }
            items={state.visibleTurnItems}
            subagents={state.subagents}
            childApprovals={state.childApprovals}
            pendingInputs={state.pendingInputs}
            busy={state.activeThreadBusy}
            doneTaskIds={state.doneTaskIds}
            topInset={topInset}
            listKey={`${state.environmentId}:${state.activeThreadId}`}
            listRef={listRef}
            contentInsetEndAdjustment={contentInsetEndAdjustment}
            keyboardOffset={bottomInset}
            freeze={freeze}
            sendingWithKeyboard={sendingWithKeyboard}
            onFarFromEndChange={setFarFromEnd}
            onOpenThread={state.openThread}
            onOpenTask={state.openTaskDetail}
            onRespondChildApproval={state.respondToChildApproval}
          />
        ) : state.isHydratingActiveThread ? (
          <Animated.View
            className="flex-1 items-center justify-center gap-2 px-8"
            style={[{ paddingTop: topInset }, emptyStateBottomStyle]}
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
              contentContainerClassName="gap-3 px-4 pb-4"
              contentContainerStyle={{
                paddingTop: topInset + 8 + (noticeShown ? NOTICE_CLEARANCE : 0),
              }}
            >
              {state.about ? (
                <View className="max-w-full flex-row items-center gap-1.5 self-start rounded-full bg-grouped-card px-3.5 py-1.5">
                  <SymbolView name="text.bubble" size={13} tintColorClassName="accent-icon-muted" />
                  <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
                    {state.about}
                  </Text>
                </View>
              ) : null}
              <AssistantBriefingCard
                briefing={startBriefing}
                doneTaskIds={state.doneTaskIds}
                onOpen={(suggestion) => state.openTaskDetail({ kind: "suggestion", suggestion })}
              />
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
            {showFeed && farFromEnd ? (
              // Outside the overlay's measured height, so showing it never moves the feed's end.
              <View
                pointerEvents="box-none"
                className="absolute inset-x-0 items-center pb-2"
                style={{ bottom: "100%" }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Scroll to latest")}
                  onPress={() => void listRef.current?.scrollToEnd({ animated: !reduceMotion })}
                  className="size-10 items-center justify-center rounded-full border border-border/80 bg-card active:opacity-70"
                >
                  <SymbolView name="arrow.down" size={16} tintColorClassName="accent-icon" />
                </Pressable>
              </View>
            ) : null}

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

            {voice.phase !== "off" ? (
              <AssistantVoiceBar
                phase={voice.phase}
                heard={voice.heard}
                bottomInset={bottomInset}
                onEnd={voice.end}
              />
            ) : (
              <ThreadComposer
                selectedThread={null}
                draftKey={state.draftKey}
                editorRef={state.editorRef}
                environmentId={state.environmentId}
                environmentLabel={null}
                serverConfig={state.config}
                connectionState={state.hostConnectionState}
                canOperateThread={state.canSend}
                placeholder={
                  activeApproval
                    ? gt("Reply to revise or decline…")
                    : view === "tasks"
                      ? gt("Add a task…")
                      : gt("Message", { $context: "composer placeholder" })
                }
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
                onResumeQueue={state.onResumeQueue}
                onShowUsageLimits={() => {}}
                assistantControls={{
                  leading: (
                    <AssistantViewToggle
                      view={view}
                      disabled={state.environmentId === null}
                      onPress={() => state.showView(view === "chat" ? "tasks" : "chat")}
                    />
                  ),
                  mic: voice.available ? (
                    <AssistantMicButton
                      dictating={voice.dictating}
                      disabled={!state.canSend}
                      onPress={voice.toggleDictation}
                    />
                  ) : null,
                  idleAction:
                    voice.available && view === "chat"
                      ? {
                          icon: "waveform",
                          accessibilityLabel: gt("Start voice mode"),
                          onPress: voice.start,
                        }
                      : null,
                }}
              />
            )}
          </View>
        </KeyboardStickyView>
      ) : null}
    </View>
  );
}
