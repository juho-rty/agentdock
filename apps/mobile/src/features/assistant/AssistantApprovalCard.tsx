import type {
  AssistantEmailApprovalEdit,
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
  RuntimeRequestId,
} from "@t3tools/contracts";
import {
  canSendAssistantEmailApproval,
  hasAssistantEmailApprovalEdits,
  parseAssistantEmailApproval,
  type ParsedAssistantEmailApproval,
} from "@t3tools/shared/assistantRoutines";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import type { PendingApproval, PendingUserInput } from "../../lib/threadActivity";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";

export type AssistantApprovalRespond = (
  requestId: RuntimeRequestId,
  decision: ProviderApprovalDecision,
  options?: { readonly editedEmail?: AssistantEmailApprovalEdit },
) => Promise<unknown>;

/**
 * Duet-style inline approval card for the Assistant.
 * Renders a structured, directly editable email review card for outgoing mail actions, and
 * delegates other gated actions (external writes, shell commands) to AgentDock's standard card.
 */
export function AssistantApprovalCard(props: {
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: AssistantApprovalRespond;
}) {
  const email = parseAssistantEmailApproval({
    appName: props.approval.appName,
    detail: props.approval.detail,
  });

  if (!email) {
    return (
      <PendingApprovalCard
        canOperateThread={props.canOperateThread}
        approval={props.approval}
        respondingApprovalId={props.respondingApprovalId}
        onRespond={props.onRespond}
      />
    );
  }

  return (
    <AssistantEmailApprovalCard
      key={props.approval.requestId}
      canOperateThread={props.canOperateThread}
      approval={props.approval}
      email={email}
      respondingApprovalId={props.respondingApprovalId}
      onRespond={props.onRespond}
    />
  );
}

