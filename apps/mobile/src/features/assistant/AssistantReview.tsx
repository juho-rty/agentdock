import { useGT } from "gt-react-native";
import { ScrollView, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ControlPill } from "../../components/ui/ControlPill";
import type { AssistantExcerpt } from "./assistantContext";
import { sourceKey } from "./assistantRouting";

export function AssistantReview(props: {
  readonly request: string;
  readonly excerpts: readonly AssistantExcerpt[];
  readonly mode: "assistant" | "agent" | "chat";
  readonly labels: Readonly<Record<string, string>>;
  readonly confirm: () => void;
  readonly cancel: () => void;
  readonly disabled: boolean;
  readonly busy: boolean;
}) {
  const gt = useGT();
  const { mode } = props;
  const agent = mode === "agent";
  const transfer = mode !== "assistant";
  return (
    <View className="min-h-0 flex-1">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 py-3"
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-2 rounded-2xl border border-border bg-card p-4">
          {transfer ? (
            <View className="flex-row items-center gap-2">
              <SymbolView
                name={agent ? "robot" : "text.bubble"}
                size={18}
                tintColorClassName="accent-icon"
              />
              <Text className="flex-1 font-t3-semibold">
                {agent ? gt("Start task") : gt("Start chat")}
              </Text>
            </View>
          ) : null}
          <Text selectable className="text-base">
            {props.request}
          </Text>
        </View>
        {transfer ? null : (
          <>
            <Text className="text-sm leading-5 text-foreground-muted">
              {gt("Only these excerpts will be shared with Sonnet for this reply.")}
            </Text>
            {props.excerpts.map(({ source, messages }) => (
              <View className="gap-2 border-t border-border py-3" key={sourceKey(source)}>
                <Text className="font-t3-medium">{source.title}</Text>
                <Text className="text-xs text-foreground-muted">
                  {[
                    source.projectTitle,
                    props.labels[source.environmentId],
                    source.attention === "approval"
                      ? gt("Needs approval")
                      : source.attention
                        ? gt("User input needed")
                        : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <Text selectable className="text-sm leading-5">
                  {messages
                    .map((entry) =>
                      [entry.role === "user" ? gt("You") : gt("Assistant"), entry.text].join("\n"),
                    )
                    .join("\n\n")}
                </Text>
              </View>
            ))}
          </>
        )}
      </ScrollView>
      <View className="flex-row items-center justify-between gap-2 pt-2">
        <ControlPill
          variant="pill"
          label={gt("Edit")}
          disabled={props.busy}
          onPress={props.cancel}
        />
        <ControlPill
          variant="primary"
          label={agent ? gt("Start task") : transfer ? gt("Start chat") : gt("Send")}
          disabled={props.busy || props.disabled}
          onPress={props.confirm}
        />
      </View>
    </View>
  );
}
