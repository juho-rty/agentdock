import { describe, expect, it } from "vite-plus/test";

import {
  extractThreadNotificationDetail,
  formatThreadNotificationBody,
  notificationPlainExcerpt,
} from "./threadNotificationText.ts";

describe("notificationPlainExcerpt", () => {
  it("extracts briefing summaries and strips markdown formatting", () => {
    const text = [
      "Morning checks finished.",
      "```agentdock-briefing",
      JSON.stringify({
        summary: "Three emails need replies today before 5 PM.",
        suggestions: [{ kind: "mail", title: "Reply to office", detail: "Send six names." }],
      }),
      "```",
    ].join("\n");

    expect(notificationPlainExcerpt(text)).toBe(
      "Three emails need replies today before 5 PM. Morning checks finished.",
    );
  });

  it("redacts credential assignments while leaving normal prose untouched", () => {
    expect(
      notificationPlainExcerpt(
        "Check password reset flow with token=supersecret123 and Bearer abcdefghij12345",
      ),
    ).toBe("Check password reset flow with token [redacted] and Bearer [redacted]");
  });
});

describe("extractThreadNotificationDetail", () => {
  it("prefers pending approval prompts, plans, and secret reasons without values", () => {
    expect(
      extractThreadNotificationDetail({
        kind: "approval",
        items: [
          {
            item: {
              type: "proposed_plan",
              markdown: "# Keep mobile bottom bar stationary\n\nDetailed steps...",
            },
          },
          {
            item: {
              type: "approval_request",
              prompt: "Run `vp run i18n:check` in workspace",
            },
          },
        ],
      }),
    ).toBe("Run vp run i18n:check in workspace");

    expect(
      extractThreadNotificationDetail({
        kind: "input",
        items: [
          {
            type: "secret_request",
            label: "GitHub token",
            reason: "Push tags to origin",
            secretStatus: "pending",
          },
        ],
      }),
    ).toBe("Push tags to origin");
  });

  it("extracts user input questions, assistant pick summaries, and errors", () => {
    expect(
      extractThreadNotificationDetail({
        kind: "input",
        items: [
          {
            type: "user_input_request",
            questions: [{ header: "Target", question: "Should we deploy Mac mini last?" }],
          },
        ],
      }),
    ).toBe("Should we deploy Mac mini last?");

    expect(
      extractThreadNotificationDetail({
        kind: "failed",
        lastError: "Build failed with exit code 1",
      }),
    ).toBe("Build failed with exit code 1");
  });

  it("prefers final assistant messages over commentary for completed turns", () => {
    expect(
      extractThreadNotificationDetail({
        kind: "completed",
        items: [
          {
            type: "assistant_message",
            phase: "final_answer",
            text: "All 14 checks passed and artifacts were uploaded.",
          },
          {
            type: "assistant_message",
            phase: "commentary",
            text: "Running final typecheck now.",
          },
        ],
      }),
    ).toBe("All 14 checks passed and artifacts were uploaded.");
  });
});

describe("formatThreadNotificationBody", () => {
  it("combines thread title with work summary and avoids duplicating identical titles", () => {
    expect(
      formatThreadNotificationBody({
        threadTitle: "Refactor notification alerts",
        detail: "Added push body excerpts and APNs subtitles.",
      }),
    ).toBe("Refactor notification alerts: Added push body excerpts and APNs subtitles.");

    expect(
      formatThreadNotificationBody({
        threadTitle: "Same title",
        detail: "same title",
      }),
    ).toBe("Same title");
  });
});
