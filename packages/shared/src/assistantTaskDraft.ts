// @effect-diagnostics globalDate:off -- Due-date extraction resolves local calendar dates from natural-language phrasing without an Effect runtime.
export interface AssistantTaskDraftCandidate {
  readonly title: string;
  /** Original cleaned lead/heading before shortening, kept for title refinement and deduplication. */
  readonly rawTitle?: string | undefined;
  readonly summary: string;
  readonly description: string;
  /** YYYY-MM-DD extracted from deadline/date wording when present. */
  readonly dueAt?: string | undefined;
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

const MAX_RAW_TITLE_CHARS = 120;
const MAX_KOREAN_TITLE_CHARS = 20;
const MAX_ENGLISH_TITLE_WORDS = 6;
const MAX_ENGLISH_TITLE_CHARS = 44;
const MAX_GENERATED_KOREAN_CHARS = 26;
const MAX_GENERATED_LATIN_CHARS = 52;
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
const PLAIN_LEAD_ITEM = /^([^:\n—–]{2,100}?)(?:\s*[:：]\s+|\s+[—–]\s+)(\S.*)$/;
const CHECKBOX_PREFIX = /^\[([ xX])\]\s+/;
const LEADING_NUMBER_PREFIX = /^\d+[.)]\s+/;
const HANGUL_CHAR = /[가-힣]/;

const ENGLISH_MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const KOREAN_WEEKDAYS: Readonly<Record<string, number>> = {
  일: 0,
  월: 1,
  화: 2,
  수: 3,
  목: 4,
  금: 5,
  토: 6,
};

const ENGLISH_WEEKDAYS: Readonly<Record<string, number>> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const KOREAN_FILLER_TOKENS = new Set([
  "대상",
  "관련",
  "내용",
  "최종",
  "전체",
  "여유",
  "공간",
  "위한",
  "대한",
  "관한",
  "및",
  "측정인원",
]);

const KOREAN_CONVERSATIONAL_OPENER =
  /^(?:지금은\s*\d{1,2}시|좋은\s*(?:선택|생각|질문|아이디어)|알겠(?:어요|습니다)|네[,.!]?\s*(?:알겠|확인)|확인했(?:어요|습니다)|감사합니다|안녕하세요|반갑습니다|완료했(?:어요|습니다)|끝났(?:어요|습니다))/;

const ENGLISH_CONVERSATIONAL_OPENER =
  /^(?:great\s+(?:question|choice|idea)|sounds?\s+good|got\s+it|sure\b|okay\b|ok\b|thanks\b|thank\s+you\b|here\s+(?:is|are)\b)/i;

const KOREAN_ACTION_NOUN_TAIL =
  /(제출|확정|계획|검토|수정|정리|확인|회신|답장|준비|작성|업데이트|신청|예약|공유|전달|요청|배포|점검|추가|삭제|교체|측정|촬영|조사|설치|보완|발송|전송|분석|비교|정비|보고|완료|처리)$/;

const ENGLISH_DANGLING_TAIL =
  /^(?:to|for|of|with|in|on|at|by|from|into|about|the|a|an|your|our|my|and|or|toward|towards)$/i;

const ENGLISH_REDUNDANT_ARTICLE = /^(?:the|a|an|your|our|my)$/i;

