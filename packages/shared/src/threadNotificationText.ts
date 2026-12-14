import { splitAssistantBriefing } from "./assistantBriefing.ts";

export type ThreadNotificationDetailKind =
  | "approval"
  | "input"
  | "completed"
  | "failed"
  | "limited"
  | "request";

const DEFAULT_DETAIL_MAX_CHARS = 160;
const DEFAULT_BODY_MAX_CHARS = 180;

const shortenText = (text: string, maxChars: number): string => {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (maxChars === 1) return "…";
  const slice = text.slice(0, maxChars - 1).trimEnd();
  return `${slice || text.slice(0, maxChars - 1)}…`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const nonEmptyString = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

/**
 * Strips Markdown formatting, code blocks, briefing fences, and obvious credential assignments
 * into a single plain-text line safe for system notifications and push alerts.
 */
export function notificationPlainExcerpt(
  text: string,
  maxChars = DEFAULT_DETAIL_MAX_CHARS,
): string {
  const trimmed = text.trim();
  if (!trimmed) return "";

  let source = trimmed;
  if (source.includes("agentdock-briefing")) {
    const { text: rest, briefing } = splitAssistantBriefing(source);
    if (briefing) {
      const suggestionFallback = briefing.suggestions[0]?.title ?? "";
      source = [briefing.summary, rest].filter(Boolean).join(" ") || suggestionFallback;
    }
  }

  const cleaned = source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(
      /\b(token|secret|password|passwd|api[_-]?key|authorization)\s*[:=]\s*\S+/gi,
      "$1 [redacted]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|ghp|gho|github_pat|xoxb|xoxp)-[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";
  return shortenText(cleaned, maxChars);
}

const unwrapTurnItem = (entry: unknown): Record<string, unknown> | null => {
  if (!isRecord(entry)) return null;
  if (isRecord(entry.item)) return entry.item;
  return entry;
};

const firstPlanLine = (markdown: string): string | null => {
  for (const rawLine of markdown.split(/\r?\n/)) {
    const cleaned = notificationPlainExcerpt(rawLine, 200);
    if (cleaned) return cleaned;
  }
  return null;
};

const errorItemDetail = (item: Record<string, unknown>): string | null => {
  const direct = nonEmptyString(item.message);
  if (direct) return direct;
  if (isRecord(item.failure)) {
    return nonEmptyString(item.failure.message);
  }
  return null;
};

const userInputItemDetail = (item: Record<string, unknown>): string | null => {
  if (!Array.isArray(item.questions)) return null;
  for (const question of item.questions) {
    if (!isRecord(question)) continue;
    const text = nonEmptyString(question.question) ?? nonEmptyString(question.header);
    if (text) return text;
  }
  return null;
};

const secretRequestDetail = (item: Record<string, unknown>): string | null =>
  nonEmptyString(item.reason) ?? nonEmptyString(item.label);

const linkRequestDetail = (item: Record<string, unknown>): string | null =>
  nonEmptyString(item.reason) ?? nonEmptyString(item.label) ?? nonEmptyString(item.hint);

const approvalItemDetail = (item: Record<string, unknown>): string | null =>
  nonEmptyString(item.prompt) ??
  nonEmptyString(item.reason) ??
  nonEmptyString(item.appName) ??
  nonEmptyString(item.requestKind);

const dynamicToolDetail = (
  item: Record<string, unknown>,
  options: { readonly includeSentMessage: boolean; readonly pendingOnly?: boolean },
): string | null => {
  if (options.pendingOnly && item.status === "completed") return null;
  const input = isRecord(item.input) ? item.input : null;
  const output = isRecord(item.output) ? item.output : null;
  if (options.includeSentMessage && output) {
    const sent = nonEmptyString(output.sentMessage) ?? nonEmptyString(output.message);
    if (sent) return sent;
    if (isRecord(output.task)) {
      const taskTitle = nonEmptyString(output.task.title);
      if (taskTitle) return taskTitle;
    }
  }
  if (input) {
    const inputDetail =
      nonEmptyString(input.summary) ??
      nonEmptyString(input.prompt) ??
      nonEmptyString(input.title) ??
      nonEmptyString(input.task);
    if (inputDetail) return inputDetail;
  }
  return options.pendingOnly ? nonEmptyString(item.toolName) : null;
};

/**
 * Extracts the most relevant human-readable detail (request prompt, error message, plan summary,
 * or assistant reply) for a thread notification from turn items and metadata.
 */
export function extractThreadNotificationDetail(input: {
  readonly kind: ThreadNotificationDetailKind;
  readonly items?: ReadonlyArray<unknown> | null | undefined;
  readonly lastMessage?: string | null | undefined;
  readonly lastError?: string | null | undefined;
  readonly maxChars?: number | undefined;
}): string | null {
  const maxChars = input.maxChars ?? DEFAULT_DETAIL_MAX_CHARS;
  const rawItems: Array<Record<string, unknown>> = [];
  if (Array.isArray(input.items)) {
    for (const entry of input.items) {
      const unwrapped = unwrapTurnItem(entry);
      if (unwrapped) rawItems.push(unwrapped);
    }
  }
  const reversed = [...rawItems].reverse();

  const pickByType = (
    types: ReadonlyArray<string>,
    extractor: (item: Record<string, unknown>) => string | null,
  ): string | null => {
    for (const type of types) {
      for (const item of reversed) {
        if (item.type !== type) continue;
        const found = extractor(item);
        if (found) return found;
      }
    }
    return null;
  };

  let rawDetail: string | null = null;

  if (input.kind === "failed" || input.kind === "limited") {
    rawDetail =
      nonEmptyString(input.lastError) ??
      pickByType(["error"], errorItemDetail) ??
      nonEmptyString(input.lastMessage);
  } else if (input.kind === "approval") {
    rawDetail =
      pickByType(["approval_request"], approvalItemDetail) ??
      pickByType(["secret_request"], secretRequestDetail) ??
      pickByType(["link_request"], linkRequestDetail) ??
      pickByType(["proposed_plan"], (item) =>
        nonEmptyString(item.markdown) ? firstPlanLine(String(item.markdown)) : null,
      ) ??
      pickByType(["command_execution"], (item) =>
        item.status !== "completed" ? nonEmptyString(item.input) : null,
      ) ??
      pickByType(["dynamic_tool"], (item) =>
        dynamicToolDetail(item, { includeSentMessage: false, pendingOnly: true }),
      ) ??
      nonEmptyString(input.lastMessage);
  } else if (input.kind === "input" || input.kind === "request") {
    rawDetail =
      pickByType(["user_input_request"], userInputItemDetail) ??
      pickByType(["secret_request"], secretRequestDetail) ??
      pickByType(["link_request"], linkRequestDetail) ??
      pickByType(["dynamic_tool"], (item) => {
        const toolName = nonEmptyString(item.toolName);
        if (toolName?.endsWith("assistant_pick_model") && isRecord(item.input)) {
          return nonEmptyString(item.input.summary);
        }
        return item.status !== "completed"
          ? dynamicToolDetail(item, { includeSentMessage: false, pendingOnly: true })
          : null;
      }) ??
      pickByType(["approval_request"], approvalItemDetail) ??
      nonEmptyString(input.lastMessage);
  } else {
    rawDetail =
      nonEmptyString(input.lastMessage) ??
      pickByType(["assistant_message"], (item) =>
        item.phase === "commentary" ? null : nonEmptyString(item.text),
      ) ??
      pickByType(["dynamic_tool"], (item) =>
        dynamicToolDetail(item, { includeSentMessage: true }),
      ) ??
      pickByType(["proposed_plan"], (item) =>
        nonEmptyString(item.markdown) ? firstPlanLine(String(item.markdown)) : null,
      );
  }

  if (!rawDetail) return null;
  const excerpt = notificationPlainExcerpt(rawDetail, maxChars);
  return excerpt || null;
}

/**
 * Formats a compact notification body containing both the thread title and work/request detail,
 * falling back cleanly when detail is absent or identical to the title.
 */
export function formatThreadNotificationBody(input: {
  readonly threadTitle: string;
  readonly detail?: string | null | undefined;
  readonly fallbackTitle?: string | undefined;
  readonly maxChars?: number | undefined;
}): string {
  const maxChars = input.maxChars ?? DEFAULT_BODY_MAX_CHARS;
  const cleanTitle = input.threadTitle.trim().replace(/\s+/g, " ");
  const cleanDetail = input.detail ? notificationPlainExcerpt(input.detail, maxChars) : "";
  if (cleanDetail && cleanDetail.toLowerCase() !== cleanTitle.toLowerCase()) {
    return cleanTitle ? shortenText(`${cleanTitle}: ${cleanDetail}`, maxChars) : cleanDetail;
  }
  return shortenText(cleanTitle || input.fallbackTitle || "Untitled thread", maxChars);
}
