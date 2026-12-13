import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { CHAT_LIST_ANCHOR_OFFSET } from "@t3tools/shared/chatList";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ControlPill } from "../../components/ui/ControlPill";
import { Menu } from "../../components/ui/Menu";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { ShimmeringWorkContent } from "../threads/thread-work-log";
import { AssistantAvatar } from "./AssistantAvatar";
import type { AssistantTurn } from "./assistantHistory";
import { destinationKey, type Destination } from "./useAssistantCatalog";
import type { PendingTurn } from "./useAssistantConversation";

type Row = {
  readonly id: string;
  readonly request: string;
  readonly turn: AssistantTurn | null;
  readonly pending: PendingTurn | null;
};

// Like the thread feed: the end stays in view as rows arrive and measure.
const FOLLOW_END = { animated: false, on: { dataChange: true, itemLayout: true, layout: true } };

/** The Assistant's messages, shown like a thread: the request in a bubble, then the reply. */
export function AssistantConversation(props: {
  readonly turns: readonly AssistantTurn[];
  readonly pending: PendingTurn | null;
  readonly listKey: number;
  readonly anchorId: string | null;
  readonly open: (ref: ScopedThreadRef) => void;
  readonly start: () => void;
  readonly edit: () => void;
  readonly choose: (destination: Destination) => void;
  readonly choices: readonly Destination[];
  readonly computerLabels: Readonly<Record<EnvironmentId, string>>;
  readonly startDisabled: boolean;
}) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  const listRef = useRef<LegendListRef | null>(null);
  const pendingId = props.pending?.id ?? null;
  const { anchorId } = props;
  // A reply arrives whole rather than streaming in, so following the end would open it at its
  // last lines. Once it lands, its request moves to the top and the reply reads from the start.
  const [reveal, setReveal] = useState<string | null>(null);
  const [seenPending, setSeenPending] = useState(pendingId);
  if (seenPending !== pendingId) {
    setSeenPending(pendingId);
    setReveal(
      !pendingId && seenPending && props.turns.at(-1)?.id === seenPending ? seenPending : null,
    );
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings a follow-up into view even when the reader had scrolled up to read; a new conversation's first message anchors itself
  useEffect(() => {
    if (!pendingId || pendingId === anchorId) return;
    const frame = requestAnimationFrame(() => {
      void listRef.current?.scrollToEnd({ animated: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingId, anchorId]);

  const revealRow = (index: number) => {
    requestAnimationFrame(() => {
      void listRef.current?.scrollToIndex({
        index,
        viewPosition: 0,
        viewOffset: CHAT_LIST_ANCHOR_OFFSET,
        animated: true,
      });
      setReveal(null);
    });
  };
  const rows: Row[] = props.turns.map((turn) => ({
    id: turn.id,
    request: turn.request,
    turn,
    pending: null,
  }));
  if (props.pending)
    rows.push({
      id: props.pending.id,
      request: props.pending.request,
      turn: null,
      pending: props.pending,
    });
  const lastId = rows.at(-1)?.id;
  // As in a thread, a new conversation's first message moves to the top and its reply fills in below.
  const anchorIndex = anchorId ? rows.findIndex((row) => row.id === anchorId) : -1;
  const place = (d: Destination) =>
    d.kind === "project" && d.project
      ? d.project.title
      : d.kind === "chat"
        ? gt("Chat", { $context: "where an Assistant handoff starts, a separate chat" })
        : gt("Scratch");
  const computer = (d: Destination) => props.computerLabels[d.environmentId] ?? d.label;
  return (
    <LegendList
      ref={listRef}
      key={props.listKey}
      renderScrollComponent={NativeScrollView}
      className="flex-1"
      estimatedItemSize={170}
      initialScrollAtEnd
      alignItemsAtEnd
      {...(anchorIndex >= 0
        ? { anchoredEndSpace: { anchorIndex, anchorOffset: CHAT_LIST_ANCHOR_OFFSET } }
        : {})}
      maintainScrollAtEnd={reveal ? false : FOLLOW_END}
      extraData={[
        styles.nativeTextStyle,
        props.startDisabled,
        props.choices,
        props.computerLabels,
        reveal,
      ]}
      data={rows}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      keyExtractor={(row) => row.id}
      renderItem={({ item, index }) => {
        const { turn, pending } = item;
        const proposal = pending?.proposal ?? null;
        const agent = proposal?.mode === "agent";
        const status = pending?.searching ? gt("Searching…") : gt("Thinking");
        const target = proposal?.destination ?? null;
        return (
          <View
            className="gap-2 py-3"
            onLayout={item.id === reveal ? () => revealRow(index) : undefined}
          >
            <View className="max-w-[85%] self-end rounded-[20px] bg-user-bubble px-3.5 py-2.5">
              <Text selectable className="text-base text-user-bubble-foreground">
                {item.request}
              </Text>
            </View>
            {turn?.answer ? (
              <SelectableMarkdownText
                markdown={turn.answer}
                writingDirection={markdownProseDirection(turn.answer)}
                textStyle={styles.nativeTextStyle}
                onLinkPress={(href) => {
                  if (/^https?:\/\//i.test(href)) void tryOpenExternalUrl(href, "markdown-link");
                }}
              />
            ) : null}
            {turn?.links.length ? (
              <View>
                {turn.links.map((link) => (
                  <Pressable
                    key={scopedThreadKey(link.environmentId, link.threadId)}
                    accessibilityRole="link"
                    accessibilityLabel={link.label}
                    onPress={() => props.open(link)}
                    className="min-h-10 flex-row items-center gap-1.5 active:opacity-60"
                  >
                    <SymbolView
                      name="arrow.up.right"
                      size={13}
                      tintColorClassName="accent-icon-muted"
                    />
                    <Text
                      className="shrink text-xs font-t3-medium text-foreground-muted"
                      numberOfLines={1}
                    >
                      {link.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {turn?.handoff ? (
              <Pressable
                onPress={() => {
                  if (turn.handoff) props.open(turn.handoff);
                }}
                accessibilityRole="link"
                className="min-h-12 flex-row items-center gap-2 rounded-xl border border-border bg-card px-3 py-2"
              >
                <SymbolView
                  name={turn.handoff.mode === "agent" ? "robot" : "text.bubble"}
                  size={17}
                  tintColorClassName="accent-icon"
                />
                <Text className="flex-1 text-sm font-t3-medium">
                  {turn.handoff.mode === "agent" ? gt("Open Agent task") : gt("Open chat")}
                </Text>
                <SymbolView
                  name="arrow.up.right"
                  size={14}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
            ) : null}
            {turn && item.id === lastId ? (
              // The Assistant signs its latest reply with its icon.
              <View className="pt-1">
                <AssistantAvatar size={20} />
              </View>
            ) : null}
            {pending && !proposal ? (
              <View
                accessible
                accessibilityLabel={status}
                className="min-h-8 flex-row items-center gap-2"
              >
                <AssistantAvatar size={22} working />
                <ShimmeringWorkContent
                  icon="brain"
                  iconSubtleColor="transparent"
                  label={status}
                  showIcon={false}
                />
              </View>
            ) : null}
            {proposal && target ? (
              <View className="gap-3 rounded-2xl border border-border bg-card p-3">
                <View className="flex-row items-center gap-2">
                  <AssistantAvatar size={22} />
                  <Text className="flex-1 text-sm font-t3-medium">
                    {agent ? gt("Hand this to an Agent?") : gt("Continue in a separate chat?")}
                  </Text>
                </View>
                <Menu
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={gt("Where to start: {place} on {computer}", {
                    place: place(target),
                    computer: computer(target),
                  })}
                  actions={props.choices.map((choice) => ({
                    id: destinationKey(choice),
                    title: place(choice),
                    subtitle: computer(choice),
                    state:
                      destinationKey(choice) === destinationKey(target)
                        ? ("on" as const)
                        : ("off" as const),
                  }))}
                  onPressAction={({ nativeEvent }) => {
                    const next = props.choices.find(
                      (choice) => destinationKey(choice) === nativeEvent.event,
                    );
                    if (next) props.choose(next);
                  }}
                >
                  <View className="min-h-10 flex-row items-center gap-1.5 rounded-xl bg-subtle px-3 py-2">
                    <SymbolView
                      name={target.kind === "chat" ? "text.bubble" : "folder"}
                      size={14}
                      tintColorClassName="accent-icon-muted"
                    />
                    <Text className="shrink text-sm font-t3-medium" numberOfLines={1}>
                      {place(target)}
                    </Text>
                    <SymbolView
                      name="desktopcomputer"
                      size={13}
                      tintColorClassName="accent-icon-muted"
                    />
                    <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
                      {computer(target)}
                    </Text>
                    <View className="flex-1" />
                    <SymbolView
                      name="chevron.down"
                      size={12}
                      tintColorClassName="accent-icon-muted"
                    />
                  </View>
                </Menu>
                <View className="flex-row justify-end gap-2">
                  <ControlPill variant="pill" label={gt("Edit")} onPress={props.edit} />
                  <ControlPill
                    variant="primary"
                    label={agent ? gt("Start task") : gt("Start chat")}
                    disabled={props.startDisabled}
                    onPress={props.start}
                  />
                </View>
              </View>
            ) : null}
          </View>
        );
      }}
    />
  );
}
