import { LegendList } from "@legendapp/list/react-native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { CHAT_LIST_ANCHOR_OFFSET } from "@t3tools/shared/chatList";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { useGT } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ControlPill } from "../../components/ui/ControlPill";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { ShimmeringWorkContent } from "../threads/thread-work-log";
import type { AssistantTurn } from "./assistantHistory";
import type { PendingTurn } from "./useAssistantConversation";

type Row = {
  readonly id: string;
  readonly request: string;
  readonly turn: AssistantTurn | null;
  readonly pending: PendingTurn | null;
};

// An opened conversation lands on its end and stays there while its rows measure.
const FOLLOW_END = { animated: false, on: { dataChange: true, itemLayout: true, layout: true } };
// After a send, a new row still scrolls into place, but a long reply keeps its start in view.
const FOLLOW_SENT = { animated: false, on: { dataAppend: true, layout: true } };

/** The Assistant's messages, shown like a thread: the request in a bubble, then the reply. */
export function AssistantConversation(props: {
  readonly turns: readonly AssistantTurn[];
  readonly pending: PendingTurn | null;
  readonly listKey: number;
  readonly anchorId: string | null;
  readonly open: (ref: ScopedThreadRef) => void;
  readonly start: () => void;
  readonly edit: () => void;
  readonly startDisabled: boolean;
}) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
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
  // Like the thread feed: the sent message moves to the top and its reply fills in below it.
  const anchorIndex = props.anchorId ? rows.findIndex((row) => row.id === props.anchorId) : -1;
  return (
    <LegendList
      key={props.listKey}
      renderScrollComponent={NativeScrollView}
      className="flex-1"
      estimatedItemSize={170}
      initialScrollAtEnd
      alignItemsAtEnd
      {...(anchorIndex >= 0
        ? { anchoredEndSpace: { anchorIndex, anchorOffset: CHAT_LIST_ANCHOR_OFFSET } }
        : {})}
      maintainScrollAtEnd={anchorIndex >= 0 ? FOLLOW_SENT : FOLLOW_END}
      extraData={[styles.nativeTextStyle, props.startDisabled]}
      data={rows}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      keyExtractor={(row) => row.id}
      renderItem={({ item }) => {
        const { turn, pending } = item;
        const proposal = pending?.proposal ?? null;
        const agent = proposal?.mode === "agent";
        const status = pending?.searching ? gt("Searching…") : gt("Thinking");
        return (
          <View className="gap-2 py-3">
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
            {pending && !proposal ? (
              <View
                accessible
                accessibilityLabel={status}
                className="min-h-8 flex-row items-center gap-1.5"
              >
                {/* The thread's thinking row, with its icon tinted by class instead of a theme read. */}
                <View className="h-6 w-6 shrink-0 items-center justify-center">
                  <SymbolView
                    name={pending.searching ? "magnifyingglass" : "brain"}
                    size={14}
                    weight="medium"
                    type="monochrome"
                    tintColorClassName="accent-icon-subtle"
                  />
                </View>
                <ShimmeringWorkContent
                  icon="brain"
                  iconSubtleColor="transparent"
                  label={status}
                  showIcon={false}
                />
              </View>
            ) : null}
            {proposal ? (
              <View className="gap-3 rounded-2xl border border-border bg-card p-3">
                <View className="flex-row items-center gap-2">
                  <SymbolView
                    name={agent ? "robot" : "text.bubble"}
                    size={17}
                    tintColorClassName="accent-icon"
                  />
                  <Text className="flex-1 text-sm font-t3-medium">
                    {agent
                      ? gt("Start this as an Agent task?")
                      : gt("Start this as a separate chat?")}
                  </Text>
                </View>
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
