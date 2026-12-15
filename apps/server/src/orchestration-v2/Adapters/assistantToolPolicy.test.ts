import { describe, expect, it } from "vite-plus/test";

import {
  applyAssistantEmailApprovalEdit,
  formatAssistantApprovalDetail,
  isAssistantAutoAllowedTool,
  isAssistantConsequentialExternalTool,
  splitAssistantEmailRecipients,
} from "./assistantToolPolicy.ts";

describe("isAssistantConsequentialExternalTool", () => {
  it("gates mail, calendar and posting actions but not reads, drafts or T3 tools", () => {
    for (const tool of [
      "mcp__claude_ai_Gmail__send_message",
      "mcp__claude_ai_Gmail__reply",
      "mcp__claude_ai_Gmail__forward",
      "mcp__claude_ai_Gmail__trash_thread",
      "mcp__claude_ai_Gmail__mark_message_spam",
      "mcp__claude_ai_Google_Calendar__create_event",
      "mcp__claude_ai_Google_Calendar__update_event",
      "mcp__claude_ai_Google_Calendar__delete_event",
      "mcp__claude_ai_Google_Calendar__respond_to_event",
      "mcp__claude_ai_Slack__slack_send_message",
      "mcp__discord__post_message",
    ]) {
      expect(isAssistantConsequentialExternalTool(tool), tool).toBe(true);
    }
    for (const tool of [
      "mcp__claude_ai_Gmail__search_threads",
      "mcp__claude_ai_Gmail__get_message",
      "mcp__claude_ai_Gmail__create_draft",
      "mcp__claude_ai_Google_Calendar__list_events",
      "mcp__claude_ai_Google_Calendar__suggest_time",
      "mcp__t3-code__delegate_task",
      "mcp__t3-code__delete_scheduled_task",
      "Bash",
      "Write",
    ]) {
      expect(isAssistantConsequentialExternalTool(tool), tool).toBe(false);
    }
  });
});

describe("isAssistantAutoAllowedTool", () => {
  const workspace = "/tmp/agentdock-home/assistant";

  it("auto-allows read-only built-in tools and writes strictly inside the assistant folder", () => {
    expect(isAssistantAutoAllowedTool("Read", { file_path: "/etc/hosts" }, workspace)).toBe(true);
    expect(isAssistantAutoAllowedTool("WebSearch", { query: "claude duet" }, workspace)).toBe(true);
    expect(isAssistantAutoAllowedTool("ToolSearch", { query: "gmail" }, workspace)).toBe(true);
    expect(
      isAssistantAutoAllowedTool("Write", { file_path: `${workspace}/memory.md` }, workspace),
    ).toBe(true);
    expect(isAssistantAutoAllowedTool("Edit", { file_path: "notes/brief.md" }, workspace)).toBe(
      true,
    );
    expect(
      isAssistantAutoAllowedTool("Write", { file_path: `${workspace}/../outside.md` }, workspace),
    ).toBe(false);
    expect(isAssistantAutoAllowedTool("Write", { file_path: "/tmp/other.ts" }, workspace)).toBe(
      false,
    );
    expect(isAssistantAutoAllowedTool("Bash", { command: "ls" }, workspace)).toBe(false);
  });

  it("auto-allows orchestration delegation and scheduling, while gating destructive T3 actions", () => {
    expect(isAssistantAutoAllowedTool("mcp__t3-code__delegate_task", {}, workspace)).toBe(true);
    expect(isAssistantAutoAllowedTool("mcp__t3-code__schedule_task", {}, workspace)).toBe(true);
    expect(isAssistantAutoAllowedTool("mcp__t3-code__t3_thread_list", {}, workspace)).toBe(true);
    expect(isAssistantAutoAllowedTool("mcp__t3-code__t3_project_list", {}, workspace)).toBe(true);
    expect(isAssistantAutoAllowedTool("mcp__t3-code__html_render", {}, workspace)).toBe(true);
    expect(isAssistantAutoAllowedTool("mcp__t3-code__assistant_task_save", {}, workspace)).toBe(
      true,
    );
    expect(isAssistantAutoAllowedTool("mcp__t3-code__assistant_task_delete", {}, workspace)).toBe(
      true,
    );

    expect(isAssistantAutoAllowedTool("mcp__t3-code__t3_project_delete", {}, workspace)).toBe(
      false,
    );
    expect(isAssistantAutoAllowedTool("mcp__t3-code__t3_environment_unlink", {}, workspace)).toBe(
      false,
    );
    expect(isAssistantAutoAllowedTool("mcp__t3-code__preview_act", {}, workspace)).toBe(false);
  });

  it("auto-allows read-only claude.ai connectors and gates sends, replies, and deletes", () => {
    expect(isAssistantAutoAllowedTool("mcp__claude_ai_Gmail__search_threads", {}, workspace)).toBe(
      true,
    );
    expect(isAssistantAutoAllowedTool("mcp__claude_ai_Gmail__get_thread", {}, workspace)).toBe(
      true,
    );
    expect(isAssistantAutoAllowedTool("mcp__claude_ai_Gmail__list_labels", {}, workspace)).toBe(
      true,
    );
    expect(
      isAssistantAutoAllowedTool("mcp__claude_ai_Google_Calendar__list_events", {}, workspace),
    ).toBe(true);

    expect(isAssistantAutoAllowedTool("mcp__claude_ai_Gmail__send_message", {}, workspace)).toBe(
      false,
    );
    expect(isAssistantAutoAllowedTool("mcp__claude_ai_Gmail__reply", {}, workspace)).toBe(false);
    expect(isAssistantAutoAllowedTool("mcp__claude_ai_Gmail__trash_thread", {}, workspace)).toBe(
      false,
    );
    expect(
      isAssistantAutoAllowedTool("mcp__claude_ai_Google_Calendar__create_event", {}, workspace),
    ).toBe(false);
    expect(isAssistantAutoAllowedTool("mcp__claude_ai_Slack__post_message", {}, workspace)).toBe(
      false,
    );
  });
});

