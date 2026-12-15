import { ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ASSISTANT_ROUTINE_PRESETS,
  buildAssistantRoutineUpsertInput,
  canSendAssistantEmailApproval,
  formatAssistantEmailApprovalPrompt,
  formatRoutineScheduleSummary,
  hasAssistantEmailApprovalEdits,
  matchAssistantRoutinePreset,
  parseAssistantEmailApproval,
  resolveAssistantRoutinePrompt,
  routinePresetFromPrompt,
} from "./assistantRoutines.ts";

describe("assistantRoutines", () => {
  it("builds a Morning Briefing preset scheduled task bound to the ongoing Assistant thread", () => {
    const preset = ASSISTANT_ROUTINE_PRESETS.find((item) => item.id === "morning_brief")!;
    const payload = buildAssistantRoutineUpsertInput({
      preset,
      projectId: ProjectId.make("project:assistant"),
      modelSelection: { instanceId: "claudeAgent" as never, model: "claude-opus-4-6" },
      threadId: ThreadId.make("thread:main-assistant"),
      creationSource: "mobile",
      enabled: true,
    });

    expect(payload.title).toBe(preset.defaultTitle);
    expect(payload.enabled).toBe(true);
    expect(payload.projectId).toBe("project:assistant");
    expect(payload.threadId).toBe("thread:main-assistant");
    expect(payload.threadMode).toBe("continue");
    expect(payload.runtimeMode).toBe("full-access");
    expect(payload.creationSource).toBe("mobile");
    expect(payload.schedule).toEqual({ type: "fixed_time", timeOfDay: "08:00" });
    expect(payload.prompt).toContain(preset.marker);
  });

  it("matches presets by prompt marker and detects routine prompts", () => {
    const morning = ASSISTANT_ROUTINE_PRESETS.find((item) => item.id === "morning_brief")!;
    const checkin = ASSISTANT_ROUTINE_PRESETS.find((item) => item.id === "periodic_checkin")!;

    expect(
      matchAssistantRoutinePreset({ title: morning.defaultTitle, prompt: morning.prompt })?.id,
    ).toBe("morning_brief");
    expect(
      matchAssistantRoutinePreset({ title: checkin.defaultTitle, prompt: checkin.prompt })?.id,
    ).toBe("periodic_checkin");
    expect(matchAssistantRoutinePreset({ title: "PR check", prompt: "Check PR #42" })).toBeNull();

    expect(routinePresetFromPrompt(morning.prompt)?.id).toBe("morning_brief");
    expect(routinePresetFromPrompt(checkin.prompt)?.id).toBe("periodic_checkin");
    expect(routinePresetFromPrompt("Summarize my recent emails")).toBeNull();

    const legacyMorning =
      "[agentdock:assistant-routine:morning_brief]\nPrepare a concise morning briefing.";
    expect(resolveAssistantRoutinePrompt(legacyMorning)).toContain("assistant_task_save");
    expect(resolveAssistantRoutinePrompt(legacyMorning)).toContain("agentdock-briefing");
    expect(resolveAssistantRoutinePrompt(morning.prompt)).toBe(morning.prompt);
    expect(resolveAssistantRoutinePrompt(checkin.prompt)).toBe(checkin.prompt);
  });

  it("formats schedule summaries for fixed_time, interval, once, and webhook", () => {
    expect(formatRoutineScheduleSummary({ type: "fixed_time", timeOfDay: "08:00" })).toBe(
      "08:00 daily",
    );
    expect(
      formatRoutineScheduleSummary({
        type: "fixed_time",
        timeOfDay: "09:30",
        weekdays: [1, 3, 5],
      }),
    ).toBe("09:30 (3d/wk)");
    expect(formatRoutineScheduleSummary({ type: "interval", everyMs: 4 * 60 * 60 * 1000 })).toBe(
      "Every 4h",
    );
    expect(formatRoutineScheduleSummary({ type: "interval", everyMs: 30 * 60 * 1000 })).toBe(
      "Every 30m",
    );
    expect(formatRoutineScheduleSummary({ type: "once", runAt: "2026-12-14T08:00:00.000Z" })).toBe(
      "Once · 2026-12-14 08:00",
    );
  });

  it("parses structured email approval prompts for send, reply, and forward", () => {
    const send = parseAssistantEmailApproval({
      appName: "Send email",
      detail: [
        "To: alice@example.com, bob@example.com",
        "Cc: cto@example.com",
        "Subject: Q4 status update",
        "",
        "Hi team,",
        "Everything shipped on schedule.",
      ].join("\n"),
    });
    expect(send).toEqual({
      kind: "send",
      to: "alice@example.com, bob@example.com",
      cc: "cto@example.com",
      subject: "Q4 status update",
      body: "Hi team,\nEverything shipped on schedule.",
    });

    const reply = parseAssistantEmailApproval({
      appName: "Reply to email",
      detail: "To: alice@example.com\nSubject: Re: Q4 status update\n\nSounds good!",
    });
    expect(reply?.kind).toBe("reply");
    expect(reply?.body).toBe("Sounds good!");

    const forward = parseAssistantEmailApproval({
      appName: "Forward email",
      detail: "To: ops@example.com\n\nFYI",
    });
    expect(forward?.kind).toBe("forward");

    expect(parseAssistantEmailApproval({ appName: "Bash", detail: "rm -rf /tmp/foo" })).toBeNull();
    expect(parseAssistantEmailApproval({ appName: undefined, detail: undefined })).toBeNull();
  });

  it("formats email approval prompts, detects edits, and validates sendability", () => {
    const original = parseAssistantEmailApproval({
      appName: "Send email",
      detail: [
        "To: alice@example.com",
        "Cc: bob@example.com",
        "Subject: Q4 status update",
        "",
        "Hi Alice,",
        "All checks are green.",
      ].join("\n"),
    })!;

    const formatted = formatAssistantEmailApprovalPrompt({
      to: ` ${original.to} `,
      cc: original.cc,
      subject: original.subject,
      body: ` ${original.body}\n`,
    });
    expect(parseAssistantEmailApproval({ appName: "Send email", detail: formatted })).toEqual(
      original,
    );
    expect(
      hasAssistantEmailApprovalEdits(original, {
        to: original.to,
        cc: original.cc,
        subject: original.subject,
        body: `  ${original.body}  `,
      }),
    ).toBe(false);
    expect(
      hasAssistantEmailApprovalEdits(original, {
        to: original.to,
        cc: original.cc,
        subject: "Revised Q4 update",
        body: original.body,
      }),
    ).toBe(true);

    expect(canSendAssistantEmailApproval(original, original)).toBe(true);
    expect(
      canSendAssistantEmailApproval(original, {
        to: "",
        cc: "",
        subject: original.subject,
        body: original.body,
      }),
    ).toBe(false);
    expect(
      canSendAssistantEmailApproval(original, {
        to: original.to,
        cc: "",
        subject: original.subject,
        body: "   ",
      }),
    ).toBe(false);

    // Reply approvals may omit recipients in detail when Gmail replies use thread_id.
    const threadReply = parseAssistantEmailApproval({
      appName: "Reply to email",
      detail: "Subject: Re: Friday\n\nSounds good!",
    })!;
    expect(
      canSendAssistantEmailApproval(threadReply, {
        to: "",
        cc: "",
        subject: "Re: Friday",
        body: "Works for me!",
      }),
    ).toBe(true);
  });
});
