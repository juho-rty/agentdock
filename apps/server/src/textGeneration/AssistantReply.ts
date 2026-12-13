import {
  AssistantMailDraft,
  type AssistantReply,
  AssistantReplyError,
  type AssistantRequest,
  type AssistantSendMailRequest,
  type AssistantSentMail,
  isProviderAvailable,
  type ProviderInstanceId,
  type TextGenerationError,
} from "@t3tools/contracts";
import { assistantProject, isAssistantModel } from "@t3tools/shared/assistantRouting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { validAssistantUploads } from "./AssistantAttachments.ts";
import type { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstallationGate } from "../provider/ProviderInstallationGate.ts";

type Registry = Pick<ProviderInstanceRegistry["Service"], "getInstance">;
type Gate = Pick<ProviderInstallationGate["Service"], "execute">;

const isMailDraft = Schema.is(AssistantMailDraft);
const MAX_REMEMBERED_SENDS = 50;

function replyError(error: TextGenerationError) {
  return new AssistantReplyError({
    reason:
      error.operation === "assistantAttachments"
        ? "attachment"
        : error.operation === "assistantMail"
          ? "mail"
          : "failed",
  });
}

/** Gmail actions come back only when the request asked for them: `mail` to an offer, `send` when reading. */
function allowedAction(action: AssistantReply["action"], mail: AssistantRequest["mail"]) {
  if (mail === "read") return action === "answer" || action === "send";
  return action !== "send" && (action !== "mail" || mail === "offer");
}

const assistantInstance = Effect.fn("AssistantReply.instance")(function* (
  registry: Registry,
  instanceId: ProviderInstanceId,
  model: string,
) {
  const unavailable = new AssistantReplyError({ reason: "unavailable" });
  if (!isAssistantModel(model)) return yield* unavailable;
  const instance = yield* registry.getInstance(instanceId);
  if (
    !instance ||
    instance.instanceId !== instanceId ||
    !instance.enabled ||
    instance.driverKind !== "claudeAgent"
  )
    return yield* unavailable;
  const provider = yield* instance.snapshot.getSnapshot;
  if (
    provider.instanceId !== instanceId ||
    provider.driver !== "claudeAgent" ||
    provider.supportsTextGeneration === false ||
    provider.status === "error" ||
    !provider.enabled ||
    !provider.installed ||
    !isProviderAvailable(provider) ||
    provider.auth.status === "unauthenticated" ||
    provider.updateRequiredModels?.some((m) => m.slug === model) ||
    !provider.models.some(
      (m) => m.slug === model && m.supportsTextGeneration !== false && !m.isLegacy && !m.isCustom,
    )
  )
    return yield* unavailable;
  return instance;
});

// Intentionally bypass the general writing-model fallback. A private assistant
// request must never be retried on a different account or create a thread.
export function makeAssistantReply(registry: Registry, gate: Gate) {
  const run = Effect.fn("AssistantReply.run")(function* (input: AssistantRequest) {
    const unavailable = new AssistantReplyError({ reason: "unavailable" });
    if ((!input.request.trim() && !input.attachments?.length) || !isAssistantModel(input.model))
      return yield* unavailable;
    if (input.attachments && !validAssistantUploads(input.attachments))
      return yield* new AssistantReplyError({ reason: "attachment" });
    const instance = yield* assistantInstance(registry, input.instanceId, input.model);
    if (!instance.answerAssistant) return yield* unavailable;
    const reply = yield* instance.answerAssistant(input).pipe(Effect.mapError(replyError));
    if (
      !allowedAction(reply.action, input.mail) ||
      (reply.action === "answer" && !reply.answer.trim()) ||
      (reply.action === "send" && !isMailDraft(reply.mail)) ||
      (!input.request.trim() && reply.action !== "answer")
    )
      return yield* new AssistantReplyError({ reason: "failed" });
    // Only an agent proposal keeps a project, and only one the request listed.
    const project = assistantProject(reply, input.projects);
    const { project: _suggested, mail, ...rest } = reply;
    const settled = { ...rest, ...(project ? { project } : {}) };
    switch (reply.action) {
      case "answer":
        return { ...settled, subject: "" };
      // The draft keeps Claude's note about it; the person sends it from the card.
      case "send":
        return { ...settled, subject: "", ...(mail ? { mail } : {}) };
      case "mail":
        return { ...settled, answer: "", subject: "" };
      default:
        return { ...settled, answer: "" };
    }
  });
  return (input: AssistantRequest) => gate.execute(input.instanceId, run(input));
}

export function makeAssistantSendMail(registry: Registry, gate: Gate) {
  const send = Effect.fn("AssistantSendMail.run")(function* (input: AssistantSendMailRequest) {
    const instance = yield* assistantInstance(registry, input.instanceId, input.model);
    if (!instance.sendAssistantMail)
      return yield* new AssistantReplyError({ reason: "unavailable" });
    return yield* instance.sendAssistantMail(input).pipe(Effect.mapError(replyError));
  });
  // A send outlives a dropped connection, and a retry of the same draft joins it or gets its
  // result instead of sending again. A failed send is forgotten so the person can retry it.
  const sends = new Map<
    string,
    {
      readonly input: AssistantSendMailRequest;
      readonly result: Deferred.Deferred<AssistantSentMail, AssistantReplyError>;
    }
  >();
  return Effect.fn("AssistantSendMail")(function* (input: AssistantSendMailRequest) {
    const existing = sends.get(input.key);
    if (existing && sameSend(existing.input, input)) return yield* Deferred.await(existing.result);
    const result = yield* Deferred.make<AssistantSentMail, AssistantReplyError>();
    sends.delete(input.key);
    sends.set(input.key, { input, result });
    const oldest = sends.keys().next();
    if (sends.size > MAX_REMEMBERED_SENDS && !oldest.done) sends.delete(oldest.value);
    yield* gate.execute(input.instanceId, send(input)).pipe(
      Effect.onExit((exit) => {
        if (Exit.isFailure(exit) && sends.get(input.key)?.result === result)
          sends.delete(input.key);
        return Deferred.done(result, exit);
      }),
      Effect.forkDetach,
    );
    return yield* Deferred.await(result);
  });
}

function sameSend(a: AssistantSendMailRequest, b: AssistantSendMailRequest) {
  return (
    a.instanceId === b.instanceId &&
    a.model === b.model &&
    a.mail.to.join("\n") === b.mail.to.join("\n") &&
    a.mail.cc.join("\n") === b.mail.cc.join("\n") &&
    a.mail.subject === b.mail.subject &&
    a.mail.body === b.mail.body &&
    a.mail.thread === b.mail.thread
  );
}
