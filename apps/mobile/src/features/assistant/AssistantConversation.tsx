import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import type { EnvironmentId, ModelSelection, ScopedThreadRef } from "@t3tools/contracts";
import { CHAT_LIST_ANCHOR_OFFSET } from "@t3tools/shared/chatList";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import {
  LiquidMetalButton,
  LiquidMetalSurface,
  liquidMetalForeground,
  useLiquidMetalFinish,
  type LiquidMetalFinish,
} from "../../components/ui/LiquidMetal";
import { Menu } from "../../components/ui/Menu";
import { sameModel } from "../../lib/assistantHandoff";
import { groupByProvider, type ModelOption } from "../../lib/modelOptions";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { ShimmeringWorkContent } from "../threads/thread-work-log";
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
// How close to the end still counts as reading the latest message.
const END_SLOP = 48;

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
  readonly models: readonly ModelOption[];
  readonly model: ModelSelection | null;
  readonly chooseModel: (selection: ModelSelection) => void;
  readonly startDisabled: boolean;
}) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  const quiet = useLiquidMetalFinish(false);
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
  const revealed = useRef<string | null>(null);
  // Kept from scrolling: whether the reader was at the end before a new message changed it.
  const atEnd = useRef(true);

  // At the end, the list follows a sent message by itself. A reader who had scrolled up jumps to
  // it at once: an animated scroll aims at the unmeasured row while the keyboard lowers, so it
  // overshoots the real end and springs back. A new conversation's first message anchors itself.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings a follow-up into view when the reader had scrolled up to read
  useEffect(() => {
    if (!pendingId || pendingId === anchorId || atEnd.current) return;
    atEnd.current = true;
    void listRef.current?.scrollToEnd({ animated: false });
  }, [pendingId, anchorId]);

  const revealRow = (id: string, index: number) => {
    if (revealed.current === id) return;
    revealed.current = id;
    requestAnimationFrame(() => {
      const list = listRef.current;
      const done = () => setReveal((current) => (current === id ? null : current));
      if (!list) return done();
      // End following resumes only once the reply has scrolled into place.
      void list
        .scrollToIndex({
          index,
          viewPosition: 0,
          viewOffset: CHAT_LIST_ANCHOR_OFFSET,
          animated: true,
        })
        .finally(done);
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
  // As in a thread, a new conversation's first message moves to the top and its reply fills in below.
  const anchorIndex = anchorId ? rows.findIndex((row) => row.id === anchorId) : -1;
  const place = (d: Destination) =>
    d.kind === "project" && d.project
      ? d.project.title
      : d.kind === "chat"
        ? gt("Chat", { $context: "where an Assistant handoff starts, a separate chat" })
        : gt("Scratch");
  const computer = (d: Destination) => props.computerLabels[d.environmentId] ?? d.label;
  const modelOption =
    props.models.find((option) => sameModel(option.selection, props.model)) ?? null;
  const modelLabel = modelOption?.label ?? gt("Choose model");
  const providerLabel = modelOption?.providerBadge?.showBadge
    ? modelOption.providerBadge.displayName
    : (modelOption?.providerLabel ?? null);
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
      onScroll={(event) => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        atEnd.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - END_SLOP;
      }}
      scrollEventThrottle={32}
      extraData={[
        styles.nativeTextStyle,
        props.startDisabled,
        props.choices,
        props.computerLabels,
        props.models,
        props.model,
        quiet,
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
            onLayout={item.id === reveal ? () => revealRow(item.id, index) : undefined}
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
              <LiquidMetalButton
                accessibilityRole="link"
                style={{ alignSelf: "flex-start" }}
                icon={turn.handoff.mode === "agent" ? "hammer" : "bubble.left.and.bubble.right"}
                label={turn.handoff.mode === "agent" ? gt("Open Agent task") : gt("Open chat")}
                trailingIcon="arrow.up.right"
                onPress={() => {
                  if (turn.handoff) props.open(turn.handoff);
                }}
              />
            ) : null}
            {pending && !proposal ? (
              <View
                accessible
                accessibilityLabel={status}
                className="min-h-8 flex-row items-center"
              >
                <ShimmeringWorkContent
                  icon="brain"
                  iconSubtleColor="transparent"
                  label={status}
                  showIcon={false}
                />
              </View>
            ) : null}
            {proposal && target ? (
              <View className="gap-2.5 rounded-[24px] border border-border bg-card p-3.5">
                <View className="flex-row items-center gap-2.5 pb-0.5">
                  <LiquidMetalSurface
                    finish={quiet}
                    radius={15}
                    style={{
                      width: 30,
                      height: 30,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <SymbolView
                      name={agent ? "hammer" : "bubble.left.and.bubble.right"}
                      size={14}
                      tintColor={liquidMetalForeground(quiet)}
                    />
                  </LiquidMetalSurface>
                  <Text className="flex-1 font-t3-semibold" style={{ fontSize: 15 }}>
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
                  <MetalChoice
                    finish={quiet}
                    leading={
                      <SymbolView
                        name={target.kind === "chat" ? "text.bubble" : "folder"}
                        size={14}
                        tintColor={liquidMetalForeground(quiet)}
                      />
                    }
                    label={place(target)}
                    detail={computer(target)}
                  />
                </Menu>
                <Menu
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={gt("Model for this task: {model}", { model: modelLabel })}
                  actions={groupByProvider(props.models).map((group) => ({
                    id: "provider:" + group.providerKey,
                    title: group.providerLabel,
                    displayInline: true,
                    subactions: group.models.map((option) => ({
                      id: option.key,
                      title: option.label,
                      state: sameModel(option.selection, props.model)
                        ? ("on" as const)
                        : ("off" as const),
                    })),
                  }))}
                  onPressAction={({ nativeEvent }) => {
                    const next = props.models.find((option) => option.key === nativeEvent.event);
                    if (next) props.chooseModel(next.selection);
                  }}
                >
                  <MetalChoice
                    finish={quiet}
                    leading={
                      modelOption ? (
                        <ProviderIcon
                          provider={modelOption.providerDriver}
                          iconUrl={modelOption.providerIconUrl}
                          size={15}
                        />
                      ) : (
                        <SymbolView
                          name="cube"
                          size={14}
                          tintColor={liquidMetalForeground(quiet)}
                        />
                      )
                    }
                    label={modelLabel}
                    detail={providerLabel}
                  />
                </Menu>
                <View className="flex-row justify-end gap-2 pt-1">
                  <LiquidMetalButton icon="pencil" label={gt("Edit")} onPress={props.edit} />
                  <LiquidMetalButton
                    prominent
                    icon="play"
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

/** A menu trigger with a liquid metal face: what is chosen, and where it belongs. */
function MetalChoice(props: {
  readonly finish: LiquidMetalFinish;
  readonly leading: ReactNode;
  readonly label: string;
  readonly detail: string | null;
}) {
  const color = liquidMetalForeground(props.finish);
  return (
    <LiquidMetalSurface
      finish={props.finish}
      radius={14}
      style={{
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 12,
      }}
    >
      {props.leading}
      <Text
        className="shrink font-t3-semibold text-sm"
        style={{ color }}
        numberOfLines={1}
        maxFontSizeMultiplier={1.4}
      >
        {props.label}
      </Text>
      {props.detail ? (
        <Text
          className="shrink text-sm"
          style={{ color, opacity: 0.62 }}
          numberOfLines={1}
          maxFontSizeMultiplier={1.4}
        >
          {props.detail}
        </Text>
      ) : null}
      <View className="flex-1" />
      <View style={{ opacity: 0.6 }}>
        <SymbolView name="chevron.down" size={12} tintColor={color} />
      </View>
    </LiquidMetalSurface>
  );
}
