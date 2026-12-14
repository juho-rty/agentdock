import type {
  AssistantBriefing,
  AssistantBriefingSuggestion,
} from "@t3tools/shared/assistantBriefing";
import { assistantDayPeriod } from "@t3tools/shared/assistantBriefing";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { AssistantBoatArt } from "./AssistantArt";

export function useAssistantGreeting(name: string | null, now: Date) {
  const gt = useGT();
  const period = assistantDayPeriod(now.getHours());
  if (name) {
    if (period === "morning") return gt("Good morning, {name}!", { name });
    if (period === "afternoon") return gt("Good afternoon, {name}!", { name });
    return gt("Good evening, {name}!", { name });
  }
  if (period === "morning") return gt("Good morning!", { $context: "Assistant greeting" });
  if (period === "afternoon") return gt("Good afternoon!", { $context: "Assistant greeting" });
  return gt("Good evening!", { $context: "Assistant greeting" });
}

/** The Assistant's briefing: a greeting, the day in a line or two, then tasks to open. */
export function AssistantBriefingCard(props: {
  readonly briefing: AssistantBriefing;
  /** When the briefing was written; the start screen passes nothing and greets for now. */
  readonly at?: number | null;
  readonly doneTaskIds: ReadonlySet<string>;
  readonly onOpen: (suggestion: AssistantBriefingSuggestion) => void;
}) {
  const [openedAt] = useState(Date.now);
  const time = new Date(props.at ?? openedAt);
  const greeting = useAssistantGreeting(props.briefing.name, time);
  return (
    <View className="gap-3 rounded-[26px] bg-grouped-card px-5 py-5">
      <AssistantBoatArt evening={assistantDayPeriod(time.getHours()) === "evening"} />
      <View className="gap-1.5">
        <Text
          accessibilityRole="header"
          className="text-[18px] leading-6 font-t3-bold text-foreground"
        >
          {greeting}
        </Text>
        {props.briefing.summary ? (
          <Text className="text-[15.5px] leading-[23px] text-foreground">
            {props.briefing.summary}
          </Text>
        ) : null}
      </View>
      {props.briefing.suggestions.length > 0 ? (
        <View className="gap-3.5 pt-1">
          {props.briefing.suggestions.map((suggestion) => (
            <BriefingSuggestion
              key={suggestion.taskId ?? suggestion.title}
              suggestion={suggestion}
              done={suggestion.taskId !== null && props.doneTaskIds.has(suggestion.taskId)}
              onOpen={props.onOpen}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function BriefingSuggestion(props: {
  readonly suggestion: AssistantBriefingSuggestion;
  readonly done: boolean;
  readonly onOpen: (suggestion: AssistantBriefingSuggestion) => void;
}) {
  const gt = useGT();
  const { suggestion, done } = props;
  return (
    <View className="flex-row gap-2 pl-1">
      <Text accessible={false} className="text-base leading-6 text-foreground">
        •
      </Text>
      <View className="min-w-0 flex-1 gap-0.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            done ? gt("{title}, done", { title: suggestion.title }) : suggestion.title
          }
          accessibilityHint={gt("Opens the task")}
          onPress={() => props.onOpen(suggestion)}
          className="flex-row items-start gap-1.5 active:opacity-60"
        >
          <View className="pt-[5px]">
            <SymbolView
              name={done ? "checkmark.circle" : "bubble.left"}
              size={14}
              tintColorClassName={done ? "accent-icon-muted" : "accent-primary-text"}
            />
          </View>
          <Text
            className={
              done
                ? "min-w-0 flex-1 text-base leading-6 text-foreground-muted"
                : "min-w-0 flex-1 text-base leading-6 text-primary-text"
            }
            style={{ textDecorationLine: done ? "line-through" : "underline" }}
          >
            {suggestion.title}
          </Text>
        </Pressable>
        {suggestion.detail ? (
          <Text numberOfLines={4} className="text-base leading-6 text-foreground">
            {suggestion.detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
