import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import type { EnvironmentId, ModelSelection, ScopedThreadRef } from "@t3tools/contracts";
import { CHAT_LIST_ANCHOR_OFFSET } from "@t3tools/shared/chatList";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { GlassView } from "expo-glass-effect";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { ComposerSurface, useComposerChrome } from "../../components/ComposerSurface";
import { ComposerInlineControl } from "../../components/ComposerToolbar";
import {
  ProviderIcon,
  ProviderInstanceIcon,
  providerInstanceNameLabel,
} from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { sameModel } from "../../lib/assistantHandoff";
import { groupByProvider, type ModelOption } from "../../lib/modelOptions";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ShimmeringWorkContent } from "../threads/thread-work-log";
import { MailDraftCard, MailFields } from "./AssistantMail";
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
  readonly sendMail: () => void;
  readonly cancelMail: () => void;
  readonly editMail: () => void;
  readonly mailSending: boolean;
  readonly sendMailDisabled: boolean;
}) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  // The proposal is drawn like the composer below it: the same glass panel and controls.
  const chrome = useComposerChrome();
  const panel = useAppearancePreferences().themeVariables["--color-composer-panel"];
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
  // Named as the composer's model control names it: the short name, or the account when two
  // accounts share a provider's glyph.
  const modelOption =
    props.models.find((option) => sameModel(option.selection, props.model)) ?? null;
  const badge = modelOption?.providerBadge;
  const modelName = modelOption ? (modelOption.shortName ?? modelOption.label) : gt("Choose model");
  const accountName =
    modelOption && badge
      ? providerInstanceNameLabel({
          provider: modelOption.providerDriver,
          iconUrl: modelOption.providerIconUrl,
          displayName: badge.displayName,
          showBadge: badge.showBadge,
        })
      : null;
  const modelLabel = [
    modelOption?.label ?? gt("Choose model"),
    badge?.showBadge && badge.displayName,
  ]
    .filter(Boolean)
    .join(", ");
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
        props.mailSending,
        props.sendMailDisabled,
        chrome.borderRadius,
        panel,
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
        const mail = pending?.mail ?? null;
        const status = pending?.reading
          ? gt("Checking your mail…")
          : pending?.searching
            ? gt("Searching…")
            : gt("Thinking");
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
            {turn?.mail ? (
              <View className="rounded-[20px] border border-border bg-card px-4 py-3">
                <MailFields mail={turn.mail} />
              </View>
            ) : null}
            {turn?.mail?.url ? (
              <GlassLink
                icon="envelope"
                label={gt("Open in Gmail")}
                onPress={() => {
                  if (turn.mail?.url) void tryOpenExternalUrl(turn.mail.url, "assistant-mail");
                }}
              />
            ) : null}
            {turn?.handoff ? (
              <GlassLink
                icon={turn.handoff.mode === "agent" ? "hammer" : "bubble.left.and.bubble.right"}
                label={turn.handoff.mode === "agent" ? gt("Open Agent task") : gt("Open chat")}
                onPress={() => {
                  if (turn.handoff) props.open(turn.handoff);
                }}
              />
            ) : null}
            {pending && !proposal && !mail ? (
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
              <ComposerSurface
                animateLayout={false}
                style={{
                  borderRadius: chrome.borderRadius,
                  borderCurve: "circular",
                  overflow: "hidden",
                  paddingVertical: 6,
                }}
              >
                <View className="flex-row items-center gap-2 px-4 pt-2">
                  <SymbolView
                    name={agent ? "hammer" : "bubble.left.and.bubble.right"}
                    size={15}
                    tintColorClassName="accent-icon"
                  />
                  <Text className="flex-1 font-t3-medium text-base text-foreground">
                    {agent ? gt("Hand this to an Agent?") : gt("Continue in a separate chat?")}
                  </Text>
                </View>
                {/* A native menu opens on a tap; the controls inside only show the choice, so
                    they take no touches of their own. */}
                <View className="flex-row items-center gap-1 px-2">
                  <View className="min-w-0 shrink">
                    <Menu
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel={gt("Where to start: {place} on {computer}", {
                        place: place(target),
                        computer: computer(target),
                      })}
                      style={{ maxWidth: "100%" }}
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
                      <ComposerInlineControl
                        static
                        emphasized
                        icon={target.kind === "chat" ? "text.bubble" : "folder"}
                        label={place(target)}
                        maxWidth="100%"
                        suffix={
                          <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                            {computer(target)}
                          </Text>
                        }
                      />
                    </Menu>
                  </View>
                  <View className="min-w-0 shrink">
                    <Menu
                      accessible
                      accessibilityRole="button"
                      accessibilityLabel={gt("Model for this task: {model}", {
                        model: modelLabel,
                      })}
                      style={{ maxWidth: "100%" }}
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
                        const next = props.models.find(
                          (option) => option.key === nativeEvent.event,
                        );
                        if (next) props.chooseModel(next.selection);
                      }}
                    >
                      <ComposerInlineControl
                        static
                        emphasized
                        icon={modelOption ? undefined : "cube"}
                        renderIcon={
                          modelOption
                            ? (size) =>
                                badge?.showBadge ? (
                                  <ProviderInstanceIcon
                                    iconUrl={modelOption.providerIconUrl}
                                    provider={modelOption.providerDriver}
                                    displayName={badge.displayName}
                                    accentColor={badge.accentColor}
                                    showBadge
                                    surfaceColor={panel}
                                    size={size}
                                  />
                                ) : (
                                  <ProviderIcon
                                    iconUrl={modelOption.providerIconUrl}
                                    provider={modelOption.providerDriver}
                                    size={size}
                                  />
                                )
                            : undefined
                        }
                        label={accountName ?? modelName}
                        labelEllipsizeMode={accountName ? "middle" : undefined}
                        maxWidth="100%"
                        suffix={
                          accountName ? (
                            <Text className="text-sm text-foreground-muted" numberOfLines={1}>
                              {modelName}
                            </Text>
                          ) : undefined
                        }
                      />
                    </Menu>
                  </View>
                </View>
                <View className="flex-row items-center justify-end gap-1 px-2 pb-1">
                  <ComposerInlineControl
                    emphasized
                    icon="pencil"
                    label={gt("Edit")}
                    showChevron={false}
                    onPress={props.edit}
                  />
                  <Button
                    size="compact"
                    tone="primary"
                    icon="arrow.up"
                    label={agent ? gt("Start task") : gt("Start chat")}
                    disabled={props.startDisabled}
                    onPress={props.start}
                  />
                </View>
              </ComposerSurface>
            ) : null}
            {mail ? (
              <MailDraftCard
                draft={mail.draft}
                sending={props.mailSending}
                sendDisabled={props.sendMailDisabled}
                send={props.sendMail}
                cancel={props.cancelMail}
                edit={props.editMail}
              />
            ) : null}
          </View>
        );
      }}
    />
  );
}

/** A link to the started task: a glass capsule like the thread's floating working control. */
function GlassLink(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly onPress: () => void;
}) {
  const dark = useAppearancePreferences().themeAppearance === "dark";
  const content = (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      className="h-11 flex-row items-center gap-2 px-4 active:opacity-70"
    >
      <SymbolView name={props.icon} size={15} tintColorClassName="accent-icon" />
      <Text className="shrink font-t3-medium text-sm text-foreground" numberOfLines={1}>
        {props.label}
      </Text>
      <SymbolView name="chevron.right" size={11} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
  return NATIVE_LIQUID_GLASS_SUPPORTED ? (
    <GlassView
      colorScheme={dark ? "dark" : "light"}
      glassEffectStyle="regular"
      isInteractive
      style={{ alignSelf: "flex-start", borderRadius: 22, overflow: "hidden" }}
    >
      {content}
    </GlassView>
  ) : (
    <View className="self-start overflow-hidden rounded-full border border-border bg-glass-fallback shadow-md shadow-black/10">
      {content}
    </View>
  );
}
