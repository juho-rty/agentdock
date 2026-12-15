// @effect-diagnostics-next-line nodeBuiltinImport:off -- path containment checks run on the local server filesystem.
import * as NodePath from "node:path";
import type { AssistantEmailApprovalEdit } from "@t3tools/contracts";
import { formatAssistantEmailApprovalPrompt } from "@t3tools/shared/assistantRoutines";

/**
 * T3 orchestration tools the Assistant may call autonomously without pausing for approval.
 * Destructive or external-mutation tools (such as deleting projects, unlinking machines,
 * posting issue comments, interrupting other threads, or clicking/typing in a browser)
 * intentionally remain gated behind human approval.
 */
export const CLAUDE_ASSISTANT_T3_MCP_ALLOWED_TOOLS: ReadonlyArray<string> = [
  "mcp__t3-code__orchestrator_capabilities",
  "mcp__t3-code__delegate_task",
  "mcp__t3-code__task_status",
  "mcp__t3-code__task_cancel",
  "mcp__t3-code__t3_background_wait",
  "mcp__t3-code__t3_thread_list",
  "mcp__t3-code__t3_thread_read",
  "mcp__t3-code__t3_thread_search",
  "mcp__t3-code__t3_thread_wait",
  "mcp__t3-code__t3_thread_organize",
  "mcp__t3-code__t3_project_list",
  "mcp__t3-code__t3_project_read",
  "mcp__t3-code__t3_environment_links",
  "mcp__t3-code__t3_environment_read",
  "mcp__t3-code__schedule_task",
  "mcp__t3-code__list_scheduled_tasks",
  "mcp__t3-code__delete_scheduled_task",
  "mcp__t3-code__run_scheduled_task_now",
  "mcp__t3-code__assistant_task_save",
  "mcp__t3-code__assistant_task_list",
  "mcp__t3-code__assistant_task_delete",
  "mcp__t3-code__assistant_reminders_due",
  "mcp__t3-code__t3_pending_request",
  "mcp__t3-code__t3_queue",
  "mcp__t3-code__list_issues",
  "mcp__t3-code__read_issue",
  "mcp__t3-code__list_thread_pull_requests",
  "mcp__t3-code__read_pull_request_guide",
  "mcp__t3-code__t3_worktree_status",
  "mcp__t3-code__t3_worktree_list",
  "mcp__t3-code__t3_theme_read",
  "mcp__t3-code__t3_preview_list",
  "mcp__t3-code__preview_status",
  "mcp__t3-code__preview_open",
  "mcp__t3-code__preview_navigate",
  "mcp__t3-code__preview_snapshot",
  "mcp__t3-code__preview_wait_for",
  "mcp__t3-code__preview_resize",
  "mcp__t3-code__preview_set_appearance",
  "mcp__t3-code__t3_preview_close",
  "mcp__t3-code__html_preview",
  "mcp__t3-code__html_render",
  "mcp__t3-code__send_to_user",
  "mcp__t3-code__request_secret",
  "mcp__t3-code__tool_search",
];

const ASSISTANT_T3_ALLOWED_SET: ReadonlySet<string> = new Set(
  CLAUDE_ASSISTANT_T3_MCP_ALLOWED_TOOLS,
);

const ASSISTANT_BUILTIN_READ_TOOLS: ReadonlySet<string> = new Set([
  "Read",
  "Glob",
  "Grep",
  "WebSearch",
  "WebFetch",
  "ToolSearch",
  "TodoWrite",
  "ListMcpResourcesTool",
  "ReadMcpResourceTool",
]);

const ASSISTANT_WORKSPACE_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "Write",
  "Edit",
  "MultiEdit",
]);