describe("formatAssistantApprovalDetail", () => {
  it("formats email send and reply tool inputs into a structured preview", () => {
    const detail = formatAssistantApprovalDetail("mcp__claude_ai_Gmail__send_message", {
      to: ["alice@example.com"],
      cc: ["bob@example.com"],
      subject: "Quarterly sync",
      body: "Hi Alice,\nLet's meet at 3 PM.",
    });
    expect(detail).toEqual({
      appName: "Send email",
      prompt:
        "To: alice@example.com\nCc: bob@example.com\nSubject: Quarterly sync\n\nHi Alice,\nLet's meet at 3 PM.",
    });
  });

  it("returns null for non-mail tools", () => {
    expect(formatAssistantApprovalDetail("Bash", { command: "rm -rf /tmp/x" })).toBeNull();
  });
});

describe("splitAssistantEmailRecipients & applyAssistantEmailApprovalEdit", () => {
  it("splits recipient lists while keeping quoted display names intact", () => {
    expect(
      splitAssistantEmailRecipients(
        `"Kim, Alice" <alice@example.com>, bob@example.com; carol@example.com\ndave@example.com`,
      ),
    ).toEqual([
      '"Kim, Alice" <alice@example.com>',
      "bob@example.com",
      "carol@example.com",
      "dave@example.com",
    ]);
  });

  it("updates outgoing mail fields while preserving replyThreadId and stripping stale html", () => {
    const edited = applyAssistantEmailApprovalEdit(
      "mcp__claude_ai_Gmail__send_message",
      {
        to: ["alice@example.com"],
        cc: ["bob@example.com"],
        subject: "Original subject",
        body: "Original body",
        html: "<p>Original body</p>",
        replyThreadId: "thread-123",
      },
      {
        to: "alice@example.com, carol@example.com",
        cc: "",
        subject: "  Updated subject ",
        body: "Updated body line 1\nLine 2",
      },
    );
    expect(edited).toEqual({
      to: ["alice@example.com", "carol@example.com"],
      subject: "Updated subject",
      body: "Updated body line 1\nLine 2",
      replyThreadId: "thread-123",
    });

    const stringTyped = applyAssistantEmailApprovalEdit(
      "mcp__mail__reply",
      {
        recipients: "one@example.com",
        cc: "two@example.com",
        subject: "Re: Hi",
        text: "Draft text",
        thread_id: "t-9",
      },
      {
        to: "one@example.com; three@example.com",
        cc: "four@example.com",
        subject: "Re: Hi!",
        body: "Edited text",
      },
    );
    expect(stringTyped).toEqual({
      recipients: "one@example.com, three@example.com",
      cc: "four@example.com",
      subject: "Re: Hi!",
      text: "Edited text",
      thread_id: "t-9",
    });

    const bashInput = { command: "echo hi" };
    expect(
      applyAssistantEmailApprovalEdit("Bash", bashInput, {
        to: "x@example.com",
        cc: "",
        subject: "S",
        body: "B",
      }),
    ).toBe(bashInput);
  });
});
