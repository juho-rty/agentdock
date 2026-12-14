export interface AssistantTaskDraftCandidate {
  readonly title: string;
  readonly summary: string;
  readonly description: string;
  readonly steps: ReadonlyArray<string>;
}

export interface AssistantTaskDraftFromMessage {
  /** Pre-filled draft for a single-topic message. */
  readonly defaultDraft: AssistantTaskDraftCandidate;
  /** Distinct actionable jobs found in the message, when there are two or more. */
  readonly candidates: ReadonlyArray<AssistantTaskDraftCandidate>;
}

export interface AssistantTaskSummaryRef {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly sourceMessageId?: string | undefined;
}

export type AssistantMessageTaskSlot<T extends AssistantTaskSummaryRef> =
  | { readonly kind: "saved"; readonly task: T }
  | { readonly kind: "candidate"; readonly candidate: AssistantTaskDraftCandidate };

export type AssistantMessageTaskPlan<T extends AssistantTaskSummaryRef> =
  | {
      readonly mode: "per-candidate";
      readonly slots: ReadonlyArray<AssistantMessageTaskSlot<T>>;
      readonly unaddedCandidates: ReadonlyArray<AssistantTaskDraftCandidate>;
    }
  | {
      readonly mode: "single";
      readonly linkedTasks: ReadonlyArray<T>;
      readonly defaultDraft: AssistantTaskDraftCandidate;
    };

const MAX_TITLE_CHARS = 120;
const MAX_COMPOSER_TITLE_CHARS = 200;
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
const SECTION_HEADING = /^[ \t]{0,3}#{2,4}[ \t]+(.+)$/;
const LIST_ITEM = /^([ \t]*)(?:[-*+]|(\d+)[.)])[ \t]+(.+)$/;
const BOLD_LEAD_ITEM = /^\*\*([^*]{2,120}?)\*\*(?:\s*[:：\-–—]\s*(.*))?$/;
const PLAIN_LEAD_ITEM = /^([^:\n—–]{2,80}?)(?:\s*[:：]\s+|\s+[—–]\s+)(\S.*)$/;
const CHECKBOX_PREFIX = /^\[([ xX])\]\s+/;
const LEADING_NUMBER_PREFIX = /^\d+[.)]\s+/;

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

function normalizeAssistantTaskTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim().toLowerCase();
}

export function summarizeAssistantTaskText(text: string): string {
  return truncate(firstSentence(cleanInlineMarkdown(text), MAX_SUMMARY_CHARS), MAX_SUMMARY_CHARS);
}

interface RawCandidate {
  readonly title: string;
  readonly leadDetail: string;
  readonly subLines: ReadonlyArray<string>;
}

function finalizeCandidates(
  found: ReadonlyArray<RawCandidate>,
): ReadonlyArray<AssistantTaskDraftCandidate> {
  const deduped: AssistantTaskDraftCandidate[] = [];
  const seenTitles = new Set<string>();
  for (const item of found) {
    const title = truncate(cleanInlineMarkdown(item.title), MAX_TITLE_CHARS);
    if (!title) continue;
    const key = normalizeAssistantTaskTitle(title);
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    const leadDetail = cleanInlineMarkdown(item.leadDetail);
    const cleanedSubs = item.subLines.map(cleanInlineMarkdown).filter(Boolean);
    const descriptionParts = [leadDetail, ...cleanedSubs].filter(Boolean);
    const description = truncate(descriptionParts.join("\n"), MAX_DESCRIPTION_CHARS);
    const summary = truncate(
      firstSentence(leadDetail || cleanedSubs[0] || "", MAX_SUMMARY_CHARS),
      MAX_SUMMARY_CHARS,
    );
    const steps = normalizeSteps(cleanedSubs);
    deduped.push({ title, summary, description, steps });
    if (deduped.length >= MAX_CANDIDATES) break;
  }
  return deduped;
}

function splitPlainLead(body: string): {
  readonly title: string;
  readonly leadDetail: string;
  readonly matched: boolean;
} {
  const boldLead = BOLD_LEAD_ITEM.exec(body);
  if (boldLead) {
    return {
      title: boldLead[1]!,
      leadDetail: boldLead[2] ?? "",
      matched: true,
    };
  }
  const plainLead = PLAIN_LEAD_ITEM.exec(body);
  if (plainLead && !/^https?$/i.test(plainLead[1]!.trim())) {
    return {
      title: plainLead[1]!,
      leadDetail: plainLead[2] ?? "",
      matched: true,
    };
  }
  return { title: body, leadDetail: "", matched: false };
}

