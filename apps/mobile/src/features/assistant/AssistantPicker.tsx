import { LegendList } from "@legendapp/list/react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { SymbolView } from "../../components/ui/AppSymbol";
import { relativeTime } from "../../lib/time";
import { MAX_SOURCES, sourceKey, type AssistantSource } from "./assistantRouting";
import { destinationKey, type Destination } from "./useAssistantCatalog";

export function SourcePicker(props: {
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly sources: readonly AssistantSource[];
  readonly selected: readonly AssistantSource[];
  readonly labels: Readonly<Record<string, string>>;
  readonly onChange: (sources: readonly AssistantSource[] | null) => void;
  readonly open: (ref: ScopedThreadRef) => void;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly automatic: boolean;
  readonly skip: (() => void) | undefined;
}) {
  const gt = useGT();
  const keys = new Set(props.selected.map(sourceKey));
  return (
    <View className="flex-1 gap-2">
      <AppTextInput
        value={props.query}
        onChangeText={props.setQuery}
        placeholder={gt("Search threads")}
        accessibilityLabel={gt("Search threads")}
        clearButtonMode="while-editing"
        returnKeyType="search"
        autoCorrect={false}
      />
      <View className="flex-row items-center gap-3">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: props.automatic }}
          onPress={() => props.onChange(null)}
          className="min-h-11 flex-row items-center gap-1.5"
        >
          <SymbolView
            name={props.automatic ? "checkmark.circle.fill" : "circle"}
            size={17}
            tintColorClassName="accent-icon"
          />
          <Text className="text-sm font-t3-medium">{gt("Auto")}</Text>
        </Pressable>
        <Text className="flex-1 text-center text-xs text-foreground-muted">
          {keys.size} / {MAX_SOURCES}
        </Text>
        <Pressable
          onPress={() => props.onChange([])}
          className="min-h-11 justify-center"
          accessibilityRole="button"
        >
          <Text className="text-sm font-t3-medium">{gt("Clear")}</Text>
        </Pressable>
      </View>
      {props.skip ? (
        <ControlPill
          variant="pill"
          label={gt("Continue without references")}
          onPress={props.skip}
        />
      ) : null}
      {props.pending || props.failed ? (
        <Text className="text-xs text-foreground-muted">
          {props.pending ? gt("Searching…") : gt("Some conversations could not be searched.")}
        </Text>
      ) : null}
      <LegendList
        renderScrollComponent={NativeScrollView}
        className="flex-1"
        estimatedItemSize={76}
        extraData={props.selected}
        data={props.sources}
        keyExtractor={sourceKey}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          props.pending ? undefined : (
            <Text className="py-8 text-center text-foreground-muted">{gt("No results")}</Text>
          )
        }
        renderItem={({ item }) => {
          const selected = keys.has(sourceKey(item));
          const disabled = !selected && keys.size >= MAX_SOURCES;
          return (
            <View className="flex-row items-center gap-2 border-b border-border">
              <Pressable
                disabled={disabled}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected, disabled }}
                className={
                  disabled
                    ? "flex-1 flex-row items-center gap-3 py-3 opacity-50"
                    : "flex-1 flex-row items-center gap-3 py-3"
                }
                onPress={() =>
                  props.onChange(
                    selected
                      ? props.selected.filter((other) => sourceKey(other) !== sourceKey(item))
                      : [...props.selected, item],
                  )
                }
              >
                <SymbolView
                  name={selected ? "checkmark.circle.fill" : "circle"}
                  size={22}
                  tintColorClassName={selected ? "accent-icon" : "accent-icon-muted"}
                />
                <View className="flex-1 gap-1">
                  <Text className="font-t3-medium" numberOfLines={2}>
                    {item.title}
                  </Text>
                  {item.match ? (
                    <Text className="text-sm text-foreground-muted" numberOfLines={2}>
                      {item.match.snippet}
                    </Text>
                  ) : null}
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {[
                      item.archived ? gt("Archived") : null,
                      item.projectTitle,
                      props.labels[item.environmentId],
                      relativeTime(item.updatedAt),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </View>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Open thread")}
                accessibilityHint={item.title}
                className="size-11 items-center justify-center"
                onPress={() => props.open({ environmentId: item.environmentId, threadId: item.id })}
              >
                <SymbolView
                  name="arrow.up.right"
                  size={17}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
            </View>
          );
        }}
      />
    </View>
  );
}

export function DestinationPicker(props: {
  readonly destinations: readonly Destination[];
  readonly selected: Destination | null;
  readonly onSelect: (target: Destination) => void;
}) {
  const gt = useGT();
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      className="flex-1"
      estimatedItemSize={64}
      extraData={props.selected}
      data={props.destinations}
      keyExtractor={destinationKey}
      keyboardShouldPersistTaps="handled"
      ListEmptyComponent={
        <Text className="py-8 text-center text-foreground-muted">
          {gt("Check the connection and permissions, then try again.")}
        </Text>
      }
      renderItem={({ item }) => {
        const selected =
          props.selected !== null && destinationKey(item) === destinationKey(props.selected);
        return (
          <Pressable
            className="min-h-14 flex-row items-center gap-3 border-b border-border py-3"
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => props.onSelect(item)}
          >
            <SymbolView
              name={
                item.kind === "chat"
                  ? "text.bubble"
                  : item.kind === "scratch"
                    ? "square.and.pencil"
                    : "folder"
              }
              size={19}
              tintColorClassName="accent-icon-muted"
            />
            <View className="flex-1 gap-1">
              <Text className="font-t3-medium">{item.label}</Text>
              {item.kind === "project" ? (
                <Text
                  className="text-xs text-foreground-muted"
                  numberOfLines={2}
                  ellipsizeMode="middle"
                >
                  {item.project?.workspaceRoot}
                </Text>
              ) : null}
            </View>
            {selected ? (
              <SymbolView name="checkmark" size={17} tintColorClassName="accent-icon" />
            ) : null}
          </Pressable>
        );
      }}
    />
  );
}

export function AttentionList(props: {
  readonly rows: readonly AssistantSource[];
  readonly labels: Readonly<Record<string, string>>;
  readonly open: (ref: ScopedThreadRef) => void;
  readonly summarize: () => void;
  readonly disconnected: boolean;
}) {
  const gt = useGT();
  return (
    <View className="flex-1 gap-2">
      {props.disconnected ? (
        <Text className="text-sm text-foreground-muted">
          {gt("Only connected computers are included.")}
        </Text>
      ) : null}
      <LegendList
        renderScrollComponent={NativeScrollView}
        className="flex-1"
        estimatedItemSize={80}
        data={props.rows}
        keyExtractor={sourceKey}
        ListEmptyComponent={
          <Text className="py-8 text-center text-foreground-muted">
            {gt("No conversations are waiting for your input.")}
          </Text>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => props.open({ environmentId: item.environmentId, threadId: item.id })}
            className="flex-row items-center gap-3 border-b border-border py-3 active:opacity-70"
          >
            <View className="flex-1 gap-1">
              <Text className="font-t3-medium" numberOfLines={2}>
                {item.title}
              </Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                {[
                  item.attention === "approval" ? gt("Needs approval") : gt("User input needed"),
                  item.projectTitle,
                  props.labels[item.environmentId],
                  relativeTime(item.updatedAt),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </View>
            <SymbolView name="arrow.up.right" size={17} tintColorClassName="accent-icon-muted" />
          </Pressable>
        )}
      />
      {props.rows.length > 0 ? (
        <ControlPill variant="primary" label={gt("Summarize requests")} onPress={props.summarize} />
      ) : null}
    </View>
  );
}
