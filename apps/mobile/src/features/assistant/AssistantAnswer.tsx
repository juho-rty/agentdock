import { useEffect, useEffectEvent } from "react";
import { LegendList } from "@legendapp/list/react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { markdownProseDirection } from "@t3tools/shared/textDirection";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useThreadShell } from "../../state/entities";
import {
  pendingThreadCreationOutcomesAtom,
  selectThreadCreationDetail,
} from "../../state/pending-thread-creation";
import { threadComposerErrorsAtom } from "../../state/thread-composer-error";
import { useEnvironmentThread } from "../../state/threads";
import { useThreadOutboxMessages } from "../../state/use-thread-outbox";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import type { AssistantSession } from "../../persistence/mobile-preferences";
import {
  conversationMessage,
  displayRequest,
  readClaudeHandoff,
  referenceLinks,
  type ClaudeHandoff,
} from "./assistantContext";

export function AssistantAnswer({
  session,
  open,
  onHandoff,
  allowHandoff,
}: {
  readonly session: AssistantSession;
  readonly onHandoff: (proposal: ClaudeHandoff, explicit: boolean) => void;
  readonly allowHandoff: boolean;
  readonly open: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const styles = useMarkdownPreviewStyles();
  const key = scopedThreadKey(session.environmentId, session.threadId);
  const shell = useThreadShell(session);
  const queued = useThreadOutboxMessages();
  const outcomes = useAtomValue(pendingThreadCreationOutcomesAtom);
  const { detailRef, pendingCreation } = selectThreadCreationDetail({
    threadRef: session,
    threadKey: key,
    queuedMessagesByThreadKey: queued,
    outcomes,
  });
  const state = useEnvironmentThread(detailRef?.environmentId ?? null, detailRef?.threadId ?? null);
  const error = useAtomValue(threadComposerErrorsAtom, (errors) => errors[key]?.message);
  const projection = Option.getOrNull(state.data);
  const handoff =
    shell?.latestRun?.status === "completed" &&
    session.mode === "chat" &&
    shell.projectId === session.projectId &&
    shell.runtimeMode === "approval-required"
      ? readClaudeHandoff(
          projection?.visibleTurnItems ?? [],
          session.autoMessageId,
          session.threadId,
        )
      : null;
  const proposalId = handoff?.messageId;
  const present = useEffectEvent(() => {
    if (handoff && allowHandoff) onHandoff(handoff, false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- present a supervised review when the matching remote Claude turn completes
  useEffect(() => {
    if (proposalId && allowHandoff) present();
  }, [proposalId, allowHandoff]);
  const messages = [];
  const ids = new Set<string>();
  const rows = projection?.visibleTurnItems ?? [];
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index]!;
    if (row.visibility !== "local") continue;
    const item = row.item;
    if (item.type !== "user_message" && item.type !== "assistant_message") continue;
    const message = conversationMessage(item);
    if (!message?.text.trim() || ids.has(item.messageId)) continue;
    ids.add(item.messageId);
    if (
      item.type === "assistant_message" &&
      item.messageId !== handoff?.answerId &&
      /^(?:AGENTDOCK_(?:AGENT(?:_RECENT)?|ATTENTION|RECENT|(?:AGENT_)?SEARCH .{2,80}))$/u.test(
        item.text.trim(),
      )
    )
      continue;
    const previous = messages.at(-1);
    if (
      message.role === "user" &&
      previous?.role === "user" &&
      previous.text === message.text &&
      previous.links.length > 0
    )
      continue;
    messages.push({
      ...message,
      id: item.messageId,
      links: item.type === "user_message" ? referenceLinks(item.text) : [],
    });
    if (messages.length >= 12) break;
  }
  for (const message of queued[key] ?? []) {
    if (!ids.has(message.messageId))
      messages.unshift({
        id: message.messageId,
        role: "user" as const,
        text: displayRequest(message.text),
        links: referenceLinks(message.text),
      });
  }
  const pending = pendingCreation?.outcome;
  const failed =
    pending?.kind === "failed" ||
    state.status === "deleted" ||
    Option.isSome(state.error) ||
    shell?.latestRun?.status === "failed";
  const status =
    error ??
    (failed || shell?.hasPendingApprovals || shell?.hasPendingUserInput
      ? gt("Open the thread to check its status before continuing.")
      : queued[key]?.length
        ? gt("Queued")
        : threadRuntimeIsActive(shell?.runtime) || !projection
          ? gt("Working")
          : null);
  function openLink(href: string) {
    const ref = parseThreadLinkHref(href);
    if (ref)
      open({ environmentId: ref.environmentId ?? session.environmentId, threadId: ref.threadId });
    else if (/^https?:\/\//i.test(href)) void tryOpenExternalUrl(href, "markdown-link");
    else open(session);
  }
  return (
    <View className="min-h-0 flex-1">
      <Pressable
        className="min-h-11 flex-row items-center gap-2 border-b border-border py-2"
        accessibilityRole="button"
        accessibilityLabel={gt("Open thread")}
        onPress={() => open(session)}
      >
        <SymbolView name="text.bubble" size={16} tintColorClassName="accent-icon-muted" />
        <Text className="flex-1 text-sm font-t3-medium" numberOfLines={1}>
          {shell?.title ?? gt("Open thread")}
        </Text>
        <SymbolView name="arrow.up.right" size={15} tintColorClassName="accent-icon-muted" />
      </Pressable>
      <LegendList
        renderScrollComponent={NativeScrollView}
        className="flex-1"
        estimatedItemSize={120}
        initialScrollAtEnd
        alignItemsAtEnd
        maintainScrollAtEnd
        extraData={styles.nativeTextStyle}
        data={messages.reverse()}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => item.id}
        renderItem={({ item }) =>
          handoff && item.id === handoff.answerId ? (
            <Pressable
              className="my-2 min-h-12 flex-row items-center gap-2 rounded-xl border border-border bg-card px-3 py-2"
              accessibilityRole="button"
              disabled={!allowHandoff}
              onPress={() => onHandoff(handoff, true)}
            >
              <SymbolView
                name={handoff.intent.mode === "agent" ? "robot" : "magnifyingglass"}
                size={16}
                tintColorClassName="accent-icon"
              />
              <Text className="flex-1 text-sm font-t3-medium">
                {handoff.intent.mode === "agent"
                  ? gt("Review Agent task")
                  : gt("Reference conversations")}
              </Text>
              <SymbolView name="chevron.right" size={13} tintColorClassName="accent-icon-muted" />
            </Pressable>
          ) : item.role === "user" ? (
            <View className="my-2 max-w-[90%] self-end rounded-2xl bg-card px-4 py-3">
              <Text selectable className="text-base">
                {item.text}
              </Text>
              {item.links.map((link) => (
                <Pressable
                  key={scopedThreadKey(link.environmentId, link.threadId)}
                  accessibilityRole="link"
                  onPress={() =>
                    open({ environmentId: link.environmentId, threadId: link.threadId })
                  }
                  className="mt-1 min-h-10 flex-row items-center gap-1.5 border-t border-border pt-1"
                >
                  <SymbolView
                    name="arrow.up.right"
                    size={13}
                    tintColorClassName="accent-icon-muted"
                  />
                  <Text
                    className="shrink text-xs font-t3-medium text-foreground-muted"
                    numberOfLines={2}
                  >
                    {link.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <View className="py-3">
              <SelectableMarkdownText
                markdown={item.text}
                writingDirection={markdownProseDirection(item.text)}
                textStyle={styles.nativeTextStyle}
                onLinkPress={openLink}
              />
            </View>
          )
        }
      />
      {status ? (
        <Pressable accessibilityRole="button" onPress={() => open(session)} className="py-2">
          <Text
            className={
              failed || error ? "text-sm text-danger-foreground" : "text-sm text-foreground-muted"
            }
          >
            {status}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
