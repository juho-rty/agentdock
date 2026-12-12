import { LegendList } from "@legendapp/list/react-native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import { useGT } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import type { Conversation } from "./assistantHistory";

export function AssistantAnswer({
  session,
  open,
}: {
  readonly session: Conversation;
  readonly open: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  return (
    <LegendList
      key={session.id}
      renderScrollComponent={NativeScrollView}
      className="flex-1"
      estimatedItemSize={170}
      initialScrollAtEnd
      alignItemsAtEnd
      maintainScrollAtEnd
      extraData={styles.nativeTextStyle}
      data={session.turns}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <View className="gap-2 py-3">
          <View className="max-w-[90%] self-end rounded-2xl bg-card px-4 py-3">
            <Text selectable className="text-base">
              {item.request}
            </Text>
            {item.links.map((link) => (
              <Pressable
                key={scopedThreadKey(link.environmentId, link.threadId)}
                accessibilityRole="link"
                onPress={() => open(link)}
                className="mt-1 min-h-11 flex-row items-center gap-1.5 border-t border-border pt-1"
              >
                <SymbolView
                  name="arrow.up.right"
                  size={13}
                  tintColorClassName="accent-icon-muted"
                />
                <Text
                  className="shrink text-xs font-t3-medium text-foreground-muted"
                  numberOfLines={2}
                >
                  {link.label}
                </Text>
              </Pressable>
            ))}
          </View>
          {item.answer ? (
            <SelectableMarkdownText
              markdown={item.answer}
              writingDirection={markdownProseDirection(item.answer)}
              textStyle={styles.nativeTextStyle}
              onLinkPress={(href) => {
                if (/^https?:\/\//i.test(href)) void tryOpenExternalUrl(href, "markdown-link");
              }}
            />
          ) : null}
          {item.handoff ? (
            <Pressable
              onPress={() => {
                if (item.handoff) open(item.handoff);
              }}
              accessibilityRole="link"
              className="min-h-12 flex-row items-center gap-2 rounded-xl border border-border bg-card px-3 py-2"
            >
              <SymbolView
                name={item.handoff.mode === "agent" ? "robot" : "text.bubble"}
                size={17}
                tintColorClassName="accent-icon"
              />
              <Text className="flex-1 text-sm font-t3-medium">
                {item.handoff.mode === "agent" ? gt("Open Agent task") : gt("Open chat")}
              </Text>
              <SymbolView name="arrow.up.right" size={14} tintColorClassName="accent-icon-muted" />
            </Pressable>
          ) : null}
        </View>
      )}
    />
  );
}
