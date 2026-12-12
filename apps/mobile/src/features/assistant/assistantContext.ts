import type {
  AssistantRequest,
  OrchestrationV2ProjectedTurnItem,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { MAX_SOURCES, type AssistantSource } from "./assistantRouting";

import { displayRequest } from "@t3tools/shared/assistantRouting";
type Message = { readonly role: "user" | "assistant"; readonly text: string };
export interface AssistantExcerpt {
  readonly source: AssistantSource;
  readonly messages: readonly Message[];
}
export interface ThreadPreview {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
}

export function conversationMessage(
  item: OrchestrationV2ProjectedTurnItem["item"],
): Message | null {
  if (
    item.type === "user_message" &&
    item.createdBy === "user" &&
    !item.scheduledTaskId &&
    !item.senderThreadId &&
    !item.linkedSender &&
    !item.workflowScript &&
    !item.idleCompaction
  ) {
    return { role: "user", text: displayRequest(item.text) };
  }
  if (item.type === "assistant_message" && item.phase !== "commentary")
    return { role: "assistant", text: item.text };
  return null;
}

// Limit what leaves the source. Reviews show the exact redacted strings before
// they are copied into another conversation. Original messages stay untouched.
function excerpt(text: string, limit: number) {
  const cleaned = text
    .trim()
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:sk-(?:proj-|ant-)?|github_pat_|gh[pousr]_|xox[baprs]-)[a-zA-Z0-9_-]{12,}/g,
      "[redacted]",
    )
    .replace(
      /(?:\bbearer\s+|(?:api[ _-]?key|password|passwd|access[ _-]?token|refresh[ _-]?token|token|secret|비밀번호|인증코드)["']?\s*[=:]\s*["']?)[^\s,"']+/gi,
      "[redacted]",
    );
  return cleaned.length <= limit
    ? cleaned
    : cleaned.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "") + "…";
}

export function readExcerpt(
  source: AssistantSource,
  preview: ThreadPreview,
): AssistantExcerpt | null {
  if (preview.threadId !== source.id || preview.projectId !== source.projectId) return null;
  const messages: Message[] = [];
  let matched = false;
  for (let i = preview.items.length - 1; i >= 0 && messages.length < 4; i--) {
    const row = preview.items[i]!;
    if (row.visibility === "synthetic" || row.sourceThreadId !== source.id) continue;
    const item = row.item;
    if (item.type !== "user_message" && item.type !== "assistant_message") continue;
    if (item.type === "assistant_message" && (item.streaming || item.phase === "partial_answer"))
      continue;
    const message = conversationMessage(item);
    if (
      !message?.text.trim() ||
      (message.role === "assistant" && message.text.trim().startsWith("AGENTDOCK_"))
    )
      continue;
    if (item.messageId === source.match?.messageId) matched = true;
    messages.unshift({
      role: message.role,
      text: excerpt(message.text, messages.length < 2 ? 1100 : 480),
    });
  }
  // A full-text hit may be months older than the newest window.
  if (
    !matched &&
    source.match?.snippet &&
    source.match.threadId === source.id &&
    source.match.environmentId === source.environmentId &&
    source.match.projectId === source.projectId
  ) {
    messages.unshift({ role: source.match.source, text: excerpt(source.match.snippet, 240) });
  }
  return messages.length ? { source, messages } : null;
}

export function modelSources(excerpts: readonly AssistantExcerpt[]): AssistantRequest["sources"] {
  return excerpts.slice(0, MAX_SOURCES).map(({ source, messages }) => ({
    title: excerpt(source.title, 200),
    waitingFor: source.attention,
    messages,
  }));
}

// Produce a readable document only for a confirmed transfer. No commands or
// routing data are appended to the user's message.
export function transferNotes(
  history: AssistantRequest["history"],
  excerpts: readonly AssistantExcerpt[],
  labels: { user: string; assistant: string },
) {
  const format = (messages: AssistantRequest["history"]) =>
    messages.map(({ role, text }) => labels[role] + "\n" + text).join("\n\n");
  return [
    format(history.slice(-4).map(({ role, text }) => ({ role, text: excerpt(text, 2000) }))),
    ...modelSources(excerpts).map(({ title, messages }) => title + "\n\n" + format(messages)),
  ]
    .filter(Boolean)
    .join("\n\n---\n\n");
}