const EXTERNAL_MCP_WRITE_PATTERN =
  /(?:^|_)(?:send|reply|forward|create|update|edit|patch|put|post|delete|remove|trash|untrash|archive|spam|unmark|mark|label|unlabel|write|publish|pay|charge|purchase|buy|book|reserve|cancel|sign|submit|draft|invite|share|grant|revoke|merge|close|reopen|comment|react|upload|download|auth|authenticate|disconnect|unlink|set|add|insert|append|replace|move|copy|rename|run|exec|execute|eval|click|type|fill)(?:$|_)/i;

const EXTERNAL_MCP_READ_PATTERN =
  /^(?:get|list|search|read|find|fetch|query|view|check|lookup|show|describe|count|stats|status|summary|freebusy|whoami|profile|me|calendar|events|messages|threads)(?:$|_)/i;

function isPathInsideWorkspace(candidatePath: unknown, workspaceRoot: string | null): boolean {
  if (typeof candidatePath !== "string" || candidatePath.trim() === "" || !workspaceRoot) {
    return false;
  }
  const resolvedRoot = NodePath.resolve(workspaceRoot);
  const resolvedTarget = NodePath.resolve(resolvedRoot, candidatePath.trim());
  const relative = NodePath.relative(resolvedRoot, resolvedTarget);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

function mcpLeafName(toolName: string): string | null {
  if (!toolName.startsWith("mcp__")) return null;
  const separator = toolName.lastIndexOf("__");
  if (separator < 0) return null;
  const leaf = toolName.slice(separator + 2);
  return leaf.length > 0 ? leaf : null;
}

/**
 * Returns true if an Assistant tool call runs automatically; external writes, shell commands,
 * and edits outside the assistant folder pause for explicit approval.
 */
export function isAssistantAutoAllowedTool(
  toolName: string,
  toolInput: Record<string, unknown>,
  assistantWorkspaceRoot: string | null,
): boolean {
  if (ASSISTANT_BUILTIN_READ_TOOLS.has(toolName)) {
    return true;
  }
  if (ASSISTANT_WORKSPACE_WRITE_TOOLS.has(toolName)) {
    return isPathInsideWorkspace(toolInput.file_path ?? toolInput.path, assistantWorkspaceRoot);
  }
  if (toolName.startsWith("mcp__t3-code__")) {
    return ASSISTANT_T3_ALLOWED_SET.has(toolName);
  }
  const leaf = mcpLeafName(toolName);
  if (leaf !== null) {
    return !EXTERNAL_MCP_WRITE_PATTERN.test(leaf) && EXTERNAL_MCP_READ_PATTERN.test(leaf);
  }
  return false;
}

const CONSEQUENTIAL_EXTERNAL_LEAF =
  /(?:^|_)(?:send|reply|forward|trash|delete|remove|spam|post|publish|respond|invite|share)(?:$|_)/i;
const CALENDAR_EVENT_WRITE_LEAF = /(?:^|_)(?:create|update|move|patch)_(?:\w+_)?events?(?:$|_)/i;

/**
 * External actions that stop at the approval card even when the Assistant runs with Full access:
 * sending, replying to or forwarding mail, trashing, deleting or spam-labelling it, changing or
 * answering calendar events, and posting to external channels. T3's own tools are not external.
 */
export function isAssistantConsequentialExternalTool(toolName: string): boolean {
  if (toolName.startsWith("mcp__t3-code__")) return false;
  const leaf = mcpLeafName(toolName);
  return (
    leaf !== null &&
    (CONSEQUENTIAL_EXTERNAL_LEAF.test(leaf) || CALENDAR_EVENT_WRITE_LEAF.test(leaf))
  );
}

function stringList(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    return value
      .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      .map((entry) => entry.trim())
      .join(", ");
  }
  return "";
}

function isAssistantMailApprovalTool(toolName: string): boolean {
  const leaf = mcpLeafName(toolName);
  if (leaf === null) return false;
  const lower = toolName.toLowerCase();
  const isMailTool =
    lower.includes("gmail") ||
    lower.includes("mail") ||
    leaf === "send_message" ||
    leaf === "reply" ||
    leaf === "forward";
  return isMailTool && (leaf === "send_message" || leaf === "reply" || leaf === "forward");
}

