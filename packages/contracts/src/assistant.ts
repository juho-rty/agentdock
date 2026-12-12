import * as Schema from "effect/Schema";
import { ProviderInstanceId } from "./providerInstance.ts";

const snippet = Schema.Struct({
  role: Schema.Literals(["user", "assistant"]),
  text: Schema.String.check(Schema.isMaxLength(4000)),
});

export const ASSISTANT_MAX_SOURCES = 5;
export const ASSISTANT_MAX_HISTORY = 12;

export const AssistantRequest = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  request: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(12000)),
  history: Schema.Array(snippet).check(Schema.isMaxLength(ASSISTANT_MAX_HISTORY)),
  sources: Schema.Array(
    Schema.Struct({
      title: Schema.String.check(Schema.isMaxLength(200)),
      messages: Schema.Array(snippet).check(Schema.isMaxLength(5)),
      waitingFor: Schema.NullOr(Schema.Literals(["approval", "user_input"])),
    }),
  ).check(Schema.isMaxLength(ASSISTANT_MAX_SOURCES)),
});
export type AssistantRequest = typeof AssistantRequest.Type;

// A proposal can never provide a command, a destination, or the next message.
export const AssistantReply = Schema.Struct({
  action: Schema.Literals([
    "answer",
    "chat",
    "agent",
    "search",
    "recent",
    "attention",
    "agent_search",
    "agent_recent",
  ]),
  answer: Schema.String.check(Schema.isMaxLength(32000)),
  subject: Schema.String.check(Schema.isMaxLength(80)),
});
export type AssistantReply = typeof AssistantReply.Type;

export class AssistantReplyError extends Schema.TaggedError<AssistantReplyError>()(
  "AssistantReplyError",
  { reason: Schema.Literals(["unavailable", "failed"]) },
) {}
