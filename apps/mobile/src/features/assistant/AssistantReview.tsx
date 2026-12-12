import { useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ControlPill } from "../../components/ui/ControlPill";
import type { AssistantExcerpt } from "./assistantContext";
import { sourceKey } from "./assistantRouting";
import type { Destination } from "./useAssistantCatalog";

export function AssistantReview(props: {
  readonly request: string;
  readonly excerpts: readonly AssistantExcerpt[];
  readonly mode: "assistant" | "agent" | "chat";
  readonly destination: Destination;
  readonly branch: string | null;
  readonly worktree: boolean;
  readonly notes: string;
  readonly includeHistory: boolean;
  readonly toggleHistory: (() => void) | undefined;
  readonly labels: Readonly<Record<string, string>>;
  readonly changeDestination: (() => void) | undefined;
  readonly confirm: () => void;
  readonly cancel: () => void;
  readonly disabled: boolean;
  readonly busy: boolean;
}) {
  const gt = useGT();
  const { mode, destination } = props;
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
          <Pressable
            accessibilityRole="button"
            disabled={!props.changeDestination}
            onPress={props.changeDestination}
            className="min-h-11 flex-row items-center gap-2"
          >
            <SymbolView
              name={agent ? "robot" : transfer ? "text.bubble" : "person.bubble"}
              size={18}
              tintColorClassName="accent-icon"
            />
            <Text className="flex-1 font-t3-semibold">
              {agent ? gt("Agent") : transfer ? gt("Chat") : gt("Assistant")} · {destination.label}
            </Text>
            {props.changeDestination ? (
              <SymbolView name="chevron.right" size={14} tintColorClassName="accent-icon-muted" />
            ) : null}
          </Pressable>
          {agent && destination.project?.workspaceRoot ? (
            <Text selectable className="text-xs text-foreground-muted">
              {destination.project.workspaceRoot}
            </Text>
          ) : null}
          <Text className="text-sm text-foreground-muted">
            {[
              "Claude Sonnet",
              agent ? gt("Supervised") : null,
              props.worktree ? gt("Worktree") : null,
              props.branch,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          <Text selectable className="text-base">
            {props.request}
          </Text>
        </View>
        {transfer ? (
          <>
            {props.toggleHistory ? (
              <Pressable
                onPress={props.toggleHistory}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: props.includeHistory }}
                disabled={props.busy}
                className="min-h-11 flex-row items-center gap-2"
              >
                <SymbolView
                  name={props.includeHistory ? "checkmark.circle.fill" : "circle"}
                  size={20}
                  tintColorClassName="accent-icon"
                />
                <Text className="flex-1 text-sm">{gt("Include recent Assistant messages")}</Text>
              </Pressable>
            ) : null}
            {props.notes ? (
              <View className="gap-2">
                <Text className="font-t3-medium">AgentDock.txt</Text>
                <Text className="text-sm text-foreground-muted">
                  {gt(
                    "These excerpts will be saved in the destination thread and sent to its model.",
                  )}
                </Text>
                <Text selectable className="text-sm leading-5">
                  {props.notes}
                </Text>
              </View>
            ) : null}
          </>
        ) : (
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
