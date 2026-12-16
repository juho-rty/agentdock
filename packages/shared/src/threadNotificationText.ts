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
  const end = maxChars - 1;
  const slice = text.slice(0, /[\uD800-\uDBFF]/.test(text[end - 1] ?? "") ? end - 1 : end);
  return `${slice.trimEnd()}…`;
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
    .replace(/\b(?:sk-|ghp[-_]|gho[-_]|github_pat_|xoxb-|xoxp-)[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/[*_~]+/g, "")
    .replace(
      /\b(token|secret|password|passwd|api[_-]?key|authorization)\s*[:=]\s*(?:Bearer\s+)?\S+/gi,
      "$1 [redacted]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";
  return shortenText(cleaned, maxChars);
}

function assistantReplySummary(message: string, maxChars: number): string {
  const { text, briefing } = splitAssistantBriefing(message);
  const source = briefing
    ? briefing.summary ||
      briefing.suggestions
        .slice(0, 2)
        .map((suggestion) => suggestion.title)
        .join(" · ")
    : text;
  const prose = source
    .split(/<oai-mem-citation>|```agentdock-briefing/, 1)[0]!
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .trim();
  const content = prose.replace(/^\s{0,3}#{1,6}\s+[^\n]+\n/gm, "").trim() || prose;
  const cleaned = notificationPlainExcerpt(content, maxChars + 120)
    .replace(
      /^(?:안녕하세요|안녕하십니까|반갑습니다)(?:[,，]?\s*[^.!?\s,，]{1,24}님)?[.!?。！\s]+/u,
      "",
    )
    .replace(/^(?:hello|hi|hey)(?:,\s*[\p{L} '-]{1,32})?[!.]+\s*/iu, "")
    .replace(
      /^(?:(?:오늘은?\s*)?(?:무엇을|어떻게|뭘)\s*도와드릴까요|how (?:can|may) I help(?: you)?(?: today)?)[?？!.\s]*$/iu,
      "",
    )
    .trim();
  const sentences = cleaned.split(/(?<=[.!?。！？])\s+|(?<=[。！？])(?=\S)/u, 2);
  const first = sentences[0] ?? "";
  if (sentences.length > 1 && sentences.join(" ").length > maxChars)
    return shortenText(first, maxChars);
  return shortenText(sentences.join(" "), maxChars);
}

export function formatAssistantNotificationBody(
  kind: ThreadNotificationDetailKind,
  label: string,
  detail: string | null | undefined,
): string {
  const excerpt = notificationPlainExcerpt(detail ?? "");
  if (!excerpt || excerpt === label) return label;
  return kind === "completed"
    ? excerpt
    : shortenText(`${label} · ${excerpt}`, DEFAULT_DETAIL_MAX_CHARS);
}

const unwrapTurnItem = (entry: unknown): Record<string, unknown> | null => {
  if (!isRecord(entry)) return null;
  if (isRecord(entry.item)) return entry.item;
  return entry;
};

const isThinkingItem = (item: Record<string, unknown>): boolean =>
  [item.id, item.itemId, item.messageId].some(
    (value) => typeof value === "string" && value.toLowerCase().includes("thinking"),
  );

const parseJsonText = (item: Record<string, unknown>, prefix: "[" | "{"): unknown => {
  const text = nonEmptyString(item.text);
  if (!text || !text.startsWith(prefix)) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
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
    const failureMessage = nonEmptyString(item.failure.message);
    if (failureMessage) return failureMessage;
  }
  return nonEmptyString(item.text);
};

const userInputItemDetail = (item: Record<string, unknown>): string | null => {
  const questions = Array.isArray(item.questions)
    ? item.questions
    : (() => {
        const parsed = parseJsonText(item, "[");
        return Array.isArray(parsed) ? parsed : null;
      })();
  if (questions) {
    for (const question of questions) {
      if (!isRecord(question)) continue;
      const text = nonEmptyString(question.question) ?? nonEmptyString(question.header);
      if (text) return text;
    }
  }
  const text = nonEmptyString(item.text);
  return text ? firstPlanLine(text) : null;
};

const secretRequestDetail = (item: Record<string, unknown>): string | null =>
  nonEmptyString(item.reason) ?? nonEmptyString(item.label) ?? nonEmptyString(item.text);

const linkRequestDetail = (item: Record<string, unknown>): string | null =>
  nonEmptyString(item.reason) ??
  nonEmptyString(item.label) ??
  nonEmptyString(item.hint) ??
  nonEmptyString(item.text);

const approvalItemDetail = (item: Record<string, unknown>): string | null => {
  const direct =
    nonEmptyString(item.prompt) ??
    nonEmptyString(item.reason) ??
    nonEmptyString(item.appName) ??
    nonEmptyString(item.requestKind);
  if (direct) return direct;
  const text = nonEmptyString(item.text);
  return text ? firstPlanLine(text) : null;
};

const commandExecutionDetail = (item: Record<string, unknown>): string | null => {
  const direct = nonEmptyString(item.input);
  if (direct) return direct;
  const text = nonEmptyString(item.text);
  return text ? firstPlanLine(text.replace(/^\$\s*/, "")) : null;
};

const proposedPlanDetail = (item: Record<string, unknown>): string | null => {
  const markdown = nonEmptyString(item.markdown) ?? nonEmptyString(item.text);
  return markdown ? firstPlanLine(markdown) : null;
};

const dynamicToolDetail = (
  item: Record<string, unknown>,
  options: { readonly includeSentMessage: boolean; readonly pendingOnly?: boolean },
): string | null => {
  if (options.pendingOnly && item.status === "completed") return null;
  const parsed =
    !isRecord(item.input) && !isRecord(item.output) && nonEmptyString(item.toolName) === null
      ? parseJsonText(item, "{")
      : null;
  const payload = isRecord(parsed) ? parsed : null;
  const input = isRecord(item.input)
    ? item.input
    : payload && isRecord(payload.input)
      ? payload.input
      : null;
  const output = isRecord(item.output)
    ? item.output
    : payload && isRecord(payload.output)
      ? payload.output
      : null;
  const toolName =
    nonEmptyString(item.toolName) ?? (payload ? nonEmptyString(payload.toolName) : null);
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
  return options.pendingOnly ? toolName : null;
};

const dynamicToolInputDetail = (item: Record<string, unknown>): string | null => {
  const parsed =
    !isRecord(item.input) && !isRecord(item.output) && nonEmptyString(item.toolName) === null
      ? parseJsonText(item, "{")
      : null;
  const payload = isRecord(parsed) ? parsed : null;
  const toolName =
    nonEmptyString(item.toolName) ?? (payload ? nonEmptyString(payload.toolName) : null);
  const inputObj = isRecord(item.input)
    ? item.input
    : payload && isRecord(payload.input)
      ? payload.input
      : null;
  if (toolName?.endsWith("assistant_pick_model") && inputObj) {
    const summary = nonEmptyString(inputObj.summary);
    if (summary) return summary;
  }
  return item.status !== "completed"
    ? dynamicToolDetail(item, { includeSentMessage: false, pendingOnly: true })
    : null;
};

/**
 * Extracts the most relevant human-readable detail (request prompt, error message, plan summary,
 * or assistant reply) for a thread notification from turn items and metadata.
 */
export function extractThreadNotificationDetail(input: {
  readonly kind: ThreadNotificationDetailKind;
  readonly isAssistant?: boolean | undefined;
  readonly items?: ReadonlyArray<unknown> | null | undefined;
  readonly lastMessage?: string | null | undefined;
  readonly lastError?: string | null | undefined;
  readonly runId?: string | null | undefined;
  readonly requestId?: string | null | undefined;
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
  const explicitRunId = nonEmptyString(input.runId);
  const targetRunId =
    explicitRunId ??
    nonEmptyString(reversed.find((item) => nonEmptyString(item.runId) !== null)?.runId);
  const matchesTargetRun = (item: Record<string, unknown>): boolean => {
    if (targetRunId === null) return true;
    const itemRunId = nonEmptyString(item.runId);
    return itemRunId === null || itemRunId === targetRunId;
  };
  const scopedReversed = targetRunId === null ? reversed : reversed.filter(matchesTargetRun);
  const targetRequestId = nonEmptyString(input.requestId);

  const pickByType = (
    source: ReadonlyArray<Record<string, unknown>>,
    types: ReadonlyArray<string>,
    extractor: (item: Record<string, unknown>) => string | null,
  ): string | null => {
    for (const type of types) {
      for (const item of source) {
        if (item.type !== type) continue;
        const found = extractor(item);
        if (found) return found;
      }
    }
    return null;
  };

  const pickRequestDetail = (
    specs: ReadonlyArray<readonly [string, (item: Record<string, unknown>) => string | null]>,
  ): string | null => {
    const extractFrom = (source: ReadonlyArray<Record<string, unknown>>): string | null => {
      for (const [type, extractor] of specs) {
        const found = pickByType(source, [type], extractor);
        if (found) return found;
      }
      return null;
    };
    if (targetRequestId !== null) {
      const matchingRequest = reversed.filter(
        (item) => nonEmptyString(item.requestId) === targetRequestId,
      );
      const exact = extractFrom(matchingRequest);
      if (exact) return exact;
    }
    const pendingScoped = scopedReversed.filter((item) => item.status !== "completed");
    const pendingAll = reversed.filter((item) => item.status !== "completed");
    return extractFrom(pendingScoped) ?? extractFrom(pendingAll) ?? extractFrom(scopedReversed);
  };

  let rawDetail: string | null = null;

  if (input.kind === "failed" || input.kind === "limited") {
    rawDetail =
      nonEmptyString(input.lastError) ??
      pickByType(scopedReversed, ["error"], errorItemDetail) ??
      pickByType(reversed, ["error"], errorItemDetail) ??
      nonEmptyString(input.lastMessage);
  } else if (input.kind === "approval") {
    rawDetail =
      pickRequestDetail([
        ["approval_request", approvalItemDetail],
        ["secret_request", secretRequestDetail],
        ["link_request", linkRequestDetail],
        ["proposed_plan", proposedPlanDetail],
        [
          "command_execution",
          (item) => (item.status !== "completed" ? commandExecutionDetail(item) : null),
        ],
        [
          "dynamic_tool",
          (item) => dynamicToolDetail(item, { includeSentMessage: false, pendingOnly: true }),
        ],
      ]) ?? nonEmptyString(input.lastMessage);
  } else if (input.kind === "input" || input.kind === "request") {
    rawDetail =
      pickRequestDetail([
        ["user_input_request", userInputItemDetail],
        ["secret_request", secretRequestDetail],
        ["link_request", linkRequestDetail],
        ["dynamic_tool", dynamicToolInputDetail],
        ["approval_request", approvalItemDetail],
      ]) ?? nonEmptyString(input.lastMessage);
  } else if (input.isAssistant) {
    const final = pickByType(scopedReversed, ["assistant_message"], (item) =>
      item.phase === "commentary" || isThinkingItem(item) ? null : nonEmptyString(item.text),
    );
    const reply = final ?? nonEmptyString(input.lastMessage);
    return reply ? assistantReplySummary(reply, maxChars) || null : null;
  } else {
    const pickCompletedFrom = (source: ReadonlyArray<Record<string, unknown>>): string | null =>
      pickByType(source, ["assistant_message"], (item) =>
        item.phase === "commentary" || isThinkingItem(item) ? null : nonEmptyString(item.text),
      ) ??
      pickByType(source, ["dynamic_tool"], (item) =>
        dynamicToolDetail(item, { includeSentMessage: true }),
      ) ??
      pickByType(source, ["proposed_plan"], proposedPlanDetail);

    rawDetail =
      nonEmptyString(input.lastMessage) ??
      pickCompletedFrom(scopedReversed) ??
      (explicitRunId === null && targetRunId !== null ? pickCompletedFrom(reversed) : null);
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
