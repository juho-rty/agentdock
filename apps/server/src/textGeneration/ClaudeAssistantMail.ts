import { type CanUseTool, query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AssistantMail } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** claude.ai's Gmail connector. Allowing only its address keeps every other MCP server out. */
export const GMAIL_SERVER_URL = "https://gmailmcp.googleapis.com/*";

const gmail = (tool: string) => `mcp__claude_ai_Gmail__${tool}`;
export const GMAIL_SEARCH_TOOL = gmail("search_threads");
export const GMAIL_SEND_TOOL = gmail("send_message");
export const GMAIL_READ_TOOLS = [
  GMAIL_SEARCH_TOOL,
  gmail("get_thread"),
  gmail("get_message"),
  gmail("list_labels"),
];
// Disallowing removes a tool even where a settings file allows it. A tool Gmail adds later is
// still refused: reading runs in dontAsk mode and sending asks for each call.
const GMAIL_OTHER_TOOLS = [
  "apply_sensitive_message_label",
  "apply_sensitive_thread_label",
  "create_draft",
  "create_label",
  "delete_draft",
  "delete_label",
  "download_gmail_attachment",
  "forward",
  "get_draft",
  "label_message",
  "label_thread",
  "list_drafts",
  "mark_message_spam",
  "mark_thread_spam",
  "reply",
  "trash_message",
  "trash_thread",
  "unlabel_message",
  "unlabel_thread",
  "unmark_message_spam",
  "unmark_thread_spam",
  "untrash_message",
  "untrash_thread",
  "update_draft",
  "update_label",
  "update_message_labels",
].map(gmail);
export const GMAIL_READ_DISALLOWED = [...GMAIL_OTHER_TOOLS, GMAIL_SEND_TOOL];
const GMAIL_SEND_DISALLOWED = [...GMAIL_OTHER_TOOLS, ...GMAIL_READ_TOOLS];

export const ClaudeMailQuery = Context.Reference<typeof query>(
  "server/textGeneration/ClaudeMailQuery",
  { defaultValue: () => query },
);

export type GmailSendOutcome =
  | { readonly type: "sent"; readonly url: string }
  | { readonly type: "disconnected" }
  | { readonly type: "failed"; readonly detail: string };

/** What send_message receives: exactly the email the person reviewed. */
function gmailSendInput(mail: AssistantMail) {
  return {
    to: [...mail.to],
    ...(mail.cc.length > 0 ? { cc: [...mail.cc] } : {}),
    subject: mail.subject,
    body: mail.body,
    ...(mail.thread ? { replyThreadId: mail.thread } : {}),
  };
}

const decodeSentMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ viewUrl: Schema.optionalKey(Schema.String) })),
);

function gmailViewUrl(text: string) {
  const url = Option.getOrUndefined(decodeSentMessage(text))?.viewUrl ?? "";
  return url.startsWith("https://mail.google.com/") && url.length <= 2048 ? url : "";
}

function toolResult(message: SDKMessage, toolUseId: string) {
  if (message.type !== "user" || typeof message.message.content === "string") return undefined;
  for (const block of message.message.content) {
    if (block.type !== "tool_result" || block.tool_use_id !== toolUseId) continue;
    const text =
      typeof block.content === "string"
        ? block.content
        : (block.content ?? []).map((part) => (part.type === "text" ? part.text : "")).join("");
    return { isError: block.is_error === true, text };
  }
  return undefined;
}

export async function sendGmail(input: {
  readonly query: typeof query;
  readonly mail: AssistantMail;
  readonly model: string;
  readonly cwd: string;
  readonly executablePath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
}): Promise<GmailSendOutcome> {
  const approved = gmailSendInput(input.mail);
  const abortController = new AbortController();
  const abort = () => abortController.abort();
  input.signal.addEventListener("abort", abort, { once: true });
  let sendToolUseId: string | undefined;
  // No settings file loads, so no allow rule can skip this check. It lets one send_message
  // call through and replaces whatever Claude wrote with the reviewed email.
  const canUseTool: CanUseTool = async (toolName, _input, { toolUseID }) => {
    if (toolName !== GMAIL_SEND_TOOL || sendToolUseId !== undefined)
      return { behavior: "deny", message: "Only the reviewed email may be sent, once." };
    sendToolUseId = toolUseID;
    return { behavior: "allow", updatedInput: approved };
  };
  const messages = input.query({
    prompt: `The user reviewed this email and pressed Send. Call ${GMAIL_SEND_TOOL} once with exactly this input, and call nothing else.\n${JSON.stringify(approved)}`,
    options: {
      model: input.model,
      cwd: input.cwd,
      env: input.environment,
      pathToClaudeCodeExecutable: input.executablePath,
      settingSources: [],
      settings: { allowedMcpServers: [{ serverUrl: GMAIL_SERVER_URL }], disableAllHooks: true },
      tools: [],
      disallowedTools: GMAIL_SEND_DISALLOWED,
      permissionMode: "default",
      persistSession: false,
      maxTurns: 2,
      abortController,
      canUseTool,
    },
  });
  try {
    for await (const message of messages) {
      if (
        message.type === "system" &&
        message.subtype === "init" &&
        !message.tools.includes(GMAIL_SEND_TOOL)
      )
        return { type: "disconnected" };
      const result = sendToolUseId === undefined ? undefined : toolResult(message, sendToolUseId);
      if (result)
        return result.isError
          ? { type: "failed", detail: result.text.slice(0, 500) }
          : { type: "sent", url: gmailViewUrl(result.text) };
      if (message.type === "result") break;
    }
    return { type: "failed", detail: "Claude did not send the email." };
  } finally {
    input.signal.removeEventListener("abort", abort);
    abortController.abort();
  }
}