/**
 * Splits a recipient string on commas, semicolons, or newlines outside quotes and angle
 * brackets so display names like `"Kim, Alice" <alice@example.com>` stay intact.
 */
export function splitAssistantEmailRecipients(value: string): string[] {
  const recipients: string[] = [];
  let current = "";
  let inQuotes = false;
  let angleDepth = 0;

  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (!inQuotes) {
      if (ch === "<") {
        angleDepth += 1;
      } else if (ch === ">" && angleDepth > 0) {
        angleDepth -= 1;
      } else if ((ch === "," || ch === ";" || ch === "\n") && angleDepth === 0) {
        const trimmed = current.trim();
        if (trimmed.length > 0) recipients.push(trimmed);
        current = "";
        continue;
      }
    }
    current += ch;
  }

  const trailing = current.trim();
  if (trailing.length > 0) recipients.push(trailing);
  return recipients;
}

/**
 * Applies user edits from the Assistant email approval card back onto the underlying MCP mail
 * tool input while preserving hidden correlation fields such as `replyThreadId` or `thread_id`.
 */
export function applyAssistantEmailApprovalEdit(
  toolName: string,
  toolInput: Record<string, unknown>,
  edit: AssistantEmailApprovalEdit,
): Record<string, unknown> {
  if (!isAssistantMailApprovalTool(toolName)) {
    return toolInput;
  }
  const next: Record<string, unknown> = { ...toolInput };
  const toList = splitAssistantEmailRecipients(edit.to);
  const ccList = splitAssistantEmailRecipients(edit.cc);

  const toKey = !("to" in toolInput) && "recipients" in toolInput ? "recipients" : "to";
  if (typeof toolInput[toKey] === "string") {
    next[toKey] = toList.join(", ");
  } else if (toList.length > 0 || toKey in toolInput) {
    next[toKey] = toList;
  }

  if (ccList.length === 0) {
    if (Array.isArray(toolInput.cc) && toolInput.cc.length === 0) {
      next.cc = [];
    } else {
      delete next.cc;
    }
  } else {
    next.cc = typeof toolInput.cc === "string" ? ccList.join(", ") : ccList;
  }

  const subject = edit.subject.trim();
  if (subject.length > 0 || "subject" in toolInput) {
    next.subject = subject;
  }

  const body = edit.body.trim();
  const bodyKey =
    typeof toolInput.body !== "string" && typeof toolInput.text === "string" ? "text" : "body";
  const previousBody = typeof toolInput[bodyKey] === "string" ? toolInput[bodyKey].trim() : "";
  if (body.length > 0 || bodyKey in toolInput) {
    next[bodyKey] = body;
  }
  if ("html" in next && body !== previousBody) {
    delete next.html;
  }

  return next;
}

/**
 * Formats a concise human-readable approval prompt for external Assistant actions (especially
 * email send/reply/forward) so Mobile and Web approval cards show the exact outgoing content.
 */
export function formatAssistantApprovalDetail(
  toolName: string,
  toolInput: Record<string, unknown>,
): { readonly appName?: string; readonly prompt: string } | null {
  if (!isAssistantMailApprovalTool(toolName)) return null;
  const leaf = mcpLeafName(toolName);
  const to = stringList(toolInput.to ?? toolInput.recipients);
  const cc = stringList(toolInput.cc);
  const subject = typeof toolInput.subject === "string" ? toolInput.subject.trim() : "";
  const body =
    typeof toolInput.body === "string"
      ? toolInput.body.trim()
      : typeof toolInput.text === "string"
        ? toolInput.text.trim()
        : "";
  const prompt = formatAssistantEmailApprovalPrompt({ to, cc, subject, body });
  if (prompt.length > 0) {
    return {
      appName:
        leaf === "reply" ? "Reply to email" : leaf === "forward" ? "Forward email" : "Send email",
      prompt,
    };
  }
  return null;
}
