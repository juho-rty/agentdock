import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Alert, Pressable, ScrollView, View } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ComposerSurface } from "../../components/ComposerSurface";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ControlPill } from "../../components/ui/ControlPill";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useHardwareBack } from "../../lib/backHandler";
import { relativeTime } from "../../lib/time";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { AssistantAnswer } from "./AssistantAnswer";
import { SourcePicker, DestinationPicker, AttentionList } from "./AssistantPicker";
import { AssistantReview } from "./AssistantReview";
import { removeAssistantConversation } from "./assistantHistory";
import { sourceKey } from "./assistantRouting";
import { useAssistantConversation } from "./useAssistantConversation";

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
            : pane === "destination" && review?.mode === "agent"
              ? gt("Choose a project")
              : pane === "destination" || pane === "host"
                ? gt("Choose a computer")
                : gt("Assistant");
  const actions: AppBarAction[] = main
    ? [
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
            className="min-h-0 flex-1 gap-2 px-4"
            style={{ paddingTop: bar + 4, paddingBottom: bottom }}
          >
            {history.saveFailed ? (
              <Text className="text-xs text-danger-foreground">
                {gt("Some Assistant messages could not be saved or loaded.")}
              </Text>
            ) : null}
            {state.error && (main || pane === "review") ? (
              <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
                {state.error}
              </Text>
            ) : null}
            {main ? (
              <AssistantMain state={state} />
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
            ) : pane === "host" ? (
              <DestinationPicker
                destinations={state.hosts}
                selected={state.computer ?? null}
                onSelect={state.selectHost}
              />
            ) : pane === "destination" ? (
              <DestinationPicker
                destinations={state.targets}
                selected={target}
                onSelect={state.selectTarget}
              />
            ) : review && target ? (
              <AssistantReview
                request={state.text.trim()}
                excerpts={review.excerpts}
                mode={review.mode}
                destination={target}
                changeDestination={
                  review.mode !== "assistant" && state.targets.length > 1 && !busy
                    ? () => show("destination")
                    : undefined
                }
                branch={state.branch}
                worktree={state.worktree}
                includeHistory={state.includeHistory}
                toggleHistory={
                  state.active ? () => state.setIncludeHistory(!state.includeHistory) : undefined
                }
                notes={state.notes}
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

function AssistantMain({ state }: { readonly state: Model }) {
  const gt = useGT();
  const { busy, active, show, data, text, history, hostLabel } = state;
  const chooseHost = !active && !busy;
  return (
    <>
      {active ? (
        <AssistantAnswer session={active} open={state.open} />
      ) : !history.ready ? (
        <View className="flex-1 justify-center">
          <AppActivityIndicator />
        </View>
      ) : (
        <ScrollView
          className="min-h-0 flex-1"
          contentContainerClassName="grow justify-center gap-5 py-6"
          keyboardShouldPersistTaps="handled"
        >
          <View className="items-center gap-3">
            <SymbolView name="person.bubble" size={32} tintColorClassName="accent-icon" />
            <Text className="text-center text-xl font-t3-semibold">{gt("How can I help?")}</Text>
          </View>
          <View className="overflow-hidden rounded-2xl bg-card px-4">
            {(
              [
                { label: gt("Recent briefing"), icon: "clock", press: () => state.shortcut(false) },
                {
                  label: gt("Needs my attention"),
                  icon: "checkmark.circle",
                  press: () => show("attention"),
                },
                {
                  label: gt("Search threads"),
                  icon: "magnifyingglass",
                  press: () => show("sources"),
                },
              ] as const
            ).map((action, i) => (
              <Pressable
                key={action.icon}
                disabled={busy || (i === 0 && !!text.trim())}
                onPress={action.press}
                accessibilityRole="button"
                className={
                  i
                    ? "min-h-14 flex-row items-center gap-3 border-t border-border py-2 active:opacity-60"
                    : "min-h-14 flex-row items-center gap-3 py-2 active:opacity-60"
                }
              >
                <SymbolView name={action.icon} size={18} tintColorClassName="accent-icon" />
                <Text className="flex-1 font-t3-medium">{action.label}</Text>
                {i === 1 && state.waitingThreads.length ? (
                  <Text className="text-sm text-foreground-muted">
                    {state.waitingThreads.length}
                  </Text>
                ) : null}
                <SymbolView name="chevron.right" size={14} tintColorClassName="accent-icon-muted" />
              </Pressable>
            ))}
          </View>
          {data.disconnected ? (
            <Text className="text-center text-xs text-foreground-muted">
              {gt("Only connected computers are included.")}
            </Text>
          ) : null}
        </ScrollView>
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
      <ComposerSurface
        animateLayout={false}
        style={{
          borderRadius: 26,
          borderCurve: "continuous",
          paddingHorizontal: 10,
          paddingVertical: 8,
        }}
      >
        <AppTextInput
          testID="assistant-input"
          multiline
          maxLength={12000}
          value={text}
          editable={!busy && history.ready}
          accessibilityLabel={gt("Ask Assistant")}
          placeholder={gt("Ask Assistant")}
          onChangeText={state.setText}
          className="max-h-36 min-h-11 px-2 py-2 text-base"
        />
        <View className="flex-row items-center gap-2">
          <ControlPill
            icon="plus"
            accessibilityLabel={gt("Reference conversations")}
            disabled={busy}
            onPress={() => show("sources")}
          />
          <Pressable
            disabled={!chooseHost}
            onPress={() => show("host")}
            accessibilityRole={chooseHost ? "button" : "text"}
            accessibilityLabel={chooseHost ? gt("Choose a computer") : undefined}
            className="min-h-11 flex-1 flex-row items-center gap-1"
          >
            <Text numberOfLines={1} className="shrink text-xs font-t3-medium text-foreground-muted">
              {["Claude Sonnet", hostLabel].filter(Boolean).join(" · ")}
            </Text>
            {chooseHost ? (
              <SymbolView name="chevron.down" size={11} tintColorClassName="accent-icon-muted" />
            ) : null}
          </Pressable>
          <ControlPill
            icon="arrow.up"
            variant="primary"
            accessibilityLabel={gt("Send")}
            disabled={state.sendDisabled}
            onPress={state.send}
          />
        </View>
      </ComposerSurface>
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
              {[
                state.data.labels[item.environmentId],
                relativeTime(new Date(item.updatedAt).toISOString()),
              ]
                .filter(Boolean)
                .join(" · ")}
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
