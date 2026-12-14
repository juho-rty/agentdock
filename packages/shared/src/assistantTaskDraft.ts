export interface AssistantTaskDraftCandidate {
  readonly title: string;
  readonly summary: string;
  readonly description: string;
  readonly steps: ReadonlyArray<string>;
}

export interface AssistantTaskDraftFromMessage {
  /** Pre-filled draft for the whole message (or its single focal item). */
  readonly defaultDraft: AssistantTaskDraftCandidate;
  /** Distinct actionable items found in the message, when there are two or more. */
  readonly candidates: ReadonlyArray<AssistantTaskDraftCandidate>;
}

const MAX_TITLE_CHARS = 120;
const MAX_SUMMARY_CHARS = 180;
const MAX_DESCRIPTION_CHARS = 1200;
const MAX_STEPS = 6;
const MAX_CANDIDATES = 8;

const FENCED_CODE_BLOCK = /```[\s\S]*?(?:```|$)/g;
const MARKDOWN_IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;
const MARKDOWN_LINK = /\[([^\]]+)\]\([^)]*\)/g;
const INLINE_CODE = /`([^`]+)`/g;
const BOLD_OR_ITALIC =
  /(^|[\s([{"'·.,:;!?/-])(\*\*|__|~~|\*|_)(?=\S)(.+?)\2(?=$|[\s)\]}"'·.,:;!?/-])/g;
const HEADING_PREFIX = /^[ \t]{0,3}#{1,6}[ \t]+/;
const LIST_ITEM = /^([ \t]*)(?:[-*+]|(\d+)[.)])[ \t]+(.+)$/;
const BOLD_LEAD_ITEM = /^\*\*([^*]{2,120}?)\*\*(?:\s*[:：\-–—]\s*(.*))?$/;
const CHECKBOX_PREFIX = /^\[[ xX]\]\s+/;

function cleanInlineMarkdown(text: string): string {
  return text
    .replace(MARKDOWN_IMAGE, "$1")
    .replace(MARKDOWN_LINK, "$1")
    .replace(INLINE_CODE, "$1")
    .replace(BOLD_OR_ITALIC, "$1$3")
    .replace(BOLD_OR_ITALIC, "$1$3")
    .replace(/\*\*/g, "")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function firstSentence(text: string, max: number): string {
  const clean = text.trim();
  if (!clean) return "";
  const match = /^(.+?[.!?。！？])(?:\s|$)/.exec(clean);
  return truncate(match ? match[1]! : clean, max);
}

function isMarkdownTableLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|");
}

function normalizeSteps(rawSteps: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const steps: string[] = [];
  for (const raw of rawSteps) {
    const clean = truncate(cleanInlineMarkdown(raw.replace(CHECKBOX_PREFIX, "")), 200);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    steps.push(clean);
    if (steps.length >= MAX_STEPS) break;
  }
  return steps;
}

/**
 * Extracts distinct actionable items from a structured Assistant message (such as numbered or
 * bulleted items with bold titles like `1. **Submit exposure list**: ...` and their sub-bullets).
 */
export function extractAssistantTaskCandidates(
  markdown: string,
): ReadonlyArray<AssistantTaskDraftCandidate> {
  const stripped = markdown.replace(FENCED_CODE_BLOCK, "\n").trim();
  if (!stripped) return [];
  const lines = stripped.split(/\r?\n/);

  interface RawCandidate {
    readonly indent: number;
    readonly title: string;
    readonly leadDetail: string;
    readonly subLines: string[];
  }

  const found: RawCandidate[] = [];
  let current: RawCandidate | null = null;

  for (const line of lines) {
    if (!line.trim()) {
      current = null;
      continue;
    }
    if (isMarkdownTableLine(line)) {
      current = null;
      continue;
    }
    if (HEADING_PREFIX.test(line)) {
      current = null;
      continue;
    }
    const listMatch = LIST_ITEM.exec(line);
    if (listMatch) {
      const indent = listMatch[1]!.replace(/\t/g, "  ").length;
      const body = listMatch[3]!.replace(CHECKBOX_PREFIX, "").trim();
      if (current !== null && indent > current.indent) {
        current.subLines.push(body);
        continue;
      }
      const boldLead = BOLD_LEAD_ITEM.exec(body);
      if (boldLead) {
        const title = truncate(cleanInlineMarkdown(boldLead[1]!), MAX_TITLE_CHARS);
        const leadDetail = cleanInlineMarkdown(boldLead[2] ?? "");
        if (title) {
          current = { indent, title, leadDetail, subLines: [] };
          found.push(current);
          continue;
        }
      }
      current = null;
      continue;
    }
    // Indented continuation paragraph under an item.
    if (current !== null && /^[ \t]{2,}/.test(line)) {
      current.subLines.push(line.trim());
      continue;
    }
    current = null;
  }

  const deduped: AssistantTaskDraftCandidate[] = [];
  const seenTitles = new Set<string>();
  for (const item of found) {
    const key = item.title.toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    const cleanedSubs = item.subLines.map(cleanInlineMarkdown).filter(Boolean);
    const descriptionParts = [item.leadDetail, ...cleanedSubs].filter(Boolean);
    const description = truncate(descriptionParts.join("\n"), MAX_DESCRIPTION_CHARS);
    const summary = truncate(
      firstSentence(item.leadDetail || cleanedSubs[0] || "", MAX_SUMMARY_CHARS),
      MAX_SUMMARY_CHARS,
    );
    const steps = normalizeSteps(cleanedSubs);
    deduped.push({
      title: item.title,
      summary,
      description,
      steps,
    });
    if (deduped.length >= MAX_CANDIDATES) break;
  }
  return deduped;
}

/**
 * Turns an Assistant conversation message into a clean task draft, plus clickable per-item
 * candidates when the message lists multiple distinct bolded topics or action items.
 */
export function buildAssistantTaskDraftFromMessage(
  markdown: string,
): AssistantTaskDraftFromMessage {
  const candidates = extractAssistantTaskCandidates(markdown);
  const stripped = markdown.replace(FENCED_CODE_BLOCK, "\n").trim();
  const lines = stripped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !isMarkdownTableLine(line));

  const rawSteps: string[] = [];
  let title = "";
  const descriptionLines: string[] = [];

  for (const line of lines) {
    const listMatch = LIST_ITEM.exec(line);
    if (listMatch) {
      const itemText = cleanInlineMarkdown(listMatch[3]!.replace(CHECKBOX_PREFIX, ""));
      if (itemText) {
        rawSteps.push(itemText);
        descriptionLines.push(`- ${itemText}`);
      }
      continue;
    }
    const clean = cleanInlineMarkdown(line.replace(HEADING_PREFIX, ""));
    if (!clean) continue;
    if (!title) {
      title = truncate(firstSentence(clean, MAX_TITLE_CHARS), MAX_TITLE_CHARS);
    }
    descriptionLines.push(clean);
  }

  if (!title) {
    title =
      candidates[0]?.title ??
      truncate(firstSentence(cleanInlineMarkdown(stripped), MAX_TITLE_CHARS), MAX_TITLE_CHARS);
  }

  const description = truncate(descriptionLines.join("\n"), MAX_DESCRIPTION_CHARS);
  const summarySource =
    descriptionLines.find((line) => !line.startsWith("- ") && line !== title) ??
    descriptionLines[0] ??
    "";
  const summary = truncate(
    firstSentence(summarySource.replace(/^- /, ""), MAX_SUMMARY_CHARS),
    MAX_SUMMARY_CHARS,
  );

  const defaultDraft: AssistantTaskDraftCandidate =
    candidates.length === 1
      ? candidates[0]!
      : {
          title,
          summary,
          description,
          steps: normalizeSteps(rawSteps),
        };

  return {
    defaultDraft,
    candidates: candidates.length >= 2 ? candidates : [],
  };
}
