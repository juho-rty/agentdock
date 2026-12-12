import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef } from "react";
import { Alert, Pressable, ScrollView, View } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { COMPOSER_BOTTOM_GUTTER, useComposerBottomInset } from "../../components/ComposerSurface";
import { ThreadComposer } from "../threads/ThreadComposer";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useHardwareBack } from "../../lib/backHandler";
import { relativeTime } from "../../lib/time";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { AssistantAnswer } from "./AssistantAnswer";
import { SourcePicker, AttentionList } from "./AssistantPicker";
import { AssistantReview } from "./AssistantReview";
import { removeAssistantConversation } from "./assistantHistory";
import { sourceKey } from "./assistantRouting";
import { dismissKeyboard, useAssistantConversation } from "./useAssistantConversation";

type Model = ReturnType<typeof useAssistantConversation>;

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
  const state = useAssistantConversation(workspace, source);
  const { pane, show, back, busy, history, data, review, target } = state;
  const main = pane === "main";
  const searching = pane === "sources";
  const bottom = keyboard
    ? 8
    : Math.max(10, insets.bottom, workspace ? (tabs?.bottomClearance ?? 0) : 0);
  useHardwareBack(!main, () => {
    if (workspace && tabs && !tabs.isTabActive("assistant")) return false;
    back();
    return true;
  });
  const title =
    pane === "review"
      ? gt("Review and send")
      : searching
        ? gt("Reference conversations")
        : pane === "attention"
          ? gt("Needs my attention")
          : pane === "history"
            ? gt("Assistant history")
            : gt("Assistant");
  const actions: AppBarAction[] = main
    ? [
        {
          icon: "magnifyingglass",
          accessibilityLabel: gt("Reference conversations"),
          onPress: () => show("sources"),
          disabled: busy,
        },
        {
          icon: "clock",
          accessibilityLabel: gt("Assistant history"),
          onPress: () => show("history"),
          disabled: busy || !history.ready,
        },
        {
          icon: "square.and.pencil",
          accessibilityLabel: gt("New conversation"),
          onPress: () => state.reset(null),
          disabled: busy || !history.ready,
        },
      ]
    : [];
  const header = {
    title,
    actions,
    ...(searching ? { confirm: { label: gt("Done"), onPress: state.acceptSelection } } : {}),
  };
  return (
    <View className={workspace ? "flex-1 bg-thread-canvas" : "flex-1 bg-sheet"} collapsable={false}>
      {workspace ? (
        <AppBar
          {...header}
          optionsVersion={[pane, busy, history.ready, state.selection.map(sourceKey).join(",")]}
          {...(!main
            ? {
                onBack: back,
                guardBack: true,
                backInSplitView: { accessibilityLabel: gt("Back"), icon: "chevron.left" },
              }
            : {})}
        />
      ) : (
        <SheetHeader
          {...header}
          dismissDisabled={busy}
          onClose={main ? () => navigation.goBack() : back}
        />
      )}
      <ScreenContent surface={workspace ? "canvas" : "sheet"}>
        <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
          <View
            className={main ? "min-h-0 flex-1" : "min-h-0 flex-1 gap-2 px-4"}
            style={{ paddingTop: bar + 4, paddingBottom: main ? 0 : bottom }}
          >
            {history.saveFailed ? (
              <Text className="px-4 text-xs text-danger-foreground">
                {gt("Some Assistant messages could not be saved or loaded.")}
              </Text>
            ) : null}
            {state.error && (main || pane === "review") ? (
              <Text accessibilityRole="alert" className="px-4 text-sm text-danger-foreground">
                {state.error}
              </Text>
            ) : null}
            {main ? (
              <AssistantMain
                state={state}
                bottomInset={
                  keyboard
                    ? 0
                    : Math.max(
                        composerInset,
                        (workspace ? (tabs?.bottomClearance ?? 0) : 0) - COMPOSER_BOTTOM_GUTTER,
                      )
                }
              />
            ) : searching ? (
              <SourcePicker
                query={state.query}
                setQuery={state.setQuery}
                sources={data.matches}
                selected={state.selection}
                onChange={state.setSelection}
                labels={data.labels}
                open={state.open}
                pending={data.searchPending || data.archiveLoading}
                failed={data.searchFailed}
              />
            ) : pane === "attention" ? (
              <AttentionList
                rows={state.waitingThreads}
                labels={data.labels}
                open={state.open}
                summarize={() => state.shortcut(true)}
                disconnected={data.disconnected}
              />
            ) : pane === "history" ? (
              <History state={state} />
            ) : review && target ? (
              <AssistantReview
                request={state.text.trim()}
                excerpts={review.excerpts}
                mode={review.mode}
                labels={data.labels}
                confirm={() => void state.confirm()}
                cancel={back}
                disabled={state.confirmDisabled}
                busy={busy}
              />
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </ScreenContent>
    </View>
  );
}

function AssistantMain({
  state,
  bottomInset,
}: {
  readonly state: Model;
  readonly bottomInset: number;
}) {
  const gt = useGT();
  const { busy, active, show, history, environmentId } = state;
  // Like the thread feed: a tap outside the composer lowers the keyboard, a scroll does not.
  const touchStart = useRef<{ x: number; y: number } | null>(null);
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
          )
            touchStart.current = null;
        }}
        onTouchEnd={() => {
          if (touchStart.current) dismissKeyboard();
          touchStart.current = null;
        }}
        onTouchCancel={() => {
          touchStart.current = null;
        }}
      >
        {active ? (
          <AssistantAnswer session={active} open={state.open} />
        ) : !history.ready ? (
          <View className="flex-1 justify-center">
            <AppActivityIndicator />
          </View>
        ) : (
          <View className="flex-1 items-center justify-center gap-4">
            <Text className="text-center text-xl font-t3-semibold">{gt("How can I help?")}</Text>
            {!state.text && !state.sources.length && !busy ? (
              <View className="flex-row flex-wrap justify-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  onPress={() => state.shortcut(false)}
                  className="min-h-11 flex-row items-center gap-2 rounded-full bg-card px-4 active:opacity-60"
                >
                  <SymbolView name="clock" size={16} tintColorClassName="accent-icon-muted" />
                  <Text className="text-sm font-t3-medium">{gt("Recent briefing")}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => show("attention")}
                  className="min-h-11 flex-row items-center gap-2 rounded-full bg-card px-4 active:opacity-60"
                >
                  <SymbolView
                    name="checkmark.circle"
                    size={16}
                    tintColorClassName="accent-icon-muted"
                  />
                  <Text className="text-sm font-t3-medium">{gt("Needs my attention")}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        )}
        {busy ? (
          <View className="items-start px-2 py-2">
            <AppActivityIndicator size="small" />
          </View>
        ) : null}
        {state.sources.length ? (
          <View className="flex-row">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerClassName="gap-2"
            >
              {state.sources.map((row) => (
                <Pressable
                  key={sourceKey(row)}
                  onPress={() => state.removeSource(row)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={gt("Remove reference")}
                  accessibilityHint={row.title}
                  className="min-h-11 max-w-56 flex-row items-center gap-2 rounded-full bg-card px-3"
                >
                  <Text className="shrink text-xs font-t3-medium" numberOfLines={1}>
                    {row.title}
                  </Text>
                  <SymbolView
                    name="xmark.circle.fill"
                    size={16}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}
      </View>
      {environmentId ? (
        <ThreadComposer
          selectedThread={null}
          draftKey={state.draftKey}
          environmentId={environmentId}
          environmentLabel={null}
          serverConfig={state.config}
          connectionState={state.connected ? "connected" : "offline"}
          canOperateThread={!state.sendDisabled}
          placeholder={gt("Ask Assistant")}
          bottomInset={bottomInset}
          interactionLocked={busy || !history.ready}
          hasCompactableConversation={false}
          queueCount={0}
          activeThreadBusy={false}
          redirectsApproval={false}
          canStopThread={false}
          projectCwd={null}
          followUpBehavior="queue"
          canSteerActiveTurn={false}
          hidden={false}
          canSwitchProvider={false}
          onChangeDraftMessage={state.setText}
          {...state.attachmentActions}
          onRemoveDraftImage={state.removeAttachment}
          onSendMessage={state.send}
          onStopThread={() => {}}
          onResumeQueue={null}
          onShowUsageLimits={() => {}}
        />
      ) : null}
    </>
  );
}

function History({ state }: { readonly state: Model }) {
  const gt = useGT();
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      className="flex-1"
      estimatedItemSize={74}
      data={state.history.conversations}
      keyExtractor={(item) => item.id}
      ListEmptyComponent={
        <Text className="py-8 text-center text-foreground-muted">{gt("No conversations yet")}</Text>
      }
      renderItem={({ item }) => (
        <View className="flex-row items-center gap-2 border-b border-border">
          <Pressable
            className="flex-1 gap-1 py-3"
            accessibilityRole="button"
            onPress={() => state.reset(item.id)}
          >
            <Text className="font-t3-medium" numberOfLines={2}>
              {item.turns[0]?.request}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {relativeTime(new Date(item.updatedAt).toISOString())}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Remove from assistant history")}
            className="size-11 items-center justify-center"
            onPress={() => {
              Alert.alert(
                gt("Remove from assistant history"),
                item.turns[0]?.request.slice(0, 100),
                [
                  { text: gt("Cancel"), style: "cancel" },
                  {
                    text: gt("Delete"),
                    style: "destructive",
                    onPress: () => {
                      removeAssistantConversation(item.id);
                      if (state.active?.id === item.id) state.reset(null);
                    },
                  },
                ],
              );
            }}
          >
            <SymbolView name="trash" size={16} tintColorClassName="accent-icon-muted" />
          </Pressable>
        </View>
      )}
    />
  );
}
