import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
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
  } = {},
) =>
  AssistantTaskService.layer.pipe(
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
});
