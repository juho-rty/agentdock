import type {
  ModelSelection,
  ProjectId,
  ScheduledTask,
  ScheduledTaskSchedule,
  ScheduledTaskUpsertInput,
  ThreadId,
} from "@t3tools/contracts";

export type AssistantRoutinePresetId = "morning_brief" | "periodic_checkin";

export interface AssistantRoutinePreset {
  readonly id: AssistantRoutinePresetId;
  readonly marker: string;
  readonly defaultTitle: string;
  readonly defaultSchedule: ScheduledTaskSchedule;
  readonly prompt: string;
}

const MORNING_BRIEF_TASK_AND_CARD_INSTRUCTIONS = [
  "4. Check saved tasks (`assistant_task_list` with `includeDone: true`) and due Apple Reminders (`assistant_reminders_due`).",
  "5. Save up to 3 top actionable items with `assistant_task_save` (short core-action title of 2–6 words / <=20 Korean chars with no dates or filler, dueAt for deadlines, summary, description, noticedAt, concrete steps with dates, updates, resources, and start prompt).",
  "6. End your reply with one ```agentdock-briefing``` JSON block referencing each saved task's `taskId` so the app renders the briefing card.",
].join("\n");

export const ASSISTANT_ROUTINE_PRESETS: ReadonlyArray<AssistantRoutinePreset> = [
  {
    id: "morning_brief",
    marker: "[agentdock:assistant-routine:morning_brief]",
    defaultTitle: "Morning briefing",
    defaultSchedule: { type: "fixed_time", timeOfDay: "08:00" },
    prompt: [
      "[agentdock:assistant-routine:morning_brief]",
      "Prepare a concise morning briefing for the user.",
      "1. Check active and recently updated AgentDock threads across all linked computers (especially any waiting for approval or user input).",
      "2. If Gmail or Calendar connectors are available, check unread/urgent emails from the last 24 hours and today's schedule.",
      "3. Lead with what needs the user's decision today, then active or completed background tasks, then what can wait.",
      MORNING_BRIEF_TASK_AND_CARD_INSTRUCTIONS,
      "Keep it concise and actionable in the user's preferred language.",
    ].join("\n"),
  },
  {
    id: "periodic_checkin",
    marker: "[agentdock:assistant-routine:periodic_checkin]",
    defaultTitle: "Periodic check-in",
    defaultSchedule: { type: "interval", everyMs: 4 * 60 * 60 * 1000 },
    prompt: [
      "[agentdock:assistant-routine:periodic_checkin]",
      "Run a quiet check-in across the user's AgentDock threads and connected inbox.",
      "Highlight only items that genuinely need attention right now (pending approvals, stuck/failed tasks, or urgent unread messages).",
      "If nothing urgent needs action, reply in one brief sentence.",
    ].join("\n"),
  },
];

export function matchAssistantRoutinePreset(
  task: Pick<ScheduledTask, "prompt" | "title">,
): AssistantRoutinePreset | null {
  for (const preset of ASSISTANT_ROUTINE_PRESETS) {
    if (task.prompt.includes(preset.marker)) return preset;
  }
  return null;
}

export function buildAssistantRoutineUpsertInput(input: {
  readonly preset: AssistantRoutinePreset;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | null;
  readonly modelSelection: ModelSelection;
  readonly enabled: boolean;
  readonly creationSource: "mobile" | "web";
  readonly existing?: ScheduledTask | null;
}): ScheduledTaskUpsertInput {
  return {
    ...(input.existing ? { scheduledTaskId: input.existing.id } : {}),
    title: input.existing?.title ?? input.preset.defaultTitle,
    prompt: input.existing?.prompt ?? input.preset.prompt,
    enabled: input.enabled,
    schedule: input.existing?.schedule ?? input.preset.defaultSchedule,
    projectId: input.projectId,
    threadId: input.threadId ?? input.existing?.threadId ?? null,
    threadMode: "continue",
    workspaceStrategy: { type: "root" },
    modelSelection: input.existing?.modelSelection ?? input.modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: input.creationSource,
  };
}

export function formatRoutineScheduleSummary(schedule: ScheduledTaskSchedule): string {
  switch (schedule.type) {
    case "fixed_time": {
      const days =
        schedule.weekdays && schedule.weekdays.length > 0 && schedule.weekdays.length < 7
          ? ` (${schedule.weekdays.length}d/wk)`
          : " daily";
      return `${schedule.timeOfDay}${days}`;
    }
    case "interval": {
      const minutes = Math.round(schedule.everyMs / 60_000);
      if (minutes >= 60 && minutes % 60 === 0) return `Every ${minutes / 60}h`;
      return `Every ${minutes}m`;
    }
    case "once":
      return `Once · ${schedule.runAt.slice(0, 16).replace("T", " ")}`;
    case "webhook":
      return "Webhook";
  }
}