function extractBoldLeadCandidates(lines: ReadonlyArray<string>): ReadonlyArray<RawCandidate> {
  interface MutableCandidate {
    readonly indent: number;
    readonly title: string;
    readonly leadDetail: string;
    readonly subLines: string[];
  }
  const found: MutableCandidate[] = [];
  let current: MutableCandidate | null = null;
  let sawBlankLine = false;

  for (const line of lines) {
    if (!line.trim()) {
      sawBlankLine = true;
      continue;
    }
    if (isMarkdownTableLine(line) || HEADING_PREFIX.test(line)) {
      current = null;
      sawBlankLine = false;
      continue;
    }
    const listMatch = LIST_ITEM.exec(line);
    if (listMatch) {
      const indent = listMatch[1]!.replace(/\t/g, "  ").length;
      const body = listMatch[3]!.replace(CHECKBOX_PREFIX, "").trim();
      if (current !== null && indent > current.indent) {
        current.subLines.push(body);
        sawBlankLine = false;
        continue;
      }
      sawBlankLine = false;
      const boldLead = BOLD_LEAD_ITEM.exec(body);
      if (boldLead) {
        current = {
          indent,
          title: boldLead[1]!,
          leadDetail: boldLead[2] ?? "",
          subLines: [],
        };
        found.push(current);
        continue;
      }
      current = null;
      continue;
    }
    if (!sawBlankLine && current !== null && /^[ \t]{2,}/.test(line)) {
      current.subLines.push(line.trim());
      continue;
    }
    current = null;
    sawBlankLine = false;
  }

  return found;
}

interface ParsedListItem {
  readonly indent: number;
  readonly body: string;
  readonly hasCheckbox: boolean;
  readonly subLines: string[];
}

function parseTopLevelListBlocks(
  lines: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<ParsedListItem>> {
  const blocks: Array<Array<ParsedListItem>> = [];
  let activeBlock: Array<ParsedListItem> = [];
  let current: ParsedListItem | null = null;
  let sawBlankLine = false;

  const flush = () => {
    if (activeBlock.length > 0) {
      blocks.push(activeBlock);
      activeBlock = [];
    }
    current = null;
  };

  for (const line of lines) {
    if (!line.trim()) {
      sawBlankLine = true;
      continue;
    }
    if (isMarkdownTableLine(line) || HEADING_PREFIX.test(line)) {
      flush();
      sawBlankLine = false;
      continue;
    }
    const listMatch = LIST_ITEM.exec(line);
    if (listMatch) {
      const indent = listMatch[1]!.replace(/\t/g, "  ").length;
      const rawBody = listMatch[3]!.trim();
      const hasCheckbox = CHECKBOX_PREFIX.test(rawBody);
      const body = rawBody.replace(CHECKBOX_PREFIX, "").trim();
      if (current !== null && indent > current.indent) {
        current.subLines.push(body);
        sawBlankLine = false;
        continue;
      }
      if (sawBlankLine && current !== null && indent !== current.indent) {
        flush();
      }
      sawBlankLine = false;
      const item: ParsedListItem = { indent, body, hasCheckbox, subLines: [] };
      activeBlock.push(item);
      current = item;
      continue;
    }
    if (!sawBlankLine && current !== null && /^[ \t]{2,}/.test(line)) {
      current.subLines.push(line.trim());
      continue;
    }
    flush();
    sawBlankLine = false;
  }

  flush();
  return blocks;
}

function extractStructuredListCandidates(
  lines: ReadonlyArray<string>,
): ReadonlyArray<RawCandidate> {
  const blocks = parseTopLevelListBlocks(lines);
  const found: RawCandidate[] = [];

  for (const block of blocks) {
    if (block.length < 2) continue;
    const splits = block.map((item) => ({ item, lead: splitPlainLead(item.body) }));
    const checkboxCount = block.filter((item) => item.hasCheckbox).length;
    const leadCount = splits.filter((entry) => entry.lead.matched).length;
    const hasNestedSteps = block.some((item) => item.subLines.length > 0);
    if (checkboxCount < 2 && leadCount < 2 && !hasNestedSteps) continue;

    for (const { item, lead } of splits) {
      found.push({
        title: lead.title,
        leadDetail: lead.leadDetail,
        subLines: item.subLines,
      });
    }
  }

  return found;
}

function extractHeadingCandidates(lines: ReadonlyArray<string>): ReadonlyArray<RawCandidate> {
  const sections: Array<{
    readonly numbered: boolean;
    readonly title: string;
    readonly bodyLines: string[];
    readonly stepLines: string[];
  }> = [];
  let current: {
    readonly numbered: boolean;
    readonly title: string;
    readonly bodyLines: string[];
    readonly stepLines: string[];
  } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || isMarkdownTableLine(line)) continue;
    const headingMatch = SECTION_HEADING.exec(line);
    if (headingMatch) {
      const rawTitle = headingMatch[1]!.trim();
      const numbered = LEADING_NUMBER_PREFIX.test(rawTitle);
      const title = rawTitle.replace(LEADING_NUMBER_PREFIX, "").trim();
      current = { numbered, title, bodyLines: [], stepLines: [] };
      sections.push(current);
      continue;
    }
    if (!current) continue;
    const listMatch = LIST_ITEM.exec(line);
    if (listMatch) {
      current.stepLines.push(listMatch[3]!.replace(CHECKBOX_PREFIX, "").trim());
    } else {
      current.bodyLines.push(trimmed);
    }
  }

  const populated = sections.filter(
    (section) => section.bodyLines.length > 0 || section.stepLines.length > 0,
  );
  if (populated.length < 2) return [];
  const numberedCount = populated.filter((section) => section.numbered).length;
  const steppedCount = populated.filter((section) => section.stepLines.length > 0).length;
  if (numberedCount < 2 && steppedCount < 2) return [];

  return populated.map((section) => ({
    title: section.title,
    leadDetail: section.bodyLines.join(" "),
    subLines: section.stepLines,
  }));
}

