import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef } from "react";
import { Alert, Pressable, ScrollView, View } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { COMPOSER_BOTTOM_GUTTER, useComposerBottomInset } from "../../components/ComposerSurface";
import { LaunchIconTarget } from "../../components/LaunchIconTransition";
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
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { ThreadComposer } from "../threads/ThreadComposer";
import { AssistantApprovalCard, AssistantQuestionCard } from "./AssistantApprovalCard";
import { AssistantAvatar } from "./AssistantAvatar";
import { AssistantFeed } from "./AssistantFeed";
import { AssistantTasksView } from "./AssistantTasksView";
import { usePersistentAssistant } from "./usePersistentAssistant";

type Model = ReturnType<typeof usePersistentAssistant>;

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
  const keyboard = useKeyboardState((k) => k.isVisible);
  const state = usePersistentAssistant(workspace, source);
  const isHistory = state.view === "history";
  const bottom = keyboard
    ? 8
    : Math.max(10, insets.bottom, workspace ? (tabs?.bottomClearance ?? 0) : 0);
  const composerBottomInset = keyboard
    ? 0
    : Math.max(
        composerInset,
        (workspace ? (tabs?.bottomClearance ?? 0) : 0) - COMPOSER_BOTTOM_GUTTER,
      );

  useHardwareBack(state.view !== "chat", () => {
    if (workspace && tabs && !tabs.isTabActive("assistant")) return false;
    state.setView("chat");
    return true;
  });

  const actions: AppBarAction[] = !isHistory
    ? [
        {
          icon: "clock",
          accessibilityLabel: gt("Assistant conversations"),
          onPress: () => {
            state.collapseComposer();
            state.setView("history");
          },
          disabled: !state.environmentId,
        },
        {
          icon: "square.and.pencil",
          accessibilityLabel: gt("New conversation"),
          onPress: () => state.selectConversation(null),
          disabled: !state.environmentId,
        },
      ]
    : [];

  const menus: AppBarMenu[] =
    !isHistory && state.hosts.length > 1
      ? [
          {
            title: gt("Assistant computer"),
            icon: "desktopcomputer",
            items: state.hosts.map((host) => ({
              id: host.environmentId,
              title: host.environmentLabel,
              selected: host.environmentId === state.environmentId,
              onPress: () => state.selectHost(host.environmentId),
            })),
          },
        ]
      : [];

  const header = {
    title: isHistory ? gt("Conversations") : gt("Assistant"),
    actions,
    ...(menus.length > 0 ? { menus } : {}),
  };

  // The bar carries the Assistant's icon, where the launch icon lands when the app opens here.
  const titleContent = !isHistory ? (
    <View className="flex-row items-center gap-2" accessible accessibilityRole="header">
      <LaunchIconTarget kind="icon">
        <AssistantAvatar size={26} />
      </LaunchIconTarget>
      <Text
        className="font-t3-bold text-foreground"
        style={{ fontSize: 19, letterSpacing: -0.4 }}
        maxFontSizeMultiplier={1.4}
      >
        {gt("Assistant")}
      </Text>
    </View>
  ) : undefined;

  return (
    <View className={workspace ? "flex-1 bg-thread-canvas" : "flex-1 bg-sheet"} collapsable={false}>
      {workspace ? (
        <AppBar
          {...header}
          {...(titleContent ? { titleContent } : {})}
          optionsVersion={[state.view, state.environmentId, state.hosts.length]}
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
          onClose={isHistory ? () => state.setView("chat") : () => navigation.goBack()}
        />
      )}

      <ScreenContent surface={workspace ? "canvas" : "sheet"}>
        <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
          <View
            className="min-h-0 flex-1"
            style={{
              paddingTop: bar + 4,
              paddingBottom: isHistory ? bottom : 0,
            }}
          >
            {!isHistory ? <AssistantModeBar state={state} /> : null}

            {state.error && !isHistory ? (
              <Pressable onPress={state.clearError} className="px-4 py-1.5">
                <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
                  {state.error}
                </Text>
              </Pressable>
            ) : state.statusNotice && !isHistory ? (
              <Text className="px-4 py-1.5 text-sm text-foreground-muted">
                {state.statusNotice}
              </Text>
            ) : null}

            {isHistory ? (
              <ConversationHistory state={state} />
            ) : state.view === "tasks" ? (
              <AssistantTasksView
                environmentId={state.environmentId}
                bottomInset={bottom}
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
        </KeyboardAvoidingView>
      </ScreenContent>
    </View>
  );
}

/**
 * Duet-style top switcher between the ongoing Chat stream and the Tasks & Routines hub.
 * Displays a live amber dot when approvals wait, or a sky pulse badge while background tasks run.
 */
function AssistantModeBar({ state }: { readonly state: Model }) {
  const gt = useGT();
  const badgeCount = state.attentionCount > 0 ? state.attentionCount : state.activeTaskCount;
  const hasAttention = state.attentionCount > 0;

  return (
    <View className="flex-row items-center justify-between px-4 pb-2 pt-1">
      <View className="flex-row rounded-full border border-border/80 bg-card p-0.5">
        <ModePill
          label={gt("Chat")}
          active={state.view === "chat"}
          onPress={() => state.setView("chat")}
        />
        <ModePill
          label={gt("Tasks")}
          active={state.view === "tasks"}
          badgeCount={badgeCount}
          attention={hasAttention}
          onPress={() => {
            state.collapseComposer();
            state.setView("tasks");
          }}
        />
      </View>
      {state.selectedHost && state.hosts.length > 1 ? (
        <View className="flex-row items-center gap-1 px-2">
          <SymbolView name="desktopcomputer" size={11} tintColorClassName="accent-icon-muted" />
          <Text numberOfLines={1} className="max-w-[120px] text-xs text-foreground-muted">
            {state.selectedHost.environmentLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ModePill(props: {
  readonly label: string;
  readonly active: boolean;
  readonly badgeCount?: number;
  readonly attention?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: props.active }}
      onPress={props.onPress}
      className={cn(
        "flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5",
        props.active ? "bg-subtle" : "bg-transparent active:opacity-70",
      )}
    >
      <Text
        className={cn(
          "text-xs font-t3-semibold",
          props.active ? "text-foreground" : "text-foreground-muted",
        )}
      >
        {props.label}
      </Text>
      {props.badgeCount !== undefined && props.badgeCount > 0 ? (
        <View
          className={cn(
            "min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5",
            props.attention ? "bg-warning-foreground" : "bg-primary",
          )}
        >
          <Text className="text-2xs font-t3-bold tabular-nums text-primary-foreground">
            {props.badgeCount}
          </Text>
        </View>
      ) : null}
    </Pressable>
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
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const hasConversation =
    state.activeThreadId !== null &&
    (state.visibleTurnItems.length > 0 ||
      state.activeQueuedMessages.length > 0 ||
      state.activeThreadBusy);
  const activeApproval = state.pendingApprovals[0] ?? null;
  const activeQuestion = state.pendingUserInputs[0] ?? null;

  return (
    <>
      <View
        className="min-h-0 flex-1 px-4"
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
          if (touchStart.current) state.collapseComposer();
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
            onOpenThread={state.openThread}
            onRespondChildApproval={state.respondToChildApproval}
          />
        ) : (
          <View className="flex-1 items-center justify-center gap-5 px-4">
            <View className="items-center gap-1.5">
              <Text className="text-center text-2xl font-t3-semibold">{greeting(gt)}</Text>
              <Text className="text-center text-sm text-foreground-muted">
                {gt("Delegate work, check mail, or review active tasks.")}
              </Text>
            </View>
            {state.about ? (
              <View className="max-w-full flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5">
                <SymbolView name="text.bubble" size={13} tintColorClassName="accent-icon-muted" />
                <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
                  {state.about}
                </Text>
              </View>
            ) : state.canOperate ? (
              <View className="flex-row flex-wrap justify-center gap-2">
                <QuickChip
                  icon="sun.max"
                  label={gt("Today's briefing")}
                  onPress={() => state.sendQuickPrompt("briefing")}
                />
                <QuickChip
                  icon="checkmark.circle"
                  label={gt("Needs my attention")}
                  onPress={() => state.sendQuickPrompt("attention")}
                />
                <QuickChip
                  icon="envelope"
                  label={gt("Recent mail")}
                  onPress={() => state.sendQuickPrompt("mail")}
                />
              </View>
            ) : null}
          </View>
        )}
      </View>

      {activeApproval || activeQuestion ? (
        <ScrollView
          style={{ maxHeight: 340 }}
          className="shrink-0 px-4 pb-2"
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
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
      ) : null}

      {state.environmentId ? (
        <ThreadComposer
          selectedThread={null}
          draftKey={state.draftKey}
          editorRef={state.editorRef}
          environmentId={state.environmentId}
          environmentLabel={null}
          serverConfig={state.config}
          connectionState="connected"
          canOperateThread={state.canOperate}
          placeholder={activeApproval ? gt("Reply to revise or decline…") : gt("Ask Assistant")}
          bottomInset={bottomInset}
          interactionLocked={!state.canOperate}
          hasCompactableConversation={false}
          queueCount={state.activeQueuedMessages.length}
          activeThreadBusy={state.activeThreadBusy}
          redirectsApproval={activeApproval !== null}
          canStopThread={state.activeThreadBusy && state.activeThreadRef !== null}
          projectCwd={null}
          followUpBehavior={activeApproval !== null ? "steer" : "queue"}
          canSteerActiveTurn={activeApproval !== null}
          hidden={false}
          canSwitchProvider={false}
          onChangeDraftMessage={state.setText}
          {...state.attachmentActions}
          onRemoveDraftImage={state.removeAttachment}
          onSendMessage={state.sendFromComposer}
          onStopThread={() => void state.stopAssistant()}
          onResumeQueue={null}
          onShowUsageLimits={() => {}}
        />
      ) : null}
    </>
  );
}

function QuickChip(props: {
  readonly icon: "sun.max" | "checkmark.circle" | "envelope";
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      className="min-h-10 flex-row items-center gap-2 rounded-full border border-border/80 bg-card px-4 active:opacity-70"
    >
      <SymbolView name={props.icon} size={15} tintColorClassName="accent-icon-muted" />
      <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
    </Pressable>
  );
}

function greeting(gt: ReturnType<typeof useGT>) {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return gt("Good morning", { $context: "Assistant greeting" });
  if (hour >= 12 && hour < 18) return gt("Good afternoon", { $context: "Assistant greeting" });
  return gt("Good evening", { $context: "Assistant greeting" });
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