function AssistantEmailApprovalCard(props: {
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly email: ParsedAssistantEmailApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: AssistantApprovalRespond;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const placeholderColor = themeVariables["--color-foreground-muted"] ?? "#8e8e93";
  const [editing, setEditing] = useState(false);
  const [draftTo, setDraftTo] = useState(props.email.to);
  const [draftCc, setDraftCc] = useState(props.email.cc);
  const [draftSubject, setDraftSubject] = useState(props.email.subject);
  const [draftBody, setDraftBody] = useState(props.email.body);

  const canRespond = props.approval.responseCapability === "live" && props.canOperateThread;
  const busy = props.respondingApprovalId === props.approval.requestId;
  const canEdit = canRespond && !busy && props.approval.supportsEditedEmail !== false;
  const draft = { to: draftTo, cc: draftCc, subject: draftSubject, body: draftBody };
  const hasEdits = hasAssistantEmailApprovalEdits(props.email, draft);
  const canSend = canSendAssistantEmailApproval(props.email, draft);

  const title =
    props.email.kind === "reply"
      ? gt("Send this reply?")
      : props.email.kind === "forward"
        ? gt("Forward this email?")
        : gt("Send this email?");

  const resetDraft = () => {
    setDraftTo(props.email.to);
    setDraftCc(props.email.cc);
    setDraftSubject(props.email.subject);
    setDraftBody(props.email.body);
  };

  return (
    <View className="gap-3 rounded-2xl border border-border bg-card-alt p-4">
      <View className="flex-row items-center gap-2">
        <SymbolView name="envelope" size={15} tintColorClassName="accent-icon" />
        <Text className="min-w-0 flex-1 font-t3-semibold text-base text-foreground">{title}</Text>
        {hasEdits ? (
          <View className="rounded-full bg-subtle-strong px-2 py-0.5">
            <Text className="text-[11px] font-t3-medium text-foreground-secondary">
              {gt("Edited")}
            </Text>
          </View>
        ) : null}
        {hasEdits && canEdit ? (
          <Pressable
            accessibilityRole="button"
            onPress={resetDraft}
            className="rounded-full px-2 py-1 active:opacity-70"
          >
            <Text className="text-xs font-t3-medium text-foreground-muted">{gt("Reset")}</Text>
          </Pressable>
        ) : null}
        {canEdit ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setEditing((current) => !current)}
            className="flex-row items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 active:opacity-70"
          >
            <SymbolView
              name={editing ? "checkmark" : "pencil"}
              size={11}
              tintColorClassName="accent-icon"
            />
            <Text className="text-xs font-t3-medium text-foreground">
              {editing ? gt("Done") : gt("Edit")}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {editing ? (
        <View className="gap-2 rounded-xl border border-border/70 bg-card px-3.5 py-3">
          <EditableMailFieldRow
            label={gt("To", { $context: "email recipients" })}
            value={draftTo}
            placeholder={gt("Recipients (comma-separated)")}
            placeholderTextColor={placeholderColor}
            onChangeText={setDraftTo}
          />
          <EditableMailFieldRow
            label={gt("Cc", { $context: "email copy recipients" })}
            value={draftCc}
            placeholder={gt("Optional")}
            placeholderTextColor={placeholderColor}
            onChangeText={setDraftCc}
          />
          <EditableMailFieldRow
            label={gt("Subject", { $context: "email subject" })}
            value={draftSubject}
            placeholder={gt("Subject line")}
            placeholderTextColor={placeholderColor}
            onChangeText={setDraftSubject}
          />
          <View className="gap-1 border-t border-border/60 pt-2">
            <Text className="text-xs font-t3-medium text-foreground-muted">{gt("Body")}</Text>
            <TextInput
              value={draftBody}
              onChangeText={setDraftBody}
              placeholder={gt("Email message…")}
              placeholderTextColor={placeholderColor}
              multiline
              textAlignVertical="top"
              className="min-h-[112px] rounded-lg border border-border/70 bg-card-alt px-2.5 py-2 text-sm leading-5 text-foreground"
            />
          </View>
        </View>
      ) : (
        <View className="gap-1.5 rounded-xl border border-border/70 bg-card px-3.5 py-3">
          {draftTo.trim() ? (
            <MailFieldRow
              label={gt("To", { $context: "email recipients" })}
              value={draftTo.trim()}
            />
          ) : null}
          {draftCc.trim() ? (
            <MailFieldRow
              label={gt("Cc", { $context: "email copy recipients" })}
              value={draftCc.trim()}
            />
          ) : null}
          {draftSubject.trim() ? (
            <MailFieldRow
              label={gt("Subject", { $context: "email subject" })}
              value={draftSubject.trim()}
            />
          ) : null}
          {draftBody.trim() ? (
            <Text selectable className="mt-1.5 text-sm leading-5 text-foreground">
              {draftBody.trim()}
            </Text>
          ) : null}
        </View>
      )}

      <Text className="text-xs text-foreground-muted">
        {hasEdits
          ? gt("Your edits will be sent directly.")
          : gt("Edit directly or reply in chat below to revise first.")}
      </Text>

      <View className="flex-row items-center justify-end gap-2">
        <Button
          size="compact"
          tone="secondary"
          label={gt("Don't send")}
          disabled={!canRespond || busy}
          onPress={() => void props.onRespond(props.approval.requestId, "decline")}
        />
        <Button
          size="compact"
          tone="primary"
          icon="paperplane"
          label={gt("Send")}
          loading={busy}
          disabled={!canRespond || busy || !canSend}
          onPress={() =>
            void props.onRespond(
              props.approval.requestId,
              "accept",
              hasEdits
                ? {
                    editedEmail: {
                      to: draftTo.trim(),
                      cc: draftCc.trim(),
                      subject: draftSubject.trim(),
                      body: draftBody.trim(),
                    },
                  }
                : undefined,
            )
          }
        />
      </View>
    </View>
  );
}

function EditableMailFieldRow(props: {
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly placeholderTextColor: string;
  readonly onChangeText: (text: string) => void;
}) {
  return (
    <View className="flex-row items-center gap-2">
      <Text className="w-12 shrink-0 text-xs font-t3-medium text-foreground-muted">
        {props.label}
      </Text>
      <TextInput
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor={props.placeholderTextColor}
        autoCapitalize="none"
        autoCorrect={false}
        className="min-w-0 flex-1 rounded-lg border border-border/70 bg-card-alt px-2.5 py-1.5 text-xs text-foreground"
      />
    </View>
  );
}

function MailFieldRow(props: { readonly label: string; readonly value: string }) {
  return (
    <View className="flex-row gap-2">
      <Text className="shrink-0 text-xs font-t3-medium text-foreground-muted">{props.label}</Text>
      <Text selectable className="flex-1 text-xs text-foreground">
        {props.value}
      </Text>
    </View>
  );
}

/** Compact inline question card when the Assistant asks for a quick clarification (`AskUserQuestion`). */
export function AssistantQuestionCard(props: {
  readonly canOperateThread: boolean;
  readonly pendingUserInput: PendingUserInput;
  readonly submitting: boolean;
  readonly onSubmit: (
    requestId: RuntimeRequestId,
    answers: ProviderUserInputAnswers,
  ) => Promise<unknown>;
  readonly onDismiss: (requestId: RuntimeRequestId) => Promise<unknown>;
}) {
  const gt = useGT();
  const [selected, setSelected] = useState<Record<string, string>>({});
  const questions = props.pendingUserInput.questions;
  const canRespond = props.pendingUserInput.responseCapability === "live" && props.canOperateThread;
  const allAnswered =
    questions.length > 0 && questions.every((q) => Boolean(selected[q.id]?.trim()));

  const submit = () => {
    if (!allAnswered || !canRespond || props.submitting) return;
    const answers: Record<string, string> = {};
    for (const q of questions) {
      const value = selected[q.id];
      if (value) answers[q.id] = value;
    }
    void props.onSubmit(props.pendingUserInput.requestId, answers);
  };

  return (
    <View className="gap-3 rounded-2xl border border-border bg-card-alt p-4">
      <View className="flex-row items-center gap-2">
        <SymbolView name="questionmark.bubble" size={15} tintColorClassName="accent-icon" />
        <Text className="flex-1 font-t3-semibold text-base text-foreground">
          {gt("Quick decision")}
        </Text>
      </View>

      {questions.map((question) => (
        <View key={question.id} className="gap-2">
          <Text className="text-sm font-t3-medium text-foreground">{question.question}</Text>
          <View className="gap-1.5">
            {question.options.map((option) => {
              const isSelected = selected[question.id] === option.label;
              return (
                <Pressable
                  key={option.label}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: isSelected }}
                  disabled={!canRespond || props.submitting}
                  onPress={() => {
                    const next = { ...selected, [question.id]: option.label };
                    setSelected(next);
                    if (questions.length === 1 && canRespond && !props.submitting) {
                      void props.onSubmit(props.pendingUserInput.requestId, {
                        [question.id]: option.label,
                      });
                    }
                  }}
                  className={cn(
                    "rounded-xl border px-3.5 py-2.5 active:opacity-70",
                    isSelected ? "border-primary bg-primary/10" : "border-border/80 bg-card",
                  )}
                >
                  <Text className="text-sm font-t3-medium text-foreground">{option.label}</Text>
                  {option.description ? (
                    <Text className="mt-0.5 text-xs text-foreground-muted">
                      {option.description}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}

      <View className="flex-row items-center justify-end gap-2">
        {props.pendingUserInput.dismissible ? (
          <Button
            size="compact"
            tone="secondary"
            label={gt("Dismiss")}
            disabled={!canRespond || props.submitting}
            onPress={() => void props.onDismiss(props.pendingUserInput.requestId)}
          />
        ) : null}
        {questions.length > 1 ? (
          <Button
            size="compact"
            tone="primary"
            label={gt("Continue")}
            loading={props.submitting}
            disabled={!allAnswered || !canRespond || props.submitting}
            onPress={submit}
          />
        ) : null}
      </View>
    </View>
  );
}
