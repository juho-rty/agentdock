import type { AssistantTaskCreateInput } from "@t3tools/contracts";
import {
  buildAssistantTaskDraftFromMessage,
  type AssistantTaskDraftCandidate,
} from "@t3tools/shared/assistantTaskDraft";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export type AssistantAddTaskSource =
  | { readonly kind: "manual"; readonly nonce: number }
  | {
      readonly kind: "message";
      readonly messageId: string;
      readonly text: string;
      readonly nonce: number;
    };

export function AssistantAddTaskSheet(props: {
  readonly source: AssistantAddTaskSource | null;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onCreate: (
    input: AssistantTaskCreateInput,
    options: { readonly start: boolean },
  ) => Promise<boolean>;
}) {
  const gt = useGT();
  if (!props.source) return null;
  return (
    <Sheet
      title={props.source.kind === "message" ? gt("Add as task") : gt("Add task")}
      dismissDisabled={props.busy}
      onClose={props.onClose}
    >
      <AssistantAddTaskSheetBody
        key={`${props.source.kind}:${props.source.nonce}`}
        source={props.source}
        busy={props.busy}
        onClose={props.onClose}
        onCreate={props.onCreate}
      />
    </Sheet>
  );
}

function AssistantAddTaskSheetBody(props: {
  readonly source: AssistantAddTaskSource;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onCreate: (
    input: AssistantTaskCreateInput,
    options: { readonly start: boolean },
  ) => Promise<boolean>;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeVariables } = useAppearancePreferences();
  const placeholderColor = themeVariables["--color-foreground-muted"] ?? "#8e8e93";

  const parsed =
    props.source.kind === "message" ? buildAssistantTaskDraftFromMessage(props.source.text) : null;
  const candidates = parsed?.candidates ?? [];
  const initialDraft: AssistantTaskDraftCandidate = candidates[0] ??
    parsed?.defaultDraft ?? { title: "", summary: "", description: "", steps: [] };

  const [selectedCandidateIndex, setSelectedCandidateIndex] = useState<number>(
    candidates.length > 0 ? 0 : -1,
  );
  const [title, setTitle] = useState(initialDraft.title);
  const [summary, setSummary] = useState(initialDraft.summary);
  const [description, setDescription] = useState(initialDraft.description);
  const [steps, setSteps] = useState<ReadonlyArray<string>>(initialDraft.steps);
  const [newStep, setNewStep] = useState("");

  const applyDraft = (draft: AssistantTaskDraftCandidate, index: number) => {
    setSelectedCandidateIndex(index);
    setTitle(draft.title);
    setSummary(draft.summary);
    setDescription(draft.description);
    setSteps(draft.steps);
  };

  const addStep = () => {
    const trimmed = newStep.trim();
    if (!trimmed) return;
    setSteps((current) => [...current, trimmed]);
    setNewStep("");
  };

  const submit = async (start: boolean) => {
    const cleanTitle = title.trim();
    if (!cleanTitle || props.busy) return;
    const cleanDescription = description.trim();
    const cleanSummary = summary.trim();
    const pendingStep = newStep.trim();
    const finalSteps = [...steps, ...(pendingStep ? [pendingStep] : [])]
      .map((text) => text.trim())
      .filter((text) => text.length > 0)
      .slice(0, 6);
    const created = await props.onCreate(
      {
        title: cleanTitle,
        ...(cleanSummary ? { summary: cleanSummary } : {}),
        ...(cleanDescription ? { description: cleanDescription } : {}),
        ...(finalSteps.length > 0 ? { steps: finalSteps.map((text) => ({ text })) } : {}),
        ...(props.source.kind === "message" ? { sourceMessageId: props.source.messageId } : {}),
      },
      { start },
    );
    if (created) props.onClose();
  };

  const canSubmit = title.trim().length > 0 && !props.busy;

  return (
    <View className="flex-1 bg-sheet">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-4 pb-6"
      >
        {candidates.length > 0 && parsed ? (
          <View className="gap-2">
            <Text className="text-xs font-t3-semibold tracking-wide text-foreground-muted uppercase">
              {gt("Items from this message")}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {candidates.map((candidate, index) => {
                const selected = selectedCandidateIndex === index;
                return (
                  <Pressable
                    // oxlint-disable-next-line react/no-array-index-key -- candidate list is static per open
                    key={index}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => applyDraft(candidate, index)}
                    className={cn(
                      "max-w-full rounded-full border px-3 py-1.5 active:opacity-70",
                      selected
                        ? "border-prominent-action bg-prominent-action"
                        : "border-border bg-grouped-card",
                    )}
                  >
                    <Text
                      numberOfLines={1}
                      className={cn(
                        "text-xs font-t3-medium",
                        selected ? "text-prominent-action-foreground" : "text-foreground",
                      )}
                    >
                      {candidate.title}
                    </Text>
                  </Pressable>
                );
              })}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: selectedCandidateIndex === -1 }}
                onPress={() => applyDraft(parsed.defaultDraft, -1)}
                className={cn(
                  "rounded-full border px-3 py-1.5 active:opacity-70",
                  selectedCandidateIndex === -1
                    ? "border-prominent-action bg-prominent-action"
                    : "border-border bg-grouped-card",
                )}
              >
                <Text
                  className={cn(
                    "text-xs font-t3-medium",
                    selectedCandidateIndex === -1
                      ? "text-prominent-action-foreground"
                      : "text-foreground",
                  )}
                >
                  {gt("Whole message")}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <View className="gap-1.5">
          <Text className="text-xs font-t3-semibold tracking-wide text-foreground-muted uppercase">
            {gt("Title")}
          </Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder={gt("What needs to get done?")}
            placeholderTextColor={placeholderColor}
            returnKeyType="done"
            className="rounded-2xl border border-border bg-grouped-card px-3.5 py-3 text-base text-foreground"
          />
        </View>

        <View className="gap-1.5">
          <Text className="text-xs font-t3-semibold tracking-wide text-foreground-muted uppercase">
            {gt("Notes")}
          </Text>
          <TextInput
            value={description}
            onChangeText={(value) => {
              setDescription(value);
              setSummary("");
            }}
            placeholder={gt("Details, context, or links…")}
            placeholderTextColor={placeholderColor}
            multiline
            textAlignVertical="top"
            className="min-h-[88px] rounded-2xl border border-border bg-grouped-card px-3.5 py-3 text-base text-foreground"
          />
        </View>

        <View className="gap-2">
          <Text className="text-xs font-t3-semibold tracking-wide text-foreground-muted uppercase">
            {gt("Suggested steps")}
          </Text>
          {steps.map((step, index) => (
            <View
              // oxlint-disable-next-line react/no-array-index-key -- editable draft list
              key={index}
              className="flex-row items-center gap-2.5 rounded-2xl bg-grouped-card px-3.5 py-2.5"
            >
              <SymbolView name="circle.dashed" size={16} tintColorClassName="accent-icon-muted" />
              <Text className="min-w-0 flex-1 text-sm leading-5 text-foreground">{step}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Remove step")}
                hitSlop={8}
                onPress={() =>
                  setSteps((current) => current.filter((_, itemIndex) => itemIndex !== index))
                }
                className="size-7 items-center justify-center rounded-full active:opacity-60"
              >
                <SymbolView name="xmark" size={12} tintColorClassName="accent-icon-muted" />
              </Pressable>
            </View>
          ))}
          {steps.length < 6 ? (
            <View className="flex-row items-center gap-2">
              <TextInput
                value={newStep}
                onChangeText={setNewStep}
                placeholder={gt("Add a step…")}
                placeholderTextColor={placeholderColor}
                returnKeyType="done"
                onSubmitEditing={addStep}
                className="min-w-0 flex-1 rounded-2xl border border-border bg-grouped-card px-3.5 py-2.5 text-sm text-foreground"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Add")}
                disabled={!newStep.trim()}
                onPress={addStep}
                className="size-10 items-center justify-center rounded-full border border-border bg-grouped-card active:opacity-70"
                style={{ opacity: newStep.trim() ? 1 : 0.4 }}
              >
                <SymbolView name="plus" size={16} tintColorClassName="accent-icon" />
              </Pressable>
            </View>
          ) : null}
        </View>
      </ScrollView>

      <View
        className="flex-row gap-2.5 border-t border-border/70 px-5 pt-3"
        style={{ paddingBottom: Math.max(insets.bottom, 16) }}
      >
        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={() => void submit(true)}
          className="h-12 flex-1 items-center justify-center rounded-full border border-border bg-grouped-card active:opacity-70"
          style={{ opacity: canSubmit ? 1 : 0.45 }}
        >
          <Text className="text-base font-t3-semibold text-foreground">{gt("Add & start")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={() => void submit(false)}
          className="h-12 flex-1 items-center justify-center rounded-full bg-prominent-action active:opacity-80"
          style={{ opacity: canSubmit ? 1 : 0.45 }}
        >
          <Text className="text-base font-t3-semibold text-prominent-action-foreground">
            {gt("Add task")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
