import {
  AssistantReplyError,
  type AssistantRequest,
  isProviderAvailable,
} from "@t3tools/contracts";
import { assistantProject, isAssistantSonnet } from "@t3tools/shared/assistantRouting";
import * as Effect from "effect/Effect";

import { validAssistantUploads } from "./AssistantAttachments.ts";
import type { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstallationGate } from "../provider/ProviderInstallationGate.ts";

// Intentionally bypass the general writing-model fallback. A private assistant
// request must never be retried on a different account or create a thread.
export function makeAssistantReply(
  registry: Pick<ProviderInstanceRegistry["Service"], "getInstance">,
  gate: Pick<ProviderInstallationGate["Service"], "execute">,
) {
  const run = Effect.fn("AssistantReply.run")(function* (input: AssistantRequest) {
    const unavailable = new AssistantReplyError({ reason: "unavailable" });
    if ((!input.request.trim() && !input.attachments?.length) || !isAssistantSonnet(input.model))
      return yield* unavailable;
    if (input.attachments && !validAssistantUploads(input.attachments))
      return yield* new AssistantReplyError({ reason: "attachment" });
    const instance = yield* registry.getInstance(input.instanceId);
    if (
      !instance ||
      instance.instanceId !== input.instanceId ||
      !instance.enabled ||
      instance.driverKind !== "claudeAgent" ||
      !instance.answerAssistant
    )
      return yield* unavailable;
    const provider = yield* instance.snapshot.getSnapshot;
    if (
      provider.instanceId !== input.instanceId ||
      provider.driver !== "claudeAgent" ||
      provider.supportsTextGeneration === false ||
      provider.status === "error" ||
      !provider.enabled ||
      !provider.installed ||
      !isProviderAvailable(provider) ||
      provider.auth.status === "unauthenticated" ||
      provider.updateRequiredModels?.some((m) => m.slug === input.model) ||
      !provider.models.some(
        (m) =>
          m.slug === input.model &&
          m.supportsTextGeneration !== false &&
          !m.isLegacy &&
          !m.isCustom,
      )
    )
      return yield* unavailable;
    const reply = yield* instance.answerAssistant(input).pipe(
      Effect.mapError(
        (error) =>
          new AssistantReplyError({
            reason: error.operation === "assistantAttachments" ? "attachment" : "failed",
          }),
      ),
    );
    if (
      (reply.action === "answer" && !reply.answer.trim()) ||
      (!input.request.trim() && reply.action !== "answer")
    )
      return yield* new AssistantReplyError({ reason: "failed" });
    // Only an agent proposal keeps a project, and only one the request listed.
    const project = assistantProject(reply, input.projects);
    const { project: _suggested, ...rest } = reply;
    const settled = { ...rest, ...(project ? { project } : {}) };
    return reply.action === "answer" ? { ...settled, subject: "" } : { ...settled, answer: "" };
  });
  return (input: AssistantRequest) => gate.execute(input.instanceId, run(input));
}
