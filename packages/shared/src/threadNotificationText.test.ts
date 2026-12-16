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
    expect(notificationPlainExcerpt("**token**=abc12345 and ghp_abcdefghij")).toBe(
      "token [redacted] and [redacted]",
    );
  });
});

describe("extractThreadNotificationDetail", () => {
  it("summarizes the current Assistant reply without progress, raw prompts or briefing markup", () => {
    const completed = { kind: "completed", isAssistant: true, runId: "now" } as const;
    for (const greeting of [
      "안녕하세요, 민수님. 무엇을 도와드릴까요?",
      "안녕하세요!",
      "Hello, Sam! How can I help you today?",
    ]) {
      expect(extractThreadNotificationDetail({ ...completed, lastMessage: greeting })).toBeNull();
    }
    expect(
      extractThreadNotificationDetail({
        ...completed,
        lastMessage: "안녕하세요, 민수님. 오늘 **오후 4시**까지 견적서 회신이 필요합니다.",
      }),
    ).toBe("오늘 오후 4시까지 견적서 회신이 필요합니다.");
    expect(
      extractThreadNotificationDetail({
        ...completed,
        lastMessage: "안녕하세요! 무엇을 준비할까요?",
      }),
    ).toBe("무엇을 준비할까요?");
    expect(
      extractThreadNotificationDetail({
        ...completed,
        lastMessage: "승인이 필요합니다.\n\n<oai-mem-citation>internal</oai-mem-citation>",
      }),
    ).toBe("승인이 필요합니다.");
    const summary = "오후 3시까지 회의 장소를 확정해 주세요.";
    const text = [
      "오늘 일정을 확인했습니다.",
      "```agentdock-briefing",
      JSON.stringify({ summary, suggestions: [{ title: "회의", prompt: "private prompt" }] }),
      "```",
    ].join("\n");
    expect(
      extractThreadNotificationDetail({
        ...completed,
        lastMessage: "Checking your calendar…",
        items: [
          { type: "assistant_message", runId: "now", phase: "final_answer", text },
          {
            type: "assistant_message",
            runId: "now",
            phase: "commentary",
            text: "Checking your calendar…",
          },
        ],
      }),
    ).toBe(summary);
    expect(
      extractThreadNotificationDetail({
        ...completed,
        lastMessage:
          "## 오늘 일정\n\n- **오후 2시** 회의가 취소됐습니다.\n- [출장 신청서](https://example.org) 제출은 내일까지입니다.\n- 이후 일정은 변동 없습니다.",
      }),
    ).toBe("오후 2시 회의가 취소됐습니다. 출장 신청서 제출은 내일까지입니다.");
    expect(
      extractThreadNotificationDetail({
        ...completed,
        items: [
          { type: "assistant_message", runId: "old", text: "Yesterday's news" },
          { type: "dynamic_tool", runId: "now", input: { prompt: "private instructions" } },
        ],
      }),
    ).toBeNull();
    expect(
      extractThreadNotificationDetail({
        ...completed,
        lastMessage: '정리 완료.\n```agentdock-briefing\n{"prompt":"private',
      }),
    ).toBe("정리 완료.");
  });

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
