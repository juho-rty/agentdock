import { ASSISTANT_MAIL_ADDRESS, AssistantMailDraft } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ComposerSurface, useComposerChrome } from "../../components/ComposerSurface";
import { ComposerInlineControl } from "../../components/ComposerToolbar";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";

type MailContent = Pick<AssistantMailDraft, "to" | "cc" | "subject" | "body">;

const isMailDraft = Schema.is(AssistantMailDraft);

/** Addresses as a person types them: separated by commas, semicolons or spaces. */
function addresses(text: string) {
  return text
    .split(/[\s,;]+/u)
    .map((address) => address.trim())
    .filter(Boolean);
}

/** The email, as Gmail will send it: recipients, subject, then the whole body. */
export function MailFields({ mail }: { readonly mail: MailContent }) {
  const gt = useGT();
  return (
    <View className="gap-1">
      {mail.to.length || !mail.cc.length ? (
        <MailLine
          label={gt("To", { $context: "email recipients" })}
          value={mail.to.join(", ")}
          empty={gt("No recipient")}
        />
      ) : null}
      {mail.cc.length ? (
        <MailLine
          label={gt("Cc", { $context: "email copy recipients" })}
          value={mail.cc.join(", ")}
        />
      ) : null}
      <MailLine
        label={gt("Subject", { $context: "email subject" })}
        value={mail.subject}
        empty={gt("(no subject)")}
      />
      <Text selectable className="mt-2 text-base leading-6 text-foreground">
        {mail.body}
      </Text>
    </View>
  );
}

function MailLine(props: {
  readonly label: string;
  readonly value: string;
  readonly empty?: string;
}) {
  return (
    <View className="flex-row gap-2">
      <Text className="shrink-0 text-sm text-foreground-muted">{props.label}</Text>
      <Text
        selectable
        className={
          props.value ? "flex-1 text-sm text-foreground" : "flex-1 text-sm text-foreground-muted"
        }
      >
        {props.value || props.empty}
      </Text>
    </View>
  );
}

/** A draft waiting for the person, drawn like the handoff card: the composer's glass panel. */
export function MailDraftCard(props: {
  readonly draft: AssistantMailDraft;
  readonly sending: boolean;
  readonly sendDisabled: boolean;
  readonly send: () => void;
  readonly cancel: () => void;
  readonly edit: () => void;
}) {
  const gt = useGT();
  const chrome = useComposerChrome();
  return (
    <ComposerSurface
      animateLayout={false}
      style={{
        borderRadius: chrome.borderRadius,
        borderCurve: "circular",
        overflow: "hidden",
        paddingVertical: 6,
      }}
    >
      <View className="flex-row items-center gap-2 px-4 pt-2">
        <SymbolView name="envelope" size={15} tintColorClassName="accent-icon" />
        <Text className="flex-1 font-t3-medium text-base text-foreground">
          {props.draft.thread ? gt("Send this reply?") : gt("Send this email?")}
        </Text>
      </View>
      <View className="px-4 py-2">
        <MailFields mail={props.draft} />
      </View>
      <View className="flex-row items-center justify-end gap-1 px-2 pb-1">
        <ComposerInlineControl
          emphasized
          label={gt("Don't send")}
          showChevron={false}
          disabled={props.sending}
          onPress={props.cancel}
        />
        <ComposerInlineControl
          emphasized
          icon="pencil"
          label={gt("Edit")}
          showChevron={false}
          disabled={props.sending}
          onPress={props.edit}
        />
        <Button
          size="compact"
          tone="primary"
          icon="paperplane"
          label={gt("Send")}
          accessibilityLabel={gt("Send email")}
          loading={props.sending}
          disabled={props.sendDisabled}
          onPress={props.send}
        />
      </View>
    </ComposerSurface>
  );
}

/** Edits every part of the draft; the card then shows exactly what Send will send. */
export function MailDraftSheet(props: {
  readonly draft: AssistantMailDraft;
  readonly onSave: (draft: AssistantMailDraft) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [to, setTo] = useState(props.draft.to.join(", "));
  const [cc, setCc] = useState(props.draft.cc.join(", "));
  const [subject, setSubject] = useState(props.draft.subject);
  const [body, setBody] = useState(props.draft.body);
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    const next = {
      to: addresses(to),
      cc: addresses(cc),
      subject: subject.trim(),
      body,
      thread: props.draft.thread,
    };
    const invalid = [...next.to, ...next.cc].filter(
      (address) => !ASSISTANT_MAIL_ADDRESS.test(address),
    );
    if (invalid.length)
      return setError(gt("Check these addresses: {addresses}", { addresses: invalid.join(", ") }));
    if (!isMailDraft(next)) return setError(gt("This email is too long to send."));
    props.onSave(next);
    props.onClose();
  };
  const field = "gap-1.5";
  const label = "px-1 text-sm font-t3-medium text-foreground-muted";
  return (
    <Sheet title={gt("Edit email")} onClose={props.onClose}>
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className={field}>
          <Text className={label}>{gt("To", { $context: "email recipients" })}</Text>
          <TextInput
            testID="assistant-mail-to"
            accessibilityLabel={gt("To", { $context: "email recipients" })}
            placeholder="name@example.com"
            value={to}
            onChangeText={setTo}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            spellCheck={false}
          />
        </View>
        <View className={field}>
          <Text className={label}>{gt("Cc", { $context: "email copy recipients" })}</Text>
          <TextInput
            testID="assistant-mail-cc"
            accessibilityLabel={gt("Cc", { $context: "email copy recipients" })}
            value={cc}
            onChangeText={setCc}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            spellCheck={false}
          />
        </View>
        <View className={field}>
          <Text className={label}>{gt("Subject", { $context: "email subject" })}</Text>
          <TextInput
            testID="assistant-mail-subject"
            accessibilityLabel={gt("Subject", { $context: "email subject" })}
            value={subject}
            onChangeText={setSubject}
          />
        </View>
        <View className={field}>
          <Text className={label}>{gt("Message", { $context: "email body" })}</Text>
          <TextInput
            testID="assistant-mail-body"
            accessibilityLabel={gt("Message", { $context: "email body" })}
            multiline
            value={body}
            onChangeText={setBody}
            textAlignVertical="top"
            style={{ minHeight: 200 }}
          />
        </View>
        {error ? (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error}
          </Text>
        ) : null}
        <Button label={gt("Done")} tone="primary" fullWidth onPress={save} />
      </ScrollView>
    </Sheet>
  );
}