export interface AssistantEmailApprovalFields {
  readonly to: string;
  readonly cc: string;
  readonly subject: string;
  readonly body: string;
}

export interface ParsedAssistantEmailApproval extends AssistantEmailApprovalFields {
  readonly kind: "send" | "reply" | "forward";
}

/**
 * Formats outgoing email fields into the structured approval prompt used by
 * `formatAssistantApprovalDetail` and persisted approval history.
 */
export function formatAssistantEmailApprovalPrompt(fields: AssistantEmailApprovalFields): string {
  const to = fields.to.trim();
  const cc = fields.cc.trim();
  const subject = fields.subject.trim();
  const body = fields.body.trim();
  const lines = [
    to ? `To: ${to}` : null,
    cc ? `Cc: ${cc}` : null,
    subject ? `Subject: ${subject}` : null,
    body ? (to || cc || subject ? `\n${body}` : body) : null,
  ].filter((line): line is string => line !== null);
  return lines.join("\n");
}

/** Returns true when the user modified any field of an email approval draft. */
export function hasAssistantEmailApprovalEdits(
  original: ParsedAssistantEmailApproval,
  draft: AssistantEmailApprovalFields,
): boolean {
  return (
    draft.to.trim() !== original.to.trim() ||
    draft.cc.trim() !== original.cc.trim() ||
    draft.subject.trim() !== original.subject.trim() ||
    draft.body.trim() !== original.body.trim()
  );
}

/** Validates whether an email approval draft has enough fields to send. */
export function canSendAssistantEmailApproval(
  original: ParsedAssistantEmailApproval,
  draft: AssistantEmailApprovalFields,
): boolean {
  const requiresRecipient =
    original.to.trim().length > 0 ||
    original.cc.trim().length > 0 ||
    original.kind === "send" ||
    original.kind === "forward";
  if (requiresRecipient && draft.to.trim().length === 0 && draft.cc.trim().length === 0) {
    return false;
  }
  const requiresBody = original.body.trim().length > 0 || original.kind !== "forward";
  if (requiresBody && draft.body.trim().length === 0) {
    return false;
  }
  return true;
}

/**
 * Recognizes the structured email approval prompt produced by `formatAssistantApprovalDetail`
 * so Mobile and Web can render a dedicated Duet-style email review card instead of raw text.
 */
export function parseAssistantEmailApproval(input: {
  readonly appName?: string | null | undefined;
  readonly detail?: string | null | undefined;
}): ParsedAssistantEmailApproval | null {
  const app = input.appName?.trim().toLowerCase() ?? "";
  const kind: ParsedAssistantEmailApproval["kind"] | null =
    app === "send email"
      ? "send"
      : app === "reply to email"
        ? "reply"
        : app === "forward email"
          ? "forward"
          : null;
  const raw = input.detail?.trim() ?? "";
  if (kind === null || raw.length === 0) return null;
  const lines = raw.split("\n");
  let to = "";
  let cc = "";
  let subject = "";
  let bodyStart = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === "") {
      bodyStart = i + 1;
      break;
    }
    if (line.startsWith("To:")) {
      to = line.slice(3).trim();
      bodyStart = i + 1;
    } else if (line.startsWith("Cc:")) {
      cc = line.slice(3).trim();
      bodyStart = i + 1;
    } else if (line.startsWith("Subject:")) {
      subject = line.slice(8).trim();
      bodyStart = i + 1;
    } else {
      bodyStart = i;
      break;
    }
  }
  const body = lines.slice(bodyStart).join("\n").trim();
  if (!to && !cc && !subject && !body) return null;
  return { kind, to, cc, subject, body };
}

/** Extracts a preset label when a user turn came from a built-in Assistant routine marker. */
export function routinePresetFromPrompt(text: string): AssistantRoutinePreset | null {
  for (const preset of ASSISTANT_ROUTINE_PRESETS) {
    if (text.includes(preset.marker)) return preset;
  }
  return null;
}

/**
 * Ensures previously scheduled built-in morning briefings still ask the Assistant to save
 * structured tasks and end with the `agentdock-briefing` card block.
 */
export function resolveAssistantRoutinePrompt(prompt: string): string {
  const preset = routinePresetFromPrompt(prompt);
  if (
    preset?.id === "morning_brief" &&
    (!prompt.includes("assistant_task_save") || !prompt.includes("agentdock-briefing"))
  ) {
    return `${prompt.trimEnd()}\n${MORNING_BRIEF_TASK_AND_CARD_INSTRUCTIONS}`;
  }
  return prompt;
}
