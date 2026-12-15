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
const ASSISTANT_MAX_HISTORY = 12;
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
  /**
   * Sent only to a server that sets `assistantMail`. `offer` lets Claude ask to open the
   * person's Gmail (action `mail`); `read` answers with Gmail open, from what it finds or with
   * a draft for the person to send (action `send`). Without it, neither action is returned.
   */
  mail: Schema.optionalKey(Schema.Literals(["offer", "read"])),
});
export type AssistantRequest = typeof AssistantRequest.Type;

const ASSISTANT_MAX_RECIPIENTS = 20;
const ASSISTANT_MAX_MAIL_SUBJECT = 300;
const ASSISTANT_MAX_MAIL_BODY = 20000;
/** A plain address, the form Gmail takes: no display name, spaces or separators. */
const ASSISTANT_MAIL_ADDRESS = /^[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[^\s@<>()[\]",;:]+$/u;
const MailAddress = Schema.String.check(
  Schema.isMaxLength(254),
  Schema.isPattern(ASSISTANT_MAIL_ADDRESS),
);

const mailFields = {
  to: Schema.Array(MailAddress).check(Schema.isMaxLength(ASSISTANT_MAX_RECIPIENTS)),
  cc: Schema.Array(MailAddress).check(Schema.isMaxLength(ASSISTANT_MAX_RECIPIENTS)),
  subject: Schema.String.check(Schema.isMaxLength(ASSISTANT_MAX_MAIL_SUBJECT)),
  body: Schema.String.check(Schema.isMaxLength(ASSISTANT_MAX_MAIL_BODY)),
  /** The Gmail thread a reply belongs to; empty for a new conversation. */
  thread: Schema.String.check(Schema.isMaxLength(128), Schema.isPattern(/^[\w-]*$/u)),
};

/** An email Claude drafted. The person reviews it, and completes it if needed, before sending. */
export const AssistantMailDraft = Schema.Struct(mailFields);
export type AssistantMailDraft = typeof AssistantMailDraft.Type;

function isAssistantMailReady(mail: AssistantMailDraft) {
  return mail.to.length + mail.cc.length > 0 && mail.body.trim().length > 0;
}

/** An email ready to send from the person's Gmail. */
export const AssistantMail = Schema.Struct(mailFields).check(
  Schema.makeFilter(isAssistantMailReady),
);
export type AssistantMail = typeof AssistantMail.Type;

const replyText = {
  answer: Schema.String.check(Schema.isMaxLength(32000)),
  subject: Schema.String.check(Schema.isMaxLength(80)),
};
const REPLY_ACTIONS = [
  "answer",
  "chat",
  "agent",
  "search",
  "recent",
  "attention",
  "agent_search",
  "agent_recent",
] as const;

// A proposal can never provide a command or the next message. It may suggest one of the
// request's projects, which the person sees and confirms before any work starts there. A
// drafted email (`send`) is sent only when the person sends it, exactly as they saw it.
export const AssistantReply = Schema.Struct({
  action: Schema.Literals([...REPLY_ACTIONS, "mail", "send"]),
  ...replyText,
  project: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8))),
  mail: Schema.optionalKey(AssistantMailDraft),
});
export type AssistantReply = typeof AssistantReply.Type;

/** The structured output Claude returns: `project` is always present, empty for none. */
export const AssistantModelReply = Schema.Struct({
  action: Schema.Literals(REPLY_ACTIONS),
  ...replyText,
  project: Schema.String.check(Schema.isMaxLength(8)),
});

/** The same, when Claude may first ask to open the person's Gmail. */
export const AssistantMailOfferModelReply = Schema.Struct({
  action: Schema.Literals([...REPLY_ACTIONS, "mail"]),
  ...replyText,
  project: Schema.String.check(Schema.isMaxLength(8)),
});

/** With Gmail open: an answer from it, or a draft. Every mail field is present, empty for none. */
export const AssistantMailModelReply = Schema.Struct({
  action: Schema.Literals(["answer", "send"]),
  answer: replyText.answer,
  mail: Schema.Struct({
    to: Schema.Array(Schema.String.check(Schema.isMaxLength(254))).check(
      Schema.isMaxLength(ASSISTANT_MAX_RECIPIENTS),
    ),
    cc: Schema.Array(Schema.String.check(Schema.isMaxLength(254))).check(
      Schema.isMaxLength(ASSISTANT_MAX_RECIPIENTS),
    ),
    subject: Schema.String.check(Schema.isMaxLength(ASSISTANT_MAX_MAIL_SUBJECT)),
    body: Schema.String.check(Schema.isMaxLength(ASSISTANT_MAX_MAIL_BODY)),
    thread: Schema.String.check(Schema.isMaxLength(128)),
  }),
});

/** Sends a reviewed email from the Gmail connected to this computer's Claude. */
export const AssistantSendMailRequest = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  /** One per draft: a retry with the same key and email joins that send instead of sending again. */
  key: Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(64)),
  mail: AssistantMail,
});
export type AssistantSendMailRequest = typeof AssistantSendMailRequest.Type;

/** Where Gmail shows the sent email; empty when it did not say. */
export const AssistantSentMail = Schema.Struct({
  url: Schema.String.check(Schema.isMaxLength(2048)),
});
export type AssistantSentMail = typeof AssistantSentMail.Type;

// `mail` means Gmail is not connected to Claude on that computer.
export class AssistantReplyError extends Schema.TaggedError<AssistantReplyError>()(
  "AssistantReplyError",
  { reason: Schema.Literals(["unavailable", "failed", "attachment", "mail"]) },
) {}

/** User-edited outgoing email fields submitted when approving an email request. */
export const AssistantEmailApprovalEdit = Schema.Struct({
  to: Schema.String.check(Schema.isMaxLength(2000)),
  cc: Schema.String.check(Schema.isMaxLength(2000)),
  subject: Schema.String.check(Schema.isMaxLength(500)),
  body: Schema.String.check(Schema.isMaxLength(40000)),
});
export type AssistantEmailApprovalEdit = typeof AssistantEmailApprovalEdit.Type;
