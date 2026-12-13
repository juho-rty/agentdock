import type {
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
  RuntimeRequestId,
} from "@t3tools/contracts";
import { parseAssistantEmailApproval } from "@t3tools/shared/assistantRoutines";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import type { PendingApproval, PendingUserInput } from "../../lib/threadActivity";
import { PendingApprovalCard } from "../threads/PendingApprovalCard";

/**
 * Duet-style inline approval card for the Assistant.
 * Renders a structured email review card for outgoing mail actions, and delegates other
 * gated actions (external writes, shell commands) to AgentDock's standard approval card.
 */
export function AssistantApprovalCard(props: {
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}) {
  const gt = useGT();
  const email = parseAssistantEmailApproval({
    appName: props.approval.appName,
    detail: props.approval.detail,
  });

  if (!email) {
    return <PendingApprovalCard {...props} />;
  }

  const canRespond = props.approval.responseCapability === "live" && props.canOperateThread;
  const busy = props.respondingApprovalId === props.approval.requestId;
  const title =
    email.kind === "reply"
      ? gt("Send this reply?")
      : email.kind === "forward"
        ? gt("Forward this email?")
        : gt("Send this email?");

  return (
    <View className="gap-3 rounded-2xl border border-border bg-card-alt p-4">
      <View className="flex-row items-center gap-2">
        <SymbolView name="envelope" size={15} tintColorClassName="accent-icon" />
        <Text className="flex-1 font-t3-semibold text-base text-foreground">{title}</Text>
      </View>

      <View className="gap-1.5 rounded-xl border border-border/70 bg-card px-3.5 py-3">
        {email.to ? (
          <MailFieldRow label={gt("To", { $context: "email recipients" })} value={email.to} />
        ) : null}
        {email.cc ? (
          <MailFieldRow label={gt("Cc", { $context: "email copy recipients" })} value={email.cc} />
        ) : null}
        {email.subject ? (
          <MailFieldRow
            label={gt("Subject", { $context: "email subject" })}
            value={email.subject}
          />
        ) : null}
        {email.body ? (
          <Text selectable className="mt-1.5 text-sm leading-5 text-foreground">
            {email.body}
          </Text>
        ) : null}
      </View>

      <Text className="text-xs text-foreground-muted">
        {gt("Reply in chat below if you want to revise this draft first.")}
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
          disabled={!canRespond || busy}
          onPress={() => void props.onRespond(props.approval.requestId, "accept")}
        />
      </View>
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
