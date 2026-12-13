import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Alert, Pressable, View } from "react-native";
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
import { LaunchIconTarget } from "../../components/LaunchIconTransition";
import { AssistantAvatar } from "./AssistantAvatar";
import { AssistantConversation } from "./AssistantConversation";
import { MailDraftSheet } from "./AssistantMail";
import { removeAssistantConversation } from "./assistantHistory";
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
  const composerInset = useComposerBottomInset();
  const keyboard = useKeyboardState((k) => k.isVisible);
  const state = useAssistantConversation(workspace, source);
  const { pane, show, busy, history } = state;
  const main = pane === "main";
  const bottom = keyboard
    ? 8
    : Math.max(10, insets.bottom, workspace ? (tabs?.bottomClearance ?? 0) : 0);
  useHardwareBack(!main, () => {
    if (workspace && tabs && !tabs.isTabActive("assistant")) return false;
    show("main");
    return true;
  });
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
  const header = { title: main ? gt("Assistant") : gt("Assistant history"), actions };
  // The bar carries the Assistant's icon, where the launch icon lands when the app opens here.
  const titleContent = main ? (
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
          optionsVersion={[pane, busy, history.ready]}
          {...(!main
            ? {
                onBack: () => show("main"),
                guardBack: true,
                backInSplitView: { accessibilityLabel: gt("Back"), icon: "chevron.left" },
              }
            : {})}
        />
      ) : (
        <SheetHeader
          {...header}
          // A proposal waits for a choice; leaving drops it like a draft. An email being sent
          // holds the sheet until it settles.
          dismissDisabled={
            busy && !state.pending?.proposal && !(state.pending?.mail && !state.mailSending)
          }
          onClose={main ? () => navigation.goBack() : () => show("main")}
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
            {state.error && main ? (
              <Text accessibilityRole="alert" className="px-4 text-sm text-danger-foreground">
                {state.error}
              </Text>
            ) : state.notice && main ? (
              <Text className="px-4 text-sm text-foreground-muted">{state.notice}</Text>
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
            ) : (
              <History state={state} />
            )}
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
  const { active, pending, history, environmentId } = state;
  // Like the thread feed: a tap outside the composer lowers the keyboard, a scroll does not.
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  // The draft being edited, by key: a later draft never opens the editor on its own.
  const [editingMail, setEditingMail] = useState<string | null>(null);
  const mail = pending?.mail ?? null;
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
          if (touchStart.current) state.collapseComposer();
          touchStart.current = null;
        }}
        onTouchCancel={() => {
          touchStart.current = null;
        }}
      >
        {active || pending ? (
          <AssistantConversation
            turns={active?.turns ?? []}
            pending={pending}
            listKey={state.listKey}
            anchorId={state.anchorId}
            open={state.open}
            start={() => void state.start()}
            edit={state.edit}
            choose={state.choose}
            choices={state.choices}
            computerLabels={state.computerLabels}
            models={state.models}
            model={state.model}
            chooseModel={state.chooseModel}
            startDisabled={state.startDisabled}
            sendMail={() => void state.sendMail()}
            cancelMail={state.cancelMail}
            editMail={() => setEditingMail(mail?.key ?? null)}
            mailSending={state.mailSending}
            sendMailDisabled={state.sendMailDisabled}
          />
        ) : !history.ready ? (
          <View className="flex-1 justify-center">
            <AppActivityIndicator />
          </View>
        ) : (
          <View className="flex-1 items-center justify-center gap-4">
            <View className="items-center gap-1 px-6">
              <Text className="text-center text-2xl font-t3-semibold">{greeting(gt)}</Text>
              <Text className="text-center text-base text-foreground-muted">
                {gt("How can I help?")}
              </Text>
            </View>
            {state.about ? (
              <View className="max-w-full flex-row items-center gap-1.5 px-6">
                <SymbolView name="text.bubble" size={14} tintColorClassName="accent-icon-muted" />
                <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
                  {state.about}
                </Text>
              </View>
            ) : !state.text && !state.sendDisabled ? (
              <View className="flex-row flex-wrap justify-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Recent briefing")}
                  onPress={() => state.shortcut("recent")}
                  className="min-h-11 flex-row items-center gap-2 rounded-full bg-card px-4 active:opacity-60"
                >
                  <SymbolView name="clock" size={16} tintColorClassName="accent-icon-muted" />
                  <Text className="text-sm font-t3-medium">{gt("Recent briefing")}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Needs my attention")}
                  onPress={() => state.shortcut("attention")}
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
      </View>
      {environmentId ? (
        <ThreadComposer
          selectedThread={null}
          draftKey={state.draftKey}
          editorRef={state.editorRef}
          environmentId={environmentId}
          environmentLabel={null}
          serverConfig={state.config}
          // The Assistant never queues a message for later; Send just waits for its computer.
          connectionState="connected"
          canOperateThread={!state.sendDisabled}
          placeholder={gt("Ask Assistant")}
          bottomInset={bottomInset}
          // The next message can be written while the Assistant works; Send waits for its reply.
          interactionLocked={!history.ready}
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
      {mail && editingMail === mail.key ? (
        <MailDraftSheet
          draft={mail.draft}
          onSave={state.reviseMail}
          onClose={() => setEditingMail(null)}
        />
      ) : null}
    </>
  );
}

function greeting(gt: ReturnType<typeof useGT>) {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return gt("Good morning", { $context: "Assistant greeting" });
  if (hour >= 12 && hour < 18) return gt("Good afternoon", { $context: "Assistant greeting" });
  return gt("Good evening", { $context: "Assistant greeting" });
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
