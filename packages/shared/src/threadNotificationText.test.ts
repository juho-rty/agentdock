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

  it("extracts details from t3_thread_read timeline items", () => {
    expect(
      extractThreadNotificationDetail({
        kind: "approval",
        items: [
          {
            type: "approval_request",
            status: "running",
            text: "command\nApprove running deploy script?",
          },
        ],
      }),
    ).toBe("command");

    expect(
      extractThreadNotificationDetail({
        kind: "input",
        items: [
          {
            type: "user_input_request",
            status: "running",
            text: JSON.stringify([{ header: "Environment", question: "Pick target host?" }]),
          },
        ],
      }),
    ).toBe("Pick target host?");

    expect(
      extractThreadNotificationDetail({
        kind: "failed",
        items: [
          {
            type: "error",
            status: "failed",
            text: "Provider exited with code 1",
          },
        ],
      }),
    ).toBe("Provider exited with code 1");

    expect(
      extractThreadNotificationDetail({
        kind: "completed",
        items: [
          {
            type: "dynamic_tool",
            status: "completed",
            text: JSON.stringify({
              toolName: "send_to_user",
              output: { sentMessage: "Sent morning summary." },
            }),
          },
        ],
      }),
    ).toBe("Sent morning summary.");

    expect(
      extractThreadNotificationDetail({
        kind: "approval",
        items: [
          {
            type: "proposed_plan",
            status: "running",
            text: "# Deploy rollout order\n\nUpdate remote hosts first.",
          },
        ],
      }),
    ).toBe("Deploy rollout order");
  });

  it("prefers active requests over resolved earlier-run requests and scopes completed turns to runId", () => {
    expect(
      extractThreadNotificationDetail({
        kind: "approval",
        runId: "run-2",
        items: [
          {
            runId: "run-1",
            type: "approval_request",
            status: "completed",
            prompt: "Old resolved approval from run 1",
          },
          {
            runId: "run-2",
            type: "command_execution",
            status: "running",
            input: "git push origin main",
          },
        ],
      }),
    ).toBe("git push origin main");

    expect(
      extractThreadNotificationDetail({
        kind: "completed",
        runId: "run-2",
        items: [
          {
            runId: "run-1",
            type: "assistant_message",
            status: "completed",
            text: "Old answer from run 1",
          },
          {
            runId: "run-2",
            type: "assistant_message",
            messageId: "msg:thinking:1",
            status: "completed",
            text: "Internal thinking fragment",
          },
          {
            runId: "run-2",
            type: "dynamic_tool",
            status: "completed",
            toolName: "send_to_user",
            output: { sentMessage: "Completed run 2 delivery." },
          },
        ],
      }),
    ).toBe("Completed run 2 delivery.");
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
