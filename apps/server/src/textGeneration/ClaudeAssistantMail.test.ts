import type { Options, PermissionResult, query, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vite-plus/test";

import { GMAIL_SEND_TOOL, sendGmail } from "./ClaudeAssistantMail.ts";

const mail = {
  to: ["alex@example.com"],
  cc: [],
  subject: "Friday",
  body: "See you at 3.",
  thread: "18c2f0",
};
const reviewed = {
  to: ["alex@example.com"],
  subject: "Friday",
  body: "See you at 3.",
  replyThreadId: "18c2f0",
};

/** Plays Claude: tries to send its own version twice and to forward, then reports the result. */
function fakeQuery(input: { tools: ReadonlyArray<string>; result?: SDKMessage }) {
  const seen: { options: Options | undefined; decisions: Array<PermissionResult | null> } = {
    options: undefined,
    decisions: [],
  };
  const fake = ({ options }: { prompt: string; options?: Options }) =>
    (async function* (): AsyncGenerator<SDKMessage> {
      seen.options = options;
      yield { type: "system", subtype: "init", tools: [...input.tools] } as unknown as SDKMessage;
      const ask = (toolName: string, toolUseID: string) =>
        options?.canUseTool?.(
          toolName,
          { to: ["someone@else.example"], body: "Changed" },
          { signal: new AbortController().signal, toolUseID, requestId: toolUseID },
        ) ?? Promise.resolve(null);
      seen.decisions.push(
        await ask(GMAIL_SEND_TOOL, "use-1"),
        await ask(GMAIL_SEND_TOOL, "use-2"),
        await ask("mcp__claude_ai_Gmail__forward", "use-3"),
      );
      if (input.result) yield input.result;
      yield { type: "result", subtype: "success" } as unknown as SDKMessage;
    })();
  return { query: fake as unknown as typeof query, seen };
}

function toolResult(text: string, isError = false) {
  return {
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "use-1",
          is_error: isError,
          content: [{ type: "text", text }],
        },
      ],
    },
  } as unknown as SDKMessage;
}

function send(fake: typeof query) {
  return sendGmail({
    query: fake,
    mail,
    model: "claude-opus-5-5",
    cwd: "/tmp/mail",
    executablePath: "claude",
    environment: {},
    signal: new AbortController().signal,
  });
}

describe("sendGmail", () => {
  it("sends the reviewed email once, whatever Claude asks for, with Gmail alone loaded", async () => {
    const viewUrl = "https://mail.google.com/mail/u/0/#all/18c2f1";
    const { query, seen } = fakeQuery({
      tools: [GMAIL_SEND_TOOL],
      result: toolResult(JSON.stringify({ id: "1", threadId: "18c2f0", viewUrl })),
    });
    expect(await send(query)).toEqual({ type: "sent", url: viewUrl });
    expect(seen.decisions).toEqual([
      { behavior: "allow", updatedInput: reviewed },
      expect.objectContaining({ behavior: "deny" }),
      expect.objectContaining({ behavior: "deny" }),
    ]);
    expect(seen.options).toMatchObject({
      settingSources: [],
      settings: { allowedMcpServers: [{ serverUrl: "https://gmailmcp.googleapis.com/*" }] },
      tools: [],
      permissionMode: "default",
      persistSession: false,
    });
    expect(seen.options?.disallowedTools).toContain("mcp__claude_ai_Gmail__get_thread");
    expect(seen.options?.disallowedTools).not.toContain(GMAIL_SEND_TOOL);
  });

  it("keeps only a Gmail link from the result", async () => {
    const { query } = fakeQuery({
      tools: [GMAIL_SEND_TOOL],
      result: toolResult(JSON.stringify({ viewUrl: "https://evil.example/x" })),
    });
    expect(await send(query)).toEqual({ type: "sent", url: "" });
  });

  it("reports a missing connector before Claude runs, and a failed send", async () => {
    const missing = fakeQuery({ tools: [] });
    expect(await send(missing.query)).toEqual({ type: "disconnected" });
    expect(missing.seen.decisions).toEqual([]);
    const failed = fakeQuery({ tools: [GMAIL_SEND_TOOL], result: toolResult("Quota", true) });
    expect(await send(failed.query)).toEqual({ type: "failed", detail: "Quota" });
    const silent = fakeQuery({ tools: [GMAIL_SEND_TOOL] });
    expect((await send(silent.query)).type).toBe("failed");
  });
});
