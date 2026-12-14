import { describe, expect, it } from "vite-plus/test";

import { latestAssistantBriefing, splitAssistantBriefing } from "./assistantBriefing.ts";

const block = (json: string) => "```agentdock-briefing\n" + json + "\n```";

describe("splitAssistantBriefing", () => {
  it("extracts the block and keeps the surrounding prose", () => {
    const json = JSON.stringify({
      name: "주호",
      summary: "Quiet Sunday.",
      suggestions: [
        {
          kind: "mail",
          title: "Reply to Kim",
          detail: "Needs a time.",
          prompt: "Draft it",
          taskId: "task-1",
        },
        { kind: "bogus", title: "Plan revision" },
        { detail: "no title" },
      ],
    });
    const result = splitAssistantBriefing(`Here is today.\n\n${block(json)}\n\nAnything else?`);
    expect(result.text).toBe("Here is today.\n\nAnything else?");
    expect(result.briefing).toEqual({
      name: "주호",
      summary: "Quiet Sunday.",
      suggestions: [
        {
          kind: "mail",
          title: "Reply to Kim",
          detail: "Needs a time.",
          prompt: "Draft it",
          taskId: "task-1",
        },
        { kind: "task", title: "Plan revision", detail: "", prompt: "Plan revision", taskId: null },
      ],
    });
  });

  it("hides a block that is still streaming", () => {
    expect(splitAssistantBriefing('Today.\n```agentdock-briefing\n{"summ')).toEqual({
      text: "Today.",
      briefing: null,
    });
  });

  it("leaves malformed or empty blocks as plain text", () => {
    const malformed = `Hi\n${block("{nope")}`;
    expect(splitAssistantBriefing(malformed)).toEqual({ text: malformed, briefing: null });
    const empty = `Hi\n${block("{}")}`;
    expect(splitAssistantBriefing(empty)).toEqual({ text: empty, briefing: null });
  });
});

describe("latestAssistantBriefing", () => {
  it("returns the newest assistant briefing and skips commentary", () => {
    const message = (summary: string, phase?: string) => ({
      item: {
        type: "assistant_message",
        phase,
        text: block(JSON.stringify({ summary })),
      },
    });
    expect(
      latestAssistantBriefing([
        message("older"),
        message("newer"),
        message("thinking", "commentary"),
        { item: { type: "user_message", text: "thanks" } },
      ])?.summary,
    ).toBe("newer");
  });
});
