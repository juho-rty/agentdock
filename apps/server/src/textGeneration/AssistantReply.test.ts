import { describe, it } from "@effect/vitest";
import {
  type AssistantReply,
  type AssistantSendMailRequest,
  ProviderDriverKind,
  ProviderInstanceId,
  TextGenerationError,
  type ServerProvider,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { expect } from "vite-plus/test";
import { createPendingAttachmentId } from "../attachmentStore.ts";
import { makeAssistantReply, makeAssistantSendMail } from "./AssistantReply.ts";

const instanceId = ProviderInstanceId.make("work");
const driver = ProviderDriverKind.make("claudeAgent");
const input = {
  instanceId,
  model: "claude-sonnet-5-5",
  request: "Question",
  history: [],
  sources: [],
};
const model = { slug: input.model, name: "Sonnet", isCustom: false, capabilities: null };
const snapshot: ServerProvider = {
  instanceId,
  driver,
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  version: null,
  checkedAt: "1970-01-01T00:00:00Z",
  models: [model],
  slashCommands: [],
  skills: [],
};
function instanceWith(changes: Partial<ServerProvider>, methods: Partial<ProviderInstance>) {
  const instance = {
    instanceId,
    driverKind: driver,
    enabled: true,
    ...methods,
    snapshot: { getSnapshot: Effect.succeed({ ...snapshot, ...changes }) },
  } as unknown as ProviderInstance;
  const registry = {
    getInstance: (id: ProviderInstanceId) =>
      Effect.succeed(id === instanceId ? instance : undefined),
  };
  const gate = {
    execute: <A, E, R>(id: ProviderInstanceId, run: Effect.Effect<A, E, R>) => {
      expect(id).toBe(instanceId);
      return run;
    },
  };
  return { registry, gate };
}

function handler(
  changes: Partial<ServerProvider>,
  answerAssistant: NonNullable<ProviderInstance["answerAssistant"]>,
) {
  const { registry, gate } = instanceWith(changes, { answerAssistant });
  return makeAssistantReply(registry, gate);
}

function sender(sendAssistantMail?: ProviderInstance["sendAssistantMail"]) {
  const { registry, gate } = instanceWith({}, sendAssistantMail ? { sendAssistantMail } : {});
  return makeAssistantSendMail(registry, gate);
}

it.effect(
  "blocks disabled, mismatched, unavailable or custom Sonnet accounts before calling Claude",
  () =>
    Effect.gen(function* () {
      const changes: Partial<ServerProvider>[] = [
        { enabled: false },
        { installed: false },
        { status: "error" },
        { availability: "unavailable" },
        { driver: ProviderDriverKind.make("codex") },
        { auth: { status: "unauthenticated" } },
        { instanceId: ProviderInstanceId.make("other") },
        { models: [] },
        { models: [{ ...model, isCustom: true }] },
        { models: [{ ...model, isLegacy: true }] },
        { models: [{ ...model, supportsTextGeneration: false }] },
        { supportsTextGeneration: false },
      ];
      for (const change of changes) {
        const run = handler(change, () => Effect.die("unexpected model call"));
        expect((yield* Effect.flip(run(input))).reason).toBe("unavailable");
      }
      const run = handler({}, () => Effect.die("unexpected model call"));
      for (const change of [
        { request: "  " },
        { model: "claude-opus-5" },
        { model: "custom-sonnet" },
      ]) {
        expect((yield* Effect.flip(run({ ...input, ...change }))).reason).toBe("unavailable");
      }
      // A model the account lists still has to be Opus or Sonnet.
      const haiku = { ...model, slug: "claude-haiku-5-5" };
      const other = handler({ models: [haiku] }, () => Effect.die("unexpected model call"));
      expect((yield* Effect.flip(other({ ...input, model: haiku.slug }))).reason).toBe(
        "unavailable",
      );
    }),
);

it.effect("answers with Opus, and with Sonnet for a phone that predates Opus", () =>
  Effect.gen(function* () {
    const opus = { ...model, slug: "claude-opus-5-5" };
    const models: string[] = [];
    const run = handler({ models: [opus, model] }, (request) => {
      models.push(request.model);
      return Effect.succeed({ action: "answer", answer: "OK", subject: "" });
    });
    yield* run({ ...input, model: opus.slug });
    yield* run(input);
    expect(models).toEqual([opus.slug, model.slug]);
  }),
);

it.effect(
  "returns only the answer or a proposal and strips private diagnostic details on failures",
  () =>
    Effect.gen(function* () {
      const run = (reply: AssistantReply) => handler({}, () => Effect.succeed(reply))(input);
      expect(yield* run({ action: "answer", answer: "OK", subject: "private" })).toEqual({
        action: "answer",
        answer: "OK",
        subject: "",
      });
      expect(yield* run({ action: "agent", answer: "run this", subject: "" })).toEqual({
        action: "agent",
        answer: "",
        subject: "",
      });
      expect((yield* Effect.flip(run({ action: "answer", answer: " ", subject: "" }))).reason).toBe(
        "failed",
      );
      const failed = handler({}, () =>
        Effect.fail(
          new TextGenerationError({ operation: "answerAssistant", detail: "private diagnostic" }),
        ),
      );
      const error = yield* Effect.flip(failed(input));
      expect(error.reason).toBe("failed");
      expect(JSON.stringify(error)).not.toContain("private diagnostic");
    }),
);

it.effect("allows an attachment-only reply but never lets the file initiate a handoff", () =>
  Effect.gen(function* () {
    const file = {
      type: "file" as const,
      id: createPendingAttachmentId("txt"),
      name: "a.txt",
      mimeType: "text/plain",
      sizeBytes: 11,
    };
    const request = { ...input, request: "", attachments: [file] };
    const ok = handler({}, (forwarded) => {
      expect(forwarded.attachments).toEqual([file]);
      return Effect.succeed({ action: "answer", answer: "Summary", subject: "" });
    });
    expect((yield* ok(request)).answer).toBe("Summary");
    const rejected = handler({}, () =>
      Effect.succeed({ action: "agent", answer: "", subject: "" }),
    );
    expect((yield* Effect.flip(rejected(request))).reason).toBe("failed");
    const rejectBeforeSending = handler({}, () => Effect.die("unexpected model call"));
    expect(
      (yield* Effect.flip(rejectBeforeSending({ ...request, attachments: [file, file] }))).reason,
    ).toBe("attachment");
    const invalid = handler({}, () =>
      Effect.fail(
        new TextGenerationError({ operation: "assistantAttachments", detail: "private filename" }),
      ),
    );
    const error = yield* Effect.flip(invalid(request));
    expect(error.reason).toBe("attachment");
    expect(error.message).not.toContain("private filename");
  }),
);

it.effect("keeps a suggested project only for an agent proposal that names a listed project", () =>
  Effect.gen(function* () {
    const projects = [{ id: "p1", title: "AgentDock", computer: "MacBook", recent: [] }];
    const run = (reply: AssistantReply, listed = projects) =>
      handler({}, (forwarded) => {
        expect(forwarded.projects).toEqual(listed);
        return Effect.succeed(reply);
      })({ ...input, projects: listed });
    expect(yield* run({ action: "agent", answer: "", subject: "", project: "p1" })).toEqual({
      action: "agent",
      answer: "",
      subject: "",
      project: "p1",
    });
    expect(
      yield* run({ action: "agent_search", answer: "", subject: "Aurora", project: " p1 " }),
    ).toMatchObject({ action: "agent_search", project: "p1" });
    for (const reply of [
      { action: "agent", answer: "", subject: "", project: "p9" },
      { action: "agent", answer: "", subject: "", project: "" },
      { action: "chat", answer: "", subject: "", project: "p1" },
      { action: "answer", answer: "OK", subject: "", project: "p1" },
    ] as const) {
      expect(yield* run(reply)).not.toHaveProperty("project");
    }
    expect(
      yield* run({ action: "agent", answer: "", subject: "", project: "p1" }, []),
    ).not.toHaveProperty("project");
  }),
);

const draft = {
  to: ["alex@example.com"],
  cc: [],
  subject: "Friday",
  body: "See you at 3.",
  thread: "",
};

it.effect("returns Gmail actions only to a request that asked for them", () =>
  Effect.gen(function* () {
    const run = (reply: AssistantReply, mail?: "offer" | "read") =>
      handler({}, (forwarded) => {
        expect(forwarded.mail).toBe(mail);
        return Effect.succeed(reply);
      })({ ...input, ...(mail ? { mail } : {}) });
    const open = { action: "mail", answer: "Opening", subject: "inbox" } as const;
    const send = { action: "send", answer: "Here is a draft.", subject: "", mail: draft } as const;
    expect(yield* run(open, "offer")).toEqual({ action: "mail", answer: "", subject: "" });
    expect(yield* run(send, "read")).toEqual(send);
    // A draft without a recipient still reaches the person, who completes it before sending.
    const unaddressed = { ...send, mail: { ...draft, to: [] } };
    expect(yield* run(unaddressed, "read")).toEqual(unaddressed);
    for (const [reply, mail] of [
      [open, undefined],
      [send, undefined],
      [send, "offer"],
      [open, "read"],
      [{ action: "agent", answer: "", subject: "" }, "read"],
      [{ action: "send", answer: "", subject: "" }, "read"],
      [{ ...send, mail: { ...draft, to: ["Alex <alex@example.com>"] } }, "read"],
      [{ ...send, mail: { ...draft, thread: "../x" } }, "read"],
    ] as const) {
      expect((yield* Effect.flip(run(reply, mail))).reason).toBe("failed");
    }
    const disconnected = handler({}, () =>
      Effect.fail(new TextGenerationError({ operation: "assistantMail", detail: "private" })),
    );
    expect((yield* Effect.flip(disconnected({ ...input, mail: "read" }))).reason).toBe("mail");
  }),
);

describe("sending reviewed mail", () => {
  const request: AssistantSendMailRequest = {
    instanceId,
    model: input.model,
    key: "draft-0001",
    mail: draft,
  };

  it.effect("checks the account and never sends from one that cannot", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(sender()(request))).reason).toBe("unavailable");
      const send = sender(() => Effect.die("unexpected send"));
      expect((yield* Effect.flip(send({ ...request, model: "custom" }))).reason).toBe(
        "unavailable",
      );
      const disconnected = sender(() =>
        Effect.fail(new TextGenerationError({ operation: "assistantMail", detail: "private" })),
      );
      expect((yield* Effect.flip(disconnected(request))).reason).toBe("mail");
    }),
  );

  it.effect("sends a draft once when its card retries, even after the caller went away", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const sent: AssistantSendMailRequest[] = [];
      const send = sender((mail) =>
        Effect.sync(() => sent.push(mail)).pipe(
          Effect.andThen(Deferred.succeed(started, undefined)),
          Effect.andThen(Deferred.await(release)),
          Effect.as({ url: "https://mail.google.com/mail/u/0/#sent/1" }),
        ),
      );
      const dropped = yield* Effect.forkChild(send(request));
      yield* Deferred.await(started);
      yield* Fiber.interrupt(dropped);
      const retry = yield* Effect.forkChild(send(request));
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(retry)).toEqual({ url: "https://mail.google.com/mail/u/0/#sent/1" });
      yield* send(request);
      expect(sent).toEqual([request]);
      // Another draft, or the same key with a different email, is a separate send.
      yield* send({ ...request, key: "draft-0002" });
      yield* send({ ...request, mail: { ...draft, body: "See you at 4." } });
      expect(sent).toHaveLength(3);
    }),
  );

  it.effect("forgets a failed send so the person can try it again", () =>
    Effect.gen(function* () {
      let attempts = 0;
      const send = sender(() => {
        attempts += 1;
        return attempts === 1
          ? Effect.fail(new TextGenerationError({ operation: "sendAssistantMail", detail: "x" }))
          : Effect.succeed({ url: "" });
      });
      expect((yield* Effect.flip(send(request))).reason).toBe("failed");
      expect(yield* send(request)).toEqual({ url: "" });
      expect(attempts).toBe(2);
    }),
  );
});
