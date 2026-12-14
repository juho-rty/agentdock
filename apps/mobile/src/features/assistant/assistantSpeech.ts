import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { splitAssistantBriefing } from "@t3tools/shared/assistantBriefing";

function isOwnUserMessage(item: OrchestrationV2ProjectedTurnItem["item"]): boolean {
  return (
    item.type === "user_message" &&
    !item.senderThreadId &&
    !item.linkedSender &&
    !item.idleCompaction &&
    !item.workflowScript
  );
}

/**
 * The Assistant's reply to one user message, as Markdown to read aloud. Null until that message is
 * in the conversation and the reply has finished streaming; empty when the reply has no words.
 */
export function assistantSpokenReply(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  messageId: string,
): string | null {
  const start = items.findIndex(
    ({ item }) => item.type === "user_message" && item.messageId === messageId,
  );
  if (start < 0) return null;
  const parts: string[] = [];
  for (const { item } of items.slice(start + 1)) {
    if (isOwnUserMessage(item)) break;
    if (item.type !== "assistant_message" || item.phase === "commentary") continue;
    if (item.streaming) return null;
    const { text, briefing } = splitAssistantBriefing(item.text);
    for (const part of [text, briefing?.summary ?? ""]) {
      if (part.trim()) parts.push(part.trim());
    }
  }
  return parts.join("\n\n");
}