const HAS_DATE_OR_DEADLINE_CUE =
  /\b(?:20\d{2}[-./]\d{1,2}[-./]\d{1,2}|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|by|before|due|until|target|deadline|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\b|\d{1,2}\/\d{1,2}|\d{1,2}\s*월\s*\d{1,2}\s*일|(?:오늘|내일|모레|이번\s*주|다음\s*주|금주|차주|[월화수목금토일]요일|까지|마감|목표|예정|\d{1,2}시)/i;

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

const ABBREVIATION_END =
  /\b(?:prof|dr|mr|mrs|ms|st|jr|sr|vs|etc|e\.g|i\.e|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/i;

function splitSentences(text: string): ReadonlyArray<string> {
  const clean = text.trim();
  if (!clean) return [];
  const parts: string[] = [];
  let start = 0;
  const boundary = /[.!?。！？](?:\s+|$)/g;
  for (let match = boundary.exec(clean); match !== null; match = boundary.exec(clean)) {
    const punct = clean[match.index];
    if (punct === "." && ABBREVIATION_END.test(clean.slice(start, match.index))) {
      continue;
    }
    const end = match.index + 1;
    const segment = clean.slice(start, end).trim();
    if (segment) parts.push(segment);
    start = match.index + match[0].length;
  }
  const tail = clean.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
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

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatValidYmd(year: number, month: number, day: number): string | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const date = new Date(year, month - 1, day);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return undefined;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function addDays(base: Date, days: number): string {
  const copy = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return `${copy.getFullYear()}-${pad2(copy.getMonth() + 1)}-${pad2(copy.getDate())}`;
}

function resolveMonthDay(month: number, day: number, ref: Date): string | undefined {
  const refStart = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const thisYear = formatValidYmd(ref.getFullYear(), month, day);
  if (!thisYear) return undefined;
  const candidate = new Date(ref.getFullYear(), month - 1, day);
  const diffDays = (candidate.getTime() - refStart.getTime()) / 86_400_000;
  if (diffDays < -60) {
    return formatValidYmd(ref.getFullYear() + 1, month, day) ?? thisYear;
  }
  return thisYear;
}

function resolveWeekday(targetDow: number, ref: Date, modifier: "this" | "next" | null): string {
  const refDow = ref.getDay();
  if (modifier === "next") {
    const refMonIndex = (refDow + 6) % 7;
    const targetMonIndex = (targetDow + 6) % 7;
    const daysToNextMonday = 7 - refMonIndex;
    return addDays(ref, daysToNextMonday + targetMonIndex);
  }
  const diff = (targetDow - refDow + 7) % 7;
  return addDays(ref, diff);
}

/**
 * Extracts a `YYYY-MM-DD` due date from explicit or relative Korean/English deadline wording.
 */
export function extractAssistantTaskDueDate(
  text: string,
  referenceDate: Date = new Date(),
): string | undefined {
  const clean = cleanInlineMarkdown(text);
  if (!clean) return undefined;

  const isoMatch = /\b(20\d{2})[-./](\d{1,2})[-./](\d{1,2})\b/.exec(clean);
  if (isoMatch) {
    return formatValidYmd(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  const koMonthDay = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(clean);
  if (koMonthDay) {
    return resolveMonthDay(Number(koMonthDay[1]), Number(koMonthDay[2]), referenceDate);
  }

  const enMonthDay =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(20\d{2}))?\b/i.exec(
      clean,
    );
  if (enMonthDay) {
    const month = ENGLISH_MONTHS[enMonthDay[1]!.toLowerCase()];
    const day = Number(enMonthDay[2]);
    if (month !== undefined) {
      return enMonthDay[3]
        ? formatValidYmd(Number(enMonthDay[3]), month, day)
        : resolveMonthDay(month, day, referenceDate);
    }
  }

  const slashDate = /(?:^|[^\d/])(\d{1,2})\/(\d{1,2})(?!\s*(?:\/|steps?\b|단계|건|개|명))/.exec(
    clean,
  );
  if (slashDate) {
    const month = Number(slashDate[1]);
    const day = Number(slashDate[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return resolveMonthDay(month, day, referenceDate);
    }
  }

  if (/(?:^|\s)(?:오늘|당일)(?:\s|$|까지|전까지|마감|오전|오후|\d{1,2}시)/.test(clean)) {
    return addDays(referenceDate, 0);
  }
  if (/(?:^|\s)내일(?:\s|$|까지|전까지|마감|오전|오후|\d{1,2}시)/.test(clean)) {
    return addDays(referenceDate, 1);
  }
  if (/(?:^|\s)모레(?:\s|$|까지|전까지|마감|오전|오후|\d{1,2}시)/.test(clean)) {
    return addDays(referenceDate, 2);
  }

  if (/\btoday\b/i.test(clean)) return addDays(referenceDate, 0);
  if (/\btomorrow\b/i.test(clean)) return addDays(referenceDate, 1);

  const koWeekday = /(이번\s*주|다음\s*주|금주|차주)?\s*([월화수목금토일])요일/.exec(clean);
  if (koWeekday) {
    const dow = KOREAN_WEEKDAYS[koWeekday[2]!];
    if (dow !== undefined) {
      const modRaw = koWeekday[1]?.replace(/\s+/g, "") ?? "";
      const modifier =
        modRaw === "다음주" || modRaw === "차주"
          ? "next"
          : modRaw === "이번주" || modRaw === "금주"
            ? "this"
            : null;
      return resolveWeekday(dow, referenceDate, modifier);
    }
  }

  const enWeekday =
    /\b(?:(?:by|before|due(?:\s+on|\s+by)?|on|until|for)\s+)?(?:(this|next)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.exec(
      clean,
    );
  if (enWeekday) {
    const dow = ENGLISH_WEEKDAYS[enWeekday[2]!.toLowerCase()];
    if (dow !== undefined) {
      const mod = enWeekday[1]?.toLowerCase();
      return resolveWeekday(
        dow,
        referenceDate,
        mod === "next" ? "next" : mod === "this" ? "this" : null,
      );
    }
  }

  return undefined;
}

function stripLeadingTags(text: string): string {
  return text
    .replace(LEADING_NUMBER_PREFIX, "")
    .replace(/^(?:step\s+\d+\s*[:.)-]?\s*)/i, "")
    .replace(/^(?:\[[^\]]{1,28}\]\s*)+/, "")
    .replace(/^(?:todo|to-do|action\s+needed|follow\s*-?\s*up|task|할\s*일|작업)\s*[:：-]\s*/i, "")
    .trim();
}

function pickCoreSentence(text: string): string {
  const sentences = splitSentences(text);
  if (sentences.length <= 1) return text.trim();
  for (const sentence of sentences) {
    const stripped = stripLeadingTags(sentence);
    if (!stripped) continue;
    if (
      KOREAN_CONVERSATIONAL_OPENER.test(stripped) ||
      ENGLISH_CONVERSATIONAL_OPENER.test(stripped)
    ) {
      continue;
    }
    return stripped;
  }
  return sentences[0]!;
}

function stripParentheticalNotes(text: string): string {
  return text
    .replace(
      /\s*\((?:[^()]{0,40}(?:\d{1,2}[./-]\d{1,2}|월|일|요일|마감|목표|예정|까지|optional|urgent|asap|순천향대|학부사무실)[^()]{0,40}|[월화수목금토일])\)/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
}

function stripDatesAndDeadlines(text: string): string {
  let result = text;

  // Korean dates, weekdays, times, and deadline expressions
  result = result.replace(
    /(?:이번\s*주|다음\s*주|금주|차주)?\s*[월화수목금토일]요일(?:\s*(?:오전|오후))?(?:\s*\d{1,2}시(?:\s*\d{1,2}분)?)?(?:\s*(?:까지|전까지|마감|목표|예정|안에|내로|에))?/g,
    " ",
  );
  result = result.replace(
    /(?:20\d{2}[-./])?\d{1,2}[-./]\d{1,2}(?:\s*\([월화수목금토일]\))?(?:\s*(?:오전|오후))?(?:\s*\d{1,2}(?::\d{2}|시(?:\s*\d{1,2}분)?))?(?:\s*(?:까지|전까지|마감|목표|예정|에))?/g,
    " ",
  );
  result = result.replace(
    /\d{1,2}\s*월\s*\d{1,2}\s*일(?:\s*\([월화수목금토일]\))?(?:\s*(?:오전|오후))?(?:\s*\d{1,2}(?::\d{2}|시(?:\s*\d{1,2}분)?))?(?:\s*(?:까지|전까지|마감|목표|예정|에))?/g,
    " ",
  );
  result = result.replace(
    /(?:오늘|내일|모레|이번\s*주|다음\s*주|금주|차주|당일)(?:\s*(?:오전|오후))?(?:\s*\d{1,2}시(?:\s*\d{1,2}분)?)?\s*(?:까지|전까지|안에|내로|마감|목표|예정)/g,
    " ",
  );
  result = result.replace(
    /(?:오전|오후)?\s*\d{1,2}시(?:\s*\d{1,2}분)?(?:\s*(?:까지|전까지|마감|에))?/g,
    " ",
  );
  result = result.replace(/(?:^|\s)(?:오늘|내일|모레)(?=\s|$)/g, " ");

  // English deadline phrases (preposition + date/weekday/relative day + optional target/deadline)
  result = result.replace(
    /\b(?:toward(?:s)?(?:\s+(?:your|the|our|this|a))?|by|before|due(?:\s+on|\s+by)?|until|on|for)\s+(?:(?:this|next)\s+)?(?:today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*20\d{2})?|20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2})(?:\s+(?:at\s+)?\d{1,2}(?::\d{2})?\s*(?:am|pm))?(?:\s+(?:target|deadline))?\b/gi,
    " ",
  );
  result = result.replace(
    /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*20\d{2})?(?:\s+(?:target|deadline))?\b/gi,
    " ",
  );
  result = result.replace(
    /\b(?:this|next)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi,
    " ",
  );
  result = result.replace(/\b(?:today|tomorrow)\b/gi, " ");
  result = result.replace(/\b(?:target|deadline)\s*$/i, " ");

  return result.replace(/\s+/g, " ").trim();
}

function stripConversationalFiller(text: string): string {
  let result = text;

  // Korean lead-ins
  result = result.replace(
    /^(?:먼저|우선|그리고|또한|추가로|참고로|혹시|제발|부탁드리는데|확인해\s*보니|정해\s*주셔야\s*할\s*건|챙겨야\s*할\s*건|해야\s*할\s*(?:일|것)은|필요한\s*(?:일|것)은)\s+/u,
    "",
  );
  result = result.replace(/^(?:정해\s*주셔야\s*할\s*건|챙겨야\s*할\s*건)\s+/u, "");

  // English lead-ins (repeat twice for chained politeness like "Please remember to ...")
  for (let i = 0; i < 2; i += 1) {
    result = result.replace(
      /^(?:please|kindly|remember\s+to|don['’]t\s+forget\s+to|make\s+sure\s+(?:to|you)|be\s+sure\s+to|(?:you|we|i)\s+(?:should|need\s+to|have\s+to|must|can|will|ought\s+to)|need\s+to|needs\s+to|have\s+to|let['’]s|try\s+to|go\s+ahead\s+and)\s+/i,
      "",
    );
  }

  // Trailing explanatory clauses in English
  result = result.replace(/(?:,\s*which\s+.+|\s+(?:so\s+that|because|in\s+order\s+to)\s+.+)$/i, "");

  // Korean wordy verb endings -> crisp core action noun
  result = result.replace(
    /계획\s*(?:을\s*)?(?:세우기|세워야\s*(?:해요|합니다)|세워\s*주세요|수립하기|짜기|작성하기)\s*[.!?。！？]*$/u,
    "계획",
  );
  result = result.replace(
    /([가-힣A-Za-z0-9]{2,})(?:을|를)?\s*(?:해\s*주셔야\s*(?:해요|합니다)|해\s*주셨(?:어요|습니다)|해\s*주세요|해\s*줘요|해\s*줘|해야\s*(?:해요|합니다|돼요|됩니다|함)|하셔야\s*(?:해요|합니다)|하세요|하기|합니다|해요)\s*[.!?。！？]*$/u,
    (_full, stem: string) => (KOREAN_ACTION_NOUN_TAIL.test(stem) ? stem : `${stem}`),
  );
  result = result.replace(/\s*(?:하나예요|하나입니다|이에요|예요|입니다)\s*[.!?。！？]*$/u, "");

  return result
    .replace(/[\s,;:·\-–—]+$/g, "")
    .replace(/[.!?。！？]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function compactKoreanTitle(text: string): string {
  let result = text.trim();

  // Strip a leading recipient/location phrase ("학부사무실에 노출도 평가 대상 명단 제출") when long.
  if (result.length > MAX_KOREAN_TITLE_CHARS) {
    const withoutDestination = result
      .replace(/^[^\s]{2,12}(?:에게|한테|에서|에|으로|로)\s+/u, "")
      .trim();
    if (withoutDestination.length >= 6 && withoutDestination.split(/\s+/).length >= 2) {
      result = withoutDestination;
    }
  }

  // Drop low-signal modifier words when the title is moderately long, preserving at least 2 tokens.
  if (result.length > 12) {
    const tokens = result.split(/\s+/);
    if (tokens.length >= 3) {
      const filtered: string[] = [];
      for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i]!;
        const isLast = i === tokens.length - 1;
        if (!isLast && KOREAN_FILLER_TOKENS.has(token)) continue;
        filtered.push(token);
      }
      if (filtered.length >= 2) {
        result = filtered.join(" ");
      }
    }
  }
  if (result.length <= MAX_KOREAN_TITLE_CHARS) return result;

  // Korean is SOV: preserve the trailing core action word (and object before it when it fits).
  const words = result.split(/\s+/);
  const last = words[words.length - 1]!;
  if (words.length >= 3 && last.length <= 6 && KOREAN_ACTION_NOUN_TAIL.test(last)) {
    const prev = words[words.length - 2]!;
    const tailPair = `${prev} ${last}`;
    const leadWords: string[] = [];
    const budgetWithPair = MAX_KOREAN_TITLE_CHARS - tailPair.length - 1;
    if (budgetWithPair >= words[0]!.length) {
      let used = 0;
      for (let i = 0; i < words.length - 2; i += 1) {
        const w = words[i]!;
        const needed = used === 0 ? w.length : w.length + 1;
        if (used + needed > budgetWithPair) break;
        leadWords.push(w);
        used += needed;
      }
      if (leadWords.length > 0) {
        return `${leadWords.join(" ")} ${tailPair}`;
      }
    }
    const budgetWithLast = MAX_KOREAN_TITLE_CHARS - last.length - 1;
    if (budgetWithLast >= words[0]!.length) {
      let used = 0;
      for (let i = 0; i < words.length - 1; i += 1) {
        const w = words[i]!;
        const needed = used === 0 ? w.length : w.length + 1;
        if (used + needed > budgetWithLast) break;
        leadWords.push(w);
        used += needed;
      }
      if (leadWords.length > 0) {
        return `${leadWords.join(" ")} ${last}`;
      }
    }
  }

  // Word-boundary cut without mid-word ellipsis whenever >= 2 words fit.
  const kept: string[] = [];
  let len = 0;
  for (const word of words) {
    const needed = len === 0 ? word.length : word.length + 1;
    if (len + needed > MAX_KOREAN_TITLE_CHARS) break;
    kept.push(word);
    len += needed;
  }
  if (kept.length > 0) return kept.join(" ");
  return truncate(result, MAX_KOREAN_TITLE_CHARS);
}

function compactEnglishTitle(text: string): string {
  let result = text.trim();
  if (!result) return "";

  let words = result.split(/\s+/);
  // Drop trailing destination clause ("to the department office") when title is wordy.
  if (words.length > MAX_ENGLISH_TITLE_WORDS || result.length > MAX_ENGLISH_TITLE_CHARS) {
    const trimmedDest = result
      .replace(/\s+(?:to|for|with|from|in|at|into|about)\s+(?:the|your|our|my|a|an)\s+.+$/i, "")
      .trim();
    if (trimmedDest.split(/\s+/).length >= 3) {
      result = trimmedDest;
      words = result.split(/\s+/);
    }
  }

  // Drop redundant articles after the lead word for punchy to-do phrasing.
  if (words.length >= 4 || result.length > 34) {
    const reduced = words.filter(
      (word, index) => index === 0 || !ENGLISH_REDUNDANT_ARTICLE.test(word),
    );
    if (reduced.length >= 2) {
      words = reduced;
      result = words.join(" ");
    }
  }

  if (words.length > MAX_ENGLISH_TITLE_WORDS || result.length > MAX_ENGLISH_TITLE_CHARS) {
    const kept: string[] = [];
    let len = 0;
    for (const word of words) {
      if (kept.length >= MAX_ENGLISH_TITLE_WORDS) break;
      const needed = len === 0 ? word.length : word.length + 1;
      if (kept.length >= 2 && len + needed > MAX_ENGLISH_TITLE_CHARS) break;
      kept.push(word);
      len += needed;
    }
    result = kept.join(" ");
    words = kept;
  }

  while (words.length > 2 && ENGLISH_DANGLING_TAIL.test(words[words.length - 1]!)) {
    words = words.slice(0, -1);
  }
  result = words.join(" ");

  if (/^[a-z]/.test(result)) {
    result = `${result[0]!.toUpperCase()}${result.slice(1)}`;
  }

  return truncate(result, MAX_ENGLISH_TITLE_CHARS);
}

/**
 * Deterministic fallback that turns a wordy sentence or list lead into a short core-action
 * to-do title (roughly 2-6 English words or <= 20 Korean characters) with dates, deadlines,
 * filler, and politeness removed.
 */
export function shortenAssistantTaskTitle(raw: string): string {
  const cleaned = cleanInlineMarkdown(raw);
  if (!cleaned) return "";

  const base = stripLeadingTags(pickCoreSentence(cleaned));
  if (!base) return truncate(cleaned, MAX_ENGLISH_TITLE_CHARS);

  const withoutParens = stripParentheticalNotes(base);
  const withoutDates = stripDatesAndDeadlines(withoutParens);
  const withoutFiller = stripConversationalFiller(withoutDates || withoutParens || base);
  const candidate = withoutFiller || stripConversationalFiller(base) || base;

  if (HANGUL_CHAR.test(candidate)) {
    return compactKoreanTitle(candidate);
  }
  return compactEnglishTitle(candidate);
}

/**
 * True when a draft title was long, dated, or sentence-like enough to benefit from lightweight
 * model shortening instead of keeping the user's already-short input verbatim.
 */
export function shouldRefineAssistantTaskTitle(
  rawTitle: string,
  shortTitle: string,
  description?: string,
): boolean {
  const cleanRaw = cleanInlineMarkdown(rawTitle);
  const cleanShort = cleanInlineMarkdown(shortTitle);
  if (!cleanRaw && !description?.trim()) return false;
  if (cleanRaw !== cleanShort) return true;
  if (HAS_DATE_OR_DEADLINE_CUE.test(cleanRaw)) return true;
  if (/[.!?。！？]/.test(cleanRaw)) return true;
  if (HANGUL_CHAR.test(cleanRaw)) {
    return cleanRaw.length > 14;
  }
  return cleanRaw.split(/\s+/).length > 4 || cleanRaw.length > 28;
}

/**
 * Cleans a model-generated task title so quotes, trailing punctuation, leaked dates, or
 * placeholder strings fall back safely to the deterministic heuristic.
 */
export function sanitizeGeneratedAssistantTaskTitle(
  generated: string | null | undefined,
  fallback: string,
): string {
  const cleanFallback = fallback.trim();
  const raw = cleanInlineMarkdown(generated ?? "")
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "")
    .replace(/[.!?。！？:;,]+$/g, "")
    .trim();
  if (!raw) return cleanFallback;
  const lower = raw.toLowerCase();
  if (lower === "new thread" || lower === "title" || lower === "task" || lower === "untitled") {
    return cleanFallback;
  }
  const maxChars = HANGUL_CHAR.test(raw) ? MAX_GENERATED_KOREAN_CHARS : MAX_GENERATED_LATIN_CHARS;
  if (raw.length <= maxChars && !HAS_DATE_OR_DEADLINE_CUE.test(raw)) {
    return raw;
  }
  const shortened = shortenAssistantTaskTitle(raw);
  return shortened || cleanFallback;
}

/** Stable key for caching refined titles across chips and the Add task dialog/sheet. */
export function assistantTaskTitleCacheKey(item: {
  readonly title: string;
  readonly rawTitle?: string | undefined;
  readonly description?: string | undefined;
}): string {
  const sourceTitle = cleanInlineMarkdown(item.rawTitle ?? item.title);
  const sourceDesc = cleanInlineMarkdown(item.description ?? "").slice(0, 240);
  return `${sourceTitle}\u0000${sourceDesc}`;
}

interface RawCandidate {
  readonly title: string;
  readonly leadDetail: string;
  readonly subLines: ReadonlyArray<string>;
}

function finalizeCandidates(
  found: ReadonlyArray<RawCandidate>,
  referenceDate?: Date,
): ReadonlyArray<AssistantTaskDraftCandidate> {
  const deduped: AssistantTaskDraftCandidate[] = [];
  const seenTitles = new Set<string>();
  for (const item of found) {
    const rawTitle = truncate(cleanInlineMarkdown(item.title), MAX_RAW_TITLE_CHARS);
    if (!rawTitle) continue;
    const title = shortenAssistantTaskTitle(rawTitle) || rawTitle;
    const key = normalizeAssistantTaskTitle(title);
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    const leadDetail = cleanInlineMarkdown(item.leadDetail);
    const cleanedSubs = item.subLines.map(cleanInlineMarkdown).filter(Boolean);
    const dueAt =
      extractAssistantTaskDueDate(rawTitle, referenceDate) ??
      extractAssistantTaskDueDate(leadDetail, referenceDate);
    const preservedLead =
      title !== rawTitle && !leadDetail.toLowerCase().includes(rawTitle.toLowerCase())
        ? rawTitle
        : "";
    const descriptionParts = [preservedLead, leadDetail, ...cleanedSubs].filter(Boolean);
    const description = truncate(descriptionParts.join("\n"), MAX_DESCRIPTION_CHARS);
    const summary = truncate(
      firstSentence(leadDetail || cleanedSubs[0] || preservedLead || "", MAX_SUMMARY_CHARS),
      MAX_SUMMARY_CHARS,
    );
    const steps = normalizeSteps(cleanedSubs);
    deduped.push({
      title,
      ...(rawTitle !== title ? { rawTitle } : {}),
      summary,
      description,
      ...(dueAt ? { dueAt } : {}),
      steps,
    });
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
  referenceDate?: Date,
): ReadonlyArray<AssistantTaskDraftCandidate> {
  const stripped = markdown.replace(FENCED_CODE_BLOCK, "\n").trim();
  if (!stripped) return [];
  const lines = stripped.split(/\r?\n/);

  const boldCandidates = finalizeCandidates(extractBoldLeadCandidates(lines), referenceDate);
  if (boldCandidates.length > 0) return boldCandidates;

  const listCandidates = finalizeCandidates(extractStructuredListCandidates(lines), referenceDate);
  if (listCandidates.length >= 2) return listCandidates;

  const headingCandidates = finalizeCandidates(extractHeadingCandidates(lines), referenceDate);
  if (headingCandidates.length >= 2) return headingCandidates;

  return [];
}

/**
 * Turns an Assistant conversation message into a single-task draft, plus distinct per-job
 * candidates when the message lists multiple actionable items.
 */
export function buildAssistantTaskDraftFromMessage(
  markdown: string,
  referenceDate?: Date,
): AssistantTaskDraftFromMessage {
  const candidates = extractAssistantTaskCandidates(markdown, referenceDate);
  const stripped = markdown.replace(FENCED_CODE_BLOCK, "\n").trim();
  const lines = stripped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !isMarkdownTableLine(line));

  const rawSteps: string[] = [];
  let rawLeadLine = "";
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
    if (!rawLeadLine) {
      rawLeadLine = clean;
    }
    descriptionLines.push(clean);
  }

  const rawTitle = truncate(
    rawLeadLine || candidates[0]?.rawTitle || candidates[0]?.title || cleanInlineMarkdown(stripped),
    MAX_RAW_TITLE_CHARS,
  );
  const title = shortenAssistantTaskTitle(rawTitle) || truncate(rawTitle, MAX_ENGLISH_TITLE_CHARS);
  const dueAt = extractAssistantTaskDueDate(rawLeadLine || stripped, referenceDate);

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
          ...(rawTitle && rawTitle !== title ? { rawTitle } : {}),
          summary,
          description,
          ...(dueAt ? { dueAt } : {}),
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
  /** Optional refined titles keyed by `assistantTaskTitleCacheKey(candidate)`. */
  readonly suggestedTitles?: Readonly<Record<string, string>> | undefined;
  readonly referenceDate?: Date | undefined;
}): AssistantMessageTaskPlan<T> {
  const linkedTasks = input.savedTasks.filter(
    (task) => task.sourceMessageId === input.messageId && task.status !== "dismissed",
  );
  const applySuggested = (candidate: AssistantTaskDraftCandidate): AssistantTaskDraftCandidate => {
    const suggested = input.suggestedTitles?.[assistantTaskTitleCacheKey(candidate)];
    if (!suggested) return candidate;
    const clean = sanitizeGeneratedAssistantTaskTitle(suggested, candidate.title);
    if (!clean || clean === candidate.title) return candidate;
    return {
      ...candidate,
      rawTitle: candidate.rawTitle ?? candidate.title,
      title: clean,
    };
  };

  const candidates = extractAssistantTaskCandidates(input.text, input.referenceDate).map(
    applySuggested,
  );
  if (candidates.length < 2) {
    return {
      mode: "single",
      linkedTasks,
      defaultDraft: applySuggested(
        buildAssistantTaskDraftFromMessage(input.text, input.referenceDate).defaultDraft,
      ),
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
    const candidateKeys = new Set<string>([normalizeAssistantTaskTitle(candidate.title)]);
    if (candidate.rawTitle) {
      candidateKeys.add(normalizeAssistantTaskTitle(candidate.rawTitle));
      candidateKeys.add(normalizeAssistantTaskTitle(shortenAssistantTaskTitle(candidate.rawTitle)));
    }
    const matchedLinked = linkedTasks.find(
      (task) =>
        !usedTaskIds.has(task.id) && candidateKeys.has(normalizeAssistantTaskTitle(task.title)),
    );
    let matchedOpen = matchedLinked;
    if (!matchedOpen) {
      for (const key of candidateKeys) {
        const hit = openTasksByTitle.get(key)?.find((task) => !usedTaskIds.has(task.id));
        if (hit) {
          matchedOpen = hit;
          break;
        }
      }
    }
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
  referenceDate?: Date,
): ReadonlyArray<AssistantTaskDraftCandidate> {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const extracted = extractAssistantTaskCandidates(trimmed, referenceDate);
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
        referenceDate,
      );
      if (splitItems.length >= 2) return splitItems;
    }
  }

  const firstRaw = nonEmptyLines[0]!.trim();
  const firstList = LIST_ITEM.exec(firstRaw);
  const firstBody = firstList ? firstList[3]!.replace(CHECKBOX_PREFIX, "").trim() : firstRaw;
  const cleanedFirst = cleanInlineMarkdown(firstBody);
  if (!cleanedFirst) return [];

  const shortTitle =
    shortenAssistantTaskTitle(cleanedFirst) || truncate(cleanedFirst, MAX_ENGLISH_TITLE_CHARS);
  const dueAt = extractAssistantTaskDueDate(cleanedFirst, referenceDate);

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

  const preservedFirst = cleanedFirst !== shortTitle ? cleanedFirst : "";
  const description = truncate(
    [preservedFirst, ...descriptionLines].filter(Boolean).join("\n"),
    MAX_DESCRIPTION_CHARS,
  );
  const summarySource = proseLines[0] || preservedFirst;
  const summary = summarySource ? summarizeAssistantTaskText(summarySource) : "";

  return [
    {
      title: shortTitle,
      ...(cleanedFirst !== shortTitle ? { rawTitle: cleanedFirst } : {}),
      summary,
      description,
      ...(dueAt ? { dueAt } : {}),
      steps: normalizeSteps(rawSteps),
    },
  ];
}
