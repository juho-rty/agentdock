import { useGT } from "gt-react-native";
import { ScrollView, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import type { AssistantDelivery } from "./assistantDelivery";
import { sourceKey } from "./assistantRouting";

export function AssistantReview(props: {
  readonly delivery: AssistantDelivery;
  readonly labels: Readonly<Record<string, string>>;
  readonly confirm: () => void;
  readonly cancel: () => void;
  readonly busy: boolean;
}) {
  const gt = useGT();
  const { session, message, excerpts, destination } = props.delivery;
  const agent = session.mode === "agent";
  return (
    <View className="min-h-0 flex-1">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 py-3"
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-2 rounded-2xl border border-border bg-card p-4">
          <Text className="font-t3-semibold">
            {agent ? gt("Agent") : gt("Chat")} · {destination.label}
          </Text>
          {agent ? (
            <Text selectable className="text-xs text-foreground-muted">
              {destination.project?.workspaceRoot}
            </Text>
          ) : null}
          <Text className="text-sm text-foreground-muted">
            {[
              message.modelSelection?.model,
              agent ? gt("Supervised") : null,
              message.creation?.workspaceMode === "worktree" ? gt("Worktree") : null,
              message.creation?.branch,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          <Text selectable className="text-base">
            {props.delivery.request}
          </Text>
        </View>
        {excerpts.length > 0 ? (
          <Text className="text-sm leading-5 text-foreground-muted">
            {gt("These excerpts will be saved in the destination thread and sent to its model.")}
          </Text>
        ) : null}
        {excerpts.map(({ source, messages }) => (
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
      </ScrollView>
      <View className="flex-row items-center justify-between gap-3 pt-2">
        <ControlPill
          variant="pill"
          label={gt("Edit")}
          disabled={props.busy}
          onPress={props.cancel}
        />
        <ControlPill
          variant="primary"
          icon="arrow.up"
          label={gt("Send")}
          disabled={props.busy}
          onPress={props.confirm}
        />
      </View>
    </View>
  );
}