/**
 * Extracts distinct actionable jobs from a structured Assistant message: bold-lead list items
 * (`1. **Submit exposure list**: ...`), checkbox lists, `Title: detail` lists, lists with
 * nested sub-steps, or multi-heading job breakdowns. Leaves plain sequential step lists alone.
 */
export function extractAssistantTaskCandidates(
  markdown: string,
): ReadonlyArray<AssistantTaskDraftCandidate> {
  const stripped = markdown.replace(FENCED_CODE_BLOCK, "\n").trim();
  if (!stripped) return [];
  const lines = stripped.split(/\r?\n/);

  const boldCandidates = finalizeCandidates(extractBoldLeadCandidates(lines));
  if (boldCandidates.length > 0) return boldCandidates;

  const listCandidates = finalizeCandidates(extractStructuredListCandidates(lines));
  if (listCandidates.length >= 2) return listCandidates;

  const headingCandidates = finalizeCandidates(extractHeadingCandidates(lines));
  if (headingCandidates.length >= 2) return headingCandidates;

  return [];
}

/**
 * Turns an Assistant conversation message into a single-task draft, plus distinct per-job
 * candidates when the message lists multiple actionable items.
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

/**
 * Decides the task chips shown under a finished Assistant reply: one chip per detected job when
 * the reply lists multiple jobs (turning into a linked task chip once saved), or a single
 * Add-to-tasks flow for single-topic messages.
 */
