import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId, TextGenerationError, ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as AssistantTaskService from "./AssistantTaskService.ts";
import * as RemindersHelper from "./RemindersHelper.ts";

interface FakeReminder {
  readonly title: string;
  readonly notes: string;
  readonly completed: boolean;
  readonly completionDate?: string;
}

/** Apple Reminders in memory, answering the helper's sync requests. */
const makeFakeReminders = Effect.gen(function* () {
  const reminders = yield* Ref.make(new Map<string, FakeReminder>());
  const created = yield* Ref.make(0);
  const requests = yield* Ref.make<ReadonlyArray<RemindersHelper.RemindersHelperSyncRequest>>([]);
  const sync = (request: RemindersHelper.RemindersHelperSyncRequest) =>
    Effect.gen(function* () {
      yield* Ref.update(requests, (all) => [...all, request]);
      const store = new Map(yield* Ref.get(reminders));
      let count = yield* Ref.get(created);
      const items = request.reads.map(({ taskId, reminderId }) => {
        const reminder = store.get(reminderId);
        return reminder === undefined
          ? { taskId, exists: false }
          : { taskId, exists: true, reminderId, ...reminder };
      });
      const written = request.upserts.map((upsert) => {
        if (upsert.reminderId !== null && !store.has(upsert.reminderId)) {
          return { taskId: upsert.taskId, missing: true };
        }
        const reminderId = upsert.reminderId ?? `r${++count}`;
        store.set(reminderId, {
          title: upsert.title,
          notes: upsert.notes,
          completed: upsert.completed,
        });
        return { taskId: upsert.taskId, reminderId };
      });
      for (const reminderId of request.deletes) store.delete(reminderId);
      yield* Ref.set(reminders, store);
      yield* Ref.set(created, count);
      return {
        ok: true,
        authorization: "fullAccess",
        items,
        written,
        deleted: request.deletes,
      };
    });
  const layer = Layer.succeed(
    RemindersHelper.RemindersHelper,
    RemindersHelper.RemindersHelper.of({
      status: Effect.succeed("fullAccess"),
      requestAccess: Effect.succeed("fullAccess"),
      sync,
    }),
  );
  return { reminders, requests, layer };
});

