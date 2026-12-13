import * as Schema from "effect/Schema";
import {
  ChatImageAttachment,
  ChatFileAttachment,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "./chatAttachment.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

const snippet = Schema.Struct({
  role: Schema.Literals(["user", "assistant"]),
  text: Schema.String.check(Schema.isMaxLength(4000)),
});

export const ASSISTANT_MAX_SOURCES = 5;
export const ASSISTANT_MAX_HISTORY = 12;
export const ASSISTANT_MAX_PROJECTS = 40;

/** A project the person could hand work to, keyed by an id that only lives for one request. */
const project = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(8)),
  title: Schema.String.check(Schema.isMaxLength(200)),
  computer: Schema.String.check(Schema.isMaxLength(80)),
  recent: Schema.Array(Schema.String.check(Schema.isMaxLength(200))).check(Schema.isMaxLength(3)),
});

export const AssistantRequest = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  request: Schema.String.check(Schema.isMaxLength(PROVIDER_SEND_TURN_MAX_INPUT_CHARS)),
  attachments: Schema.optionalKey(
    Schema.Array(Schema.Union([ChatImageAttachment, ChatFileAttachment])).check(
      Schema.isMaxLength(PROVIDER_SEND_TURN_MAX_ATTACHMENTS),
    ),
  ),
  history: Schema.Array(snippet).check(Schema.isMaxLength(ASSISTANT_MAX_HISTORY)),
  sources: Schema.Array(
    Schema.Struct({
      title: Schema.String.check(Schema.isMaxLength(200)),
      messages: Schema.Array(snippet).check(Schema.isMaxLength(5)),
      waitingFor: Schema.NullOr(Schema.Literals(["approval", "user_input"])),
    }),
  ).check(Schema.isMaxLength(ASSISTANT_MAX_SOURCES)),
  /** Sent only to a server that sets `assistantProjects` in its config. */
  projects: Schema.optionalKey(
    Schema.Array(project).check(Schema.isMaxLength(ASSISTANT_MAX_PROJECTS)),
  ),
});
export type AssistantRequest = typeof AssistantRequest.Type;

const replyFields = {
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
};

// A proposal can never provide a command or the next message. It may suggest one of the
// request's projects, which the person sees and confirms before any work starts there.
export const AssistantReply = Schema.Struct({
  ...replyFields,
  project: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8))),
});
export type AssistantReply = typeof AssistantReply.Type;

/** The structured output Claude returns: `project` is always present, empty for none. */
export const AssistantModelReply = Schema.Struct({
  ...replyFields,
  project: Schema.String.check(Schema.isMaxLength(8)),
});

export class AssistantReplyError extends Schema.TaggedError<AssistantReplyError>()(
  "AssistantReplyError",
  { reason: Schema.Literals(["unavailable", "failed", "attachment"]) },
) {}