export function planAssistantMessageTaskActions<T extends AssistantTaskSummaryRef>(input: {
  readonly messageId: string;
  readonly text: string;
  readonly savedTasks: ReadonlyArray<T>;
}): AssistantMessageTaskPlan<T> {
  const linkedTasks = input.savedTasks.filter(
    (task) => task.sourceMessageId === input.messageId && task.status !== "dismissed",
  );
  const candidates = extractAssistantTaskCandidates(input.text);
  if (candidates.length < 2) {
    return {
      mode: "single",
      linkedTasks,
      defaultDraft: buildAssistantTaskDraftFromMessage(input.text).defaultDraft,
    };
  }

  const usedTaskIds = new Set<string>();
  const openTasksByTitle = new Map<string, Array<T>>();
  for (const task of input.savedTasks) {
    if (task.status !== "suggested" && task.status !== "started") continue;
    const key = normalizeAssistantTaskTitle(task.title);
    const list = openTasksByTitle.get(key);
    if (list) list.push(task);
    else openTasksByTitle.set(key, [task]);
  }

  const slots: Array<AssistantMessageTaskSlot<T>> = [];
  const unaddedCandidates: Array<AssistantTaskDraftCandidate> = [];

  for (const candidate of candidates) {
    const key = normalizeAssistantTaskTitle(candidate.title);
    const matchedLinked = linkedTasks.find(
      (task) => !usedTaskIds.has(task.id) && normalizeAssistantTaskTitle(task.title) === key,
    );
    const matchedOpen =
      matchedLinked ?? openTasksByTitle.get(key)?.find((task) => !usedTaskIds.has(task.id));
    if (matchedOpen) {
      usedTaskIds.add(matchedOpen.id);
      slots.push({ kind: "saved", task: matchedOpen });
    } else {
      slots.push({ kind: "candidate", candidate });
      unaddedCandidates.push(candidate);
    }
  }

  for (const task of linkedTasks) {
    if (!usedTaskIds.has(task.id)) {
      slots.push({ kind: "saved", task });
    }
  }

  return {
    mode: "per-candidate",
    slots,
    unaddedCandidates,
  };
}

/**
 * Splits quick-add input from the Tasks composer into one draft per job: multi-item bullet,
 * numbered, or checkbox lists become separate tasks, while a title followed by notes or bullet
 * steps stays one task with its own steps.
 */
export function parseAssistantTaskInputsFromText(
  rawText: string,
): ReadonlyArray<AssistantTaskDraftCandidate> {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const extracted = extractAssistantTaskCandidates(trimmed);
  if (extracted.length >= 2) return extracted;

  const lines = trimmed.split(/\r?\n/);
  const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
  const firstLineMatch = LIST_ITEM.exec(nonEmptyLines[0] ?? "");
  if (firstLineMatch) {
    const blocks = parseTopLevelListBlocks(lines);
    const totalTopLevel = blocks.reduce((sum, block) => sum + block.length, 0);
    // Only split into multiple tasks when every non-empty line belongs to the list blocks.
    const accountedLines = blocks.reduce(
      (sum, block) => sum + block.reduce((acc, item) => acc + 1 + item.subLines.length, 0),
      0,
    );
    if (totalTopLevel >= 2 && accountedLines === nonEmptyLines.length) {
      const splitItems = finalizeCandidates(
        blocks.flatMap((block) =>
          block.map((item) => {
            const lead = splitPlainLead(item.body);
            return {
              title: lead.title,
              leadDetail: lead.leadDetail,
              subLines: item.subLines,
            };
          }),
        ),
      );
      if (splitItems.length >= 2) return splitItems;
    }
  }

  const firstRaw = nonEmptyLines[0]!.trim();
  const firstList = LIST_ITEM.exec(firstRaw);
  const firstBody = firstList ? firstList[3]!.replace(CHECKBOX_PREFIX, "").trim() : firstRaw;
  const title = cleanInlineMarkdown(firstBody).slice(0, MAX_COMPOSER_TITLE_CHARS).trim();
  if (!title) return [];

  const restLines = nonEmptyLines.slice(1);
  const rawSteps: string[] = [];
  const descriptionLines: string[] = [];
  const proseLines: string[] = [];

  for (const line of restLines) {
    const listMatch = LIST_ITEM.exec(line);
    if (listMatch) {
      const stepText = cleanInlineMarkdown(listMatch[3]!.replace(CHECKBOX_PREFIX, ""));
      if (stepText) {
        rawSteps.push(stepText);
        descriptionLines.push(`- ${stepText}`);
      }
      continue;
    }
    const clean = cleanInlineMarkdown(line);
    if (clean) {
      proseLines.push(clean);
      descriptionLines.push(clean);
    }
  }

  const overflowDescription = firstBody.length > title.length ? cleanInlineMarkdown(firstBody) : "";
  const description = truncate(
    [overflowDescription, ...descriptionLines].filter(Boolean).join("\n"),
    MAX_DESCRIPTION_CHARS,
  );
  const summary = proseLines[0] ? summarizeAssistantTaskText(proseLines[0]) : "";

  return [
    {
      title,
      summary,
      description,
      steps: normalizeSteps(rawSteps),
    },
  ];
}