const serviceLayer = (
  helper: Layer.Layer<RemindersHelper.RemindersHelper>,
  options: {
    readonly baseDir?: string;
    readonly platform?: NodeJS.Platform;
    readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
    readonly textGeneration?: Layer.Layer<TextGeneration.TextGeneration>;
  } = {},
) => {
  const withTextGen = options.textGeneration
    ? AssistantTaskService.layer.pipe(Layer.provide(options.textGeneration))
    : AssistantTaskService.layer;
  return withTextGen.pipe(
    Layer.provide(helper),
    Layer.provide(
      ServerConfig.layerTest(
        process.cwd(),
        options.baseDir ?? { prefix: "t3-assistant-tasks-test-" },
      ),
    ),
    Layer.provideMerge(ServerSettings.layerTest(options.settings)),
    Layer.provide(Layer.succeed(HostProcess.Platform, options.platform ?? "darwin")),
    Layer.provide(Layer.succeed(HostProcess.Environment, { AGENTDOCK_REMINDERS_SYNC: "1" })),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
};

describe("AssistantTaskService", () => {
  it.effect("matches saved steps by id or text and keeps their done state", () =>
    Effect.gen(function* () {
      const fake = yield* makeFakeReminders;
      yield* Effect.gen(function* () {
        const tasks = yield* AssistantTaskService.AssistantTaskService;
        const first = yield* tasks.save({
          title: "Renew passport",
          description: " The passport expires in March. ",
          steps: [{ text: "Book appointment", date: "2026-12-20" }, { text: "Bring photos" }],
          updates: [{ kind: "mail", text: "The embassy replied", source: "Embassy" }],
        });
        assert.strictEqual(first.status, "suggested");
        assert.strictEqual(first.description, "The passport expires in March.");
        const [booking, photos] = first.steps;
        yield* tasks.update({ id: first.id, step: { id: photos!.id, done: true } });

        const second = yield* tasks.save({
          id: first.id,
          title: "Renew passport",
          description: "The passport expires in March.",
          steps: [
            { id: booking!.id, text: "Book an appointment online", date: "2026-12-21" },
            { text: "bring  Photos" },
            { text: "Pay the fee", done: true },
          ],
        });
        assert.deepStrictEqual(
          second.steps.map((step) => [step.id === booking!.id, step.id === photos!.id, step.done]),
          [
            [true, false, false],
            [false, true, true],
            [false, false, true],
          ],
        );
        assert.deepStrictEqual(second.updates, first.updates);
        assert.strictEqual(second.noticedAt, first.noticedAt);

        const refused = yield* tasks
          .save({ id: first.id, title: "x", description: "", dueAt: "next week" })
          .pipe(Effect.flip);
        assert.strictEqual(refused.message, "Use YYYY-MM-DD or an ISO date-time for `dueAt`.");
      }).pipe(Effect.provide(serviceLayer(fake.layer)));
    }),
  );

  it.effect("sets completedAt when a task is done and clears it when reopened", () =>
    Effect.gen(function* () {
      const fake = yield* makeFakeReminders;
      yield* Effect.gen(function* () {
        const tasks = yield* AssistantTaskService.AssistantTaskService;
        const { task } = yield* tasks.create({
          title: "Call the bank",
          summary: "Check wire transfer limit",
          description: "Ask about international transfer.",
          steps: [{ text: "Confirm SWIFT code", date: "2026-12-20" }],
          sourceMessageId: "msg-42",
        });
        assert.strictEqual(task.status, "suggested");
        assert.strictEqual(task.summary, "Check wire transfer limit");
        assert.strictEqual(task.sourceMessageId, "msg-42");
        assert.strictEqual(task.steps.length, 1);
        assert.strictEqual(task.steps[0]?.text, "Confirm SWIFT code");
        assert.strictEqual(task.steps[0]?.done, false);
        const badDate = yield* tasks
          .create({ title: "Bad date", steps: [{ text: "Step", date: "tomorrow" }] })
          .pipe(Effect.flip);
        assert.strictEqual(
          badDate.message,
          "Use YYYY-MM-DD or an ISO date-time for a step `date`.",
        );
        const done = (yield* tasks.update({ id: task.id, status: "done" })).task;
        assert.isDefined(done.completedAt);
        const reopened = (yield* tasks.update({
          id: task.id,
          status: "started",
          threadId: ThreadId.make("thread:bank"),
        })).task;
        assert.isUndefined(reopened.completedAt);
        assert.strictEqual(reopened.threadId, "thread:bank");
        const missing = yield* tasks
          .update({ id: task.id, step: { id: "nope", done: true } })
          .pipe(Effect.flip);
        assert.strictEqual(missing.message, "The task has no step with this id.");
      }).pipe(Effect.provide(serviceLayer(fake.layer)));
    }),
  );

  it.effect("keeps tasks in its file across restarts", () =>
    Effect.gen(function* () {
      const fake = yield* makeFakeReminders;
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "t3-assistant-tasks-restart-" }),
      );
      const saved = yield* AssistantTaskService.AssistantTaskService.pipe(
        Effect.flatMap((tasks) =>
          tasks.save({
            title: "Renew passport",
            description: "Before March.",
            steps: [{ text: "Book appointment", done: true }],
            resources: [{ kind: "link", title: "Embassy", url: "https://example.com" }],
          }),
        ),
        Effect.provide(serviceLayer(fake.layer, { baseDir })),
      );
      const reloaded = yield* AssistantTaskService.AssistantTaskService.pipe(
        Effect.flatMap((tasks) => tasks.list),
        Effect.provide(serviceLayer(fake.layer, { baseDir })),
      );
      assert.deepStrictEqual(reloaded.tasks, [saved]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("mirrors tasks to Reminders and applies what the user did there", () =>
    Effect.gen(function* () {
      const fake = yield* makeFakeReminders;
      yield* Effect.gen(function* () {
        const tasks = yield* AssistantTaskService.AssistantTaskService;
        const task = yield* tasks.save({
          title: "Renew passport",
          description: "Before March.",
          steps: [{ text: "Book appointment" }],
        });

        const created = yield* tasks.syncReminders;
        assert.strictEqual(created.reminders.status, "ok");
        assert.strictEqual(created.tasks[0]?.reminder?.reminderId, "r1");
        assert.include((yield* Ref.get(fake.reminders)).get("r1")?.notes, "☐ Book appointment");

        yield* Ref.update(fake.reminders, (reminders) => {
          const reminder = reminders.get("r1")!;
          return new Map(reminders).set("r1", {
            ...reminder,
            notes: reminder.notes.replace("☐", "☑"),
            completed: true,
            completionDate: "2026-12-14T10:00:00+09:00",
          });
        });
        const completed = (yield* tasks.syncReminders).tasks[0];
        assert.strictEqual(completed?.status, "done");
        assert.strictEqual(completed?.completedAt, "2026-12-14T01:00:00.000Z");
        assert.isTrue(completed?.steps[0]?.done);

        yield* Ref.set(fake.reminders, new Map());
        const unlinked = (yield* tasks.syncReminders).tasks[0];
        assert.isUndefined(unlinked?.reminder);
        yield* tasks.update({ id: task.id, status: "started" });
        const requestsBefore = (yield* Ref.get(fake.requests)).length;
        yield* tasks.syncReminders;
        assert.strictEqual((yield* Ref.get(fake.requests)).length, requestsBefore);
        assert.strictEqual((yield* Ref.get(fake.reminders)).size, 0);

        const second = yield* tasks.save({ title: "Pay rent", description: "" });
        yield* tasks.syncReminders;
        yield* tasks.delete({ id: second.id, deleteReminder: true });
        yield* tasks.syncReminders;
        assert.strictEqual((yield* Ref.get(fake.reminders)).size, 0);
      }).pipe(Effect.provide(serviceLayer(fake.layer)));
    }),
  );

  it.effect("reports Reminders as unavailable off a Mac or with the Assistant off", () =>
    Effect.gen(function* () {
      const fake = yield* makeFakeReminders;
      yield* Effect.gen(function* () {
        const tasks = yield* AssistantTaskService.AssistantTaskService;
        yield* tasks.save({ title: "Renew passport", description: "" });
        const result = yield* tasks.syncReminders;
        assert.strictEqual(result.reminders.status, "unavailable");
      }).pipe(Effect.provide(serviceLayer(fake.layer, { platform: "linux" })));

      yield* Effect.gen(function* () {
        const tasks = yield* AssistantTaskService.AssistantTaskService;
        const settings = yield* ServerSettings.ServerSettingsService;
        assert.strictEqual((yield* tasks.syncReminders).reminders.status, "unavailable");
        yield* settings.updateSettings({ assistantEnabled: true });
        assert.strictEqual((yield* tasks.syncReminders).reminders.status, "pending");
      }).pipe(Effect.provide(serviceLayer(fake.layer, { settings: { assistantEnabled: false } })));
      assert.deepStrictEqual(yield* Ref.get(fake.requests), []);
    }),
  );

  it.effect(
    "suggests short core-action titles via TextGeneration with caching and heuristic fallback",
    () =>
      Effect.gen(function* () {
        const fake = yield* makeFakeReminders;
        const calls = yield* Ref.make<ReadonlyArray<string>>([]);
        const unsupported = () =>
          Effect.fail(new TextGenerationError({ operation: "test", detail: "unused" }));
        const fakeTextGeneration = Layer.succeed(
          TextGeneration.TextGeneration,
          TextGeneration.TextGeneration.of({
            generateCommitMessage: unsupported,
            generatePrContent: unsupported,
            generateBranchName: unsupported,
            generateReviewGuide: unsupported,
            generateTranscriptionPostProcessing: unsupported,
            generateThreadTitle: (input) =>
              Effect.gen(function* () {
                yield* Ref.update(calls, (all) => [...all, input.message]);
                if (input.message.includes("Nano-Micro Letters")) {
                  return { title: '"NML 리비전 계획."' };
                }
                if (input.message.includes("failing")) {
                  return yield* new TextGenerationError({
                    operation: "generateThreadTitle",
                    detail: "upstream failed",
                  });
                }
                if (input.message.includes("fragmented")) {
                  return { title: "저장하기 전에 이름을 직접 고칠 수" };
                }
                return { title: "노출도 명단 제출" };
              }),
          }),
        );

        yield* Effect.gen(function* () {
          const tasks = yield* AssistantTaskService.AssistantTaskService;
          const first = yield* tasks.suggestTitles({
            items: [
              { id: "short", title: "노출도 명단 제출" },
              {
                id: "nml",
                title: "Plan the Nano-Micro Letters revision toward your Dec 31 target",
                description: "Assign reviewer responses to lab members.",
              },
              {
                id: "fail",
                title: "Please remember to send the failing draft before Friday 5pm.",
              },
              {
                id: "fragmented",
                title: "월요일까지 학부사무실에 노출도 평가 대상 명단 제출하기",
                description: "fragmented model output test",
              },
            ],
          });
          assert.deepStrictEqual(first.titles, {
            short: "노출도 명단 제출",
            nml: "NML 리비전 계획",
            fail: "Send failing draft",
            fragmented: "노출도 평가 명단 제출",
          });
          // Already-short item did not call TextGeneration.
          assert.strictEqual((yield* Ref.get(calls)).length, 3);

          // Second call hits the cache for "nml" without re-invoking TextGeneration.
          const cached = yield* tasks.suggestTitles({
            items: [
              {
                id: "nml-again",
                title: "Plan the Nano-Micro Letters revision toward your Dec 31 target",
                description: "Assign reviewer responses to lab members.",
              },
            ],
          });
          assert.strictEqual(cached.titles["nml-again"], "NML 리비전 계획");
          assert.strictEqual((yield* Ref.get(calls)).length, 3);
        }).pipe(Effect.provide(serviceLayer(fake.layer, { textGeneration: fakeTextGeneration })));

        // Without TextGeneration wired, heuristic shortening still returns crisp titles.
        yield* Effect.gen(function* () {
          const tasks = yield* AssistantTaskService.AssistantTaskService;
          const fallbackOnly = yield* tasks.suggestTitles({
            items: [
              {
                id: "ko",
                title: "월요일까지 학부사무실에 노출도 평가 대상 명단 제출하기",
              },
            ],
          });
          assert.strictEqual(fallbackOnly.titles.ko, "노출도 평가 명단 제출");
        }).pipe(Effect.provide(serviceLayer(fake.layer)));
      }),
  );

  it.effect(
    "streams pending model picks, accepts only the first answer, and cleans up on cancel or interrupt",
    () =>
      Effect.gen(function* () {
        const fake = yield* makeFakeReminders;
        yield* Effect.gen(function* () {
          const tasks = yield* AssistantTaskService.AssistantTaskService;
          const threadId = ThreadId.make("thread:assistant");

          // Start a pick request in a background fiber and await its publication on subscribe.
          const sub = tasks.subscribe().pipe(
            Stream.filter((snapshot) => (snapshot.pendingModelPicks?.length ?? 0) === 1),
            Stream.runHead,
          );
          const pickFiber = yield* Effect.forkChild(
            tasks.requestModelPick({
              threadId,
              summary: "Build inline model picker",
              recommended: {
                providerInstanceId: ProviderInstanceId.make("antigravity"),
                model: "gemini-4-neon",
                options: [{ id: "thought_level", value: "xhigh" }],
              },
            }),
          );
          const firstSnapshot = yield* sub;
          if (firstSnapshot._tag !== "Some") {
            assert.fail("Expected pendingModelPicks snapshot");
          }
          const pending = firstSnapshot.value.pendingModelPicks?.[0];
          assert.isDefined(pending);
          assert.strictEqual(pending.summary, "Build inline model picker");

          // Phone answers first; desktop racing right behind loses cleanly.
          const [firstAnswer, secondAnswer] = yield* Effect.all([
            tasks.answerModelPick({
              id: pending.id,
              decision: {
                type: "pick",
                providerInstanceId: ProviderInstanceId.make("antigravity"),
                model: "gemini-4-neon",
                options: [{ id: "thought_level", value: "xhigh" }],
              },
            }),
            tasks.answerModelPick({
              id: pending.id,
              decision: {
                type: "pick",
                providerInstanceId: ProviderInstanceId.make("claudeAgent"),
                model: "claude-opus-5-5",
                options: [{ id: "effort", value: "high" }],
              },
            }),
          ]);
          assert.strictEqual(firstAnswer.accepted, true);
          assert.strictEqual(secondAnswer.accepted, false);

          const outcome = yield* Fiber.join(pickFiber);
          assert.deepStrictEqual(outcome, {
            status: "picked",
            target: {
              providerInstanceId: ProviderInstanceId.make("antigravity"),
              model: "gemini-4-neon",
              options: { thought_level: "xhigh" },
            },
          });
          assert.deepStrictEqual((yield* tasks.list).pendingModelPicks, []);

          // Interrupting a waiting model pick clears it so no ghost card stays behind.
          const waitSecond = tasks.subscribe().pipe(
            Stream.filter((snapshot) => (snapshot.pendingModelPicks?.length ?? 0) === 1),
            Stream.runHead,
          );
          const interruptFiber = yield* Effect.forkChild(
            tasks.requestModelPick({ threadId, summary: "Interrupted delegation" }),
          );
          const secondSnapshot = yield* waitSecond;
          assert.strictEqual(secondSnapshot._tag, "Some");
          yield* Fiber.interrupt(interruptFiber);
          assert.deepStrictEqual((yield* tasks.list).pendingModelPicks, []);
        }).pipe(Effect.provide(serviceLayer(fake.layer)));
      }),
  );
});
