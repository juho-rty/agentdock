import type {
  AssistantBriefing,
  AssistantBriefingSuggestion,
  AssistantBriefingSuggestionKind,
} from "@t3tools/shared/assistantBriefing";
import { assistantDayPeriod } from "@t3tools/shared/assistantBriefing";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

const SUGGESTION_ICONS: Record<AssistantBriefingSuggestionKind, AppSymbolName> = {
  mail: "envelope",
  calendar: "calendar.badge.clock",
  code: "chevron.left.forwardslash.chevron.right",
  research: "magnifyingglass",
  task: "bubble.left",
};

export function useAssistantGreeting(name: string | null, now: Date) {
  const gt = useGT();
  const period = assistantDayPeriod(now.getHours());
  if (name) {
    if (period === "morning") return gt("Good morning, {name}", { name });
    if (period === "afternoon") return gt("Good afternoon, {name}", { name });
    return gt("Good evening, {name}", { name });
  }
  if (period === "morning") return gt("Good morning", { $context: "Assistant greeting" });
  if (period === "afternoon") return gt("Good afternoon", { $context: "Assistant greeting" });
  return gt("Good evening", { $context: "Assistant greeting" });
}

/** The Assistant's briefing: a greeting, the day in a line or two, then tasks to start. */
export function AssistantBriefingCard(props: {
  readonly briefing: AssistantBriefing;
  /** Shown on the start screen; briefings inside the conversation omit it. */
  readonly greeting?: string | undefined;
  /** Picks the illustration for the time of day; briefings inside the conversation omit it. */
  readonly now?: Date | undefined;
  readonly disabled?: boolean;
  readonly onStart: (suggestion: AssistantBriefingSuggestion) => void;
}) {
  const evening = props.now !== undefined && assistantDayPeriod(props.now.getHours()) === "evening";
  return (
    <View className="gap-3 rounded-[28px] bg-subtle px-5 py-5">
      <View
        accessible={false}
        className="size-11 items-center justify-center rounded-2xl border border-border/70 bg-card"
      >
        <SymbolView
          name={evening ? "moon" : "sun.max"}
          size={20}
          tintColorClassName="accent-icon-muted"
        />
      </View>
      {props.greeting || props.briefing.summary ? (
        <View className="gap-1">
          {props.greeting ? (
            <Text accessibilityRole="header" className="text-lg font-t3-bold text-foreground">
              {props.greeting}
            </Text>
          ) : null}
          {props.briefing.summary ? (
            <Text className="text-base leading-6 text-foreground">{props.briefing.summary}</Text>
          ) : null}
        </View>
      ) : null}
      {props.briefing.suggestions.length > 0 ? (
        <View className="gap-4 pt-1">
          {props.briefing.suggestions.map((suggestion) => (
            <View key={suggestion.title} className="flex-row gap-2.5">
              <View className="pt-1">
                <SymbolView
                  name={SUGGESTION_ICONS[suggestion.kind]}
                  size={15}
                  tintColorClassName="accent-primary-text"
                />
              </View>
              <View className="min-w-0 flex-1 gap-1">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={suggestion.title}
                  accessibilityHint={suggestion.detail || undefined}
                  disabled={props.disabled}
                  onPress={() => props.onStart(suggestion)}
                  className={cn("active:opacity-60", props.disabled && "opacity-60")}
                >
                  <Text
                    className="text-base leading-6 font-t3-medium text-primary-text"
                    style={{ textDecorationLine: "underline" }}
                  >
                    {suggestion.title}
                  </Text>
                </Pressable>
                {suggestion.detail ? (
                  <Text numberOfLines={3} className="text-sm leading-5 text-foreground-muted">
                    {suggestion.detail}
                  </Text>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function AssistantDisclaimer() {
  const gt = useGT();
  return (
    <Text className="px-1 text-xs text-foreground-muted">
      {gt("Assistant is AI and can make mistakes.")}
    </Text>
  );
}

/** The phone layout's tab bar, for presentations without the workspace tab bar beneath. */
export function AssistantBottomBar(props: {
  readonly view: "chat" | "tasks" | "history";
  readonly ready: boolean;
  readonly onChat: () => void;
  readonly onTasks: () => void;
  readonly onCompose: () => void;
  readonly onComputers: () => void;
}) {
  const gt = useGT();
  const tab = (
    key: string,
    icon: AppSymbolName,
    label: string,
    active: boolean,
    onPress: () => void,
    disabled = false,
  ) => (
    <Pressable
      key={key}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={cn(
        "h-11 flex-1 items-center justify-center rounded-full",
        active ? "bg-subtle" : "active:opacity-60",
        disabled && "opacity-50",
      )}
    >
      <SymbolView
        name={icon}
        size={19}
        tintColorClassName={active ? "accent-icon" : "accent-icon-muted"}
      />
    </Pressable>
  );
  return (
    <View className="flex-row items-center gap-2.5">
      <View
        accessibilityRole="tablist"
        className="flex-1 flex-row gap-1 rounded-full border border-border/80 bg-card p-1"
      >
        {tab("chat", "bubble.left", gt("Chat"), props.view === "chat", props.onChat)}
        {tab(
          "tasks",
          "checkmark.circle",
          gt("Tasks"),
          props.view === "tasks",
          props.onTasks,
          !props.ready,
        )}
        {tab(
          "compose",
          "square.and.pencil",
          gt("New conversation"),
          false,
          props.onCompose,
          !props.ready,
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Computers")}
        onPress={props.onComputers}
        className="size-[52px] items-center justify-center rounded-full border border-border/80 bg-card active:opacity-60"
      >
        <SymbolView name="laptopcomputer" size={20} tintColorClassName="accent-icon" />
      </Pressable>
    </View>
  );
}
