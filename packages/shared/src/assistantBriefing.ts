export type AssistantBriefingSuggestionKind = "mail" | "calendar" | "code" | "research" | "task";

export interface AssistantBriefingSuggestion {
  readonly kind: AssistantBriefingSuggestionKind;
  readonly title: string;
  readonly detail: string;
  /** Sent to the Assistant when the user starts the suggestion. */
  readonly prompt: string;
  /** The saved Assistant task behind the suggestion, which clients open as its detail page. */
  readonly taskId: string | null;
}

export interface AssistantBriefing {
  /** How the Assistant addresses the user, when it knows. */
  readonly name: string | null;
  readonly summary: string;
  readonly suggestions: ReadonlyArray<AssistantBriefingSuggestion>;
}

const ASSISTANT_BRIEFING_FENCE = "agentdock-briefing";
const MAX_SUGGESTIONS = 4;
const KINDS = new Set<string>(["mail", "calendar", "code", "research", "task"]);
const FENCE_START = new RegExp("```" + ASSISTANT_BRIEFING_FENCE + "[^\\n]*\\n");

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function parseAssistantBriefing(json: string): AssistantBriefing | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const suggestions: AssistantBriefingSuggestion[] = [];
  for (const entry of Array.isArray(record.suggestions) ? record.suggestions : []) {
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as Record<string, unknown>;
    const title = text(item.title, 200);
    if (!title) continue;
    const kind = typeof item.kind === "string" && KINDS.has(item.kind) ? item.kind : "task";
    suggestions.push({
      kind: kind as AssistantBriefingSuggestionKind,
      title,
      detail: text(item.detail, 600),
      prompt: text(item.prompt, 2000) || title,
      taskId: text(item.taskId, 120) || null,
    });
    if (suggestions.length === MAX_SUGGESTIONS) break;
  }
  const summary = text(record.summary, 600);
  if (!summary && suggestions.length === 0) return null;
  return { name: text(record.name, 60) || null, summary, suggestions };
}

/**
 * Splits the Assistant's briefing block out of a message so clients render it as a card.
 * While a block is still streaming its partial JSON is hidden rather than shown as text.
 */
export function splitAssistantBriefing(message: string): {
  readonly text: string;
  readonly briefing: AssistantBriefing | null;
} {
  const start = FENCE_START.exec(message);
  if (!start) return { text: message, briefing: null };
  const bodyStart = start.index + start[0].length;
  const end = message.indexOf("```", bodyStart);
  const before = message.slice(0, start.index);
  if (end === -1) return { text: before.trimEnd(), briefing: null };
  const briefing = parseAssistantBriefing(message.slice(bodyStart, end));
  const rest = (before + message.slice(end + 3)).replace(/\n{3,}/g, "\n\n").trim();
  return briefing ? { text: rest, briefing } : { text: message, briefing: null };
}

/** The newest briefing among an Assistant thread's messages. */
export function latestAssistantBriefing(
  items: ReadonlyArray<{
    readonly item: { readonly type: string; readonly text?: string; readonly phase?: unknown };
  }>,
): AssistantBriefing | null {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!.item;
    if (item.type !== "assistant_message" || item.phase === "commentary" || !item.text) continue;
    if (!item.text.includes(ASSISTANT_BRIEFING_FENCE)) continue;
    const { briefing } = splitAssistantBriefing(item.text);
    if (briefing) return briefing;
  }
  return null;
}

export type AssistantDayPeriod = "morning" | "afternoon" | "evening";

export function assistantDayPeriod(hour: number): AssistantDayPeriod {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  return "evening";
}
