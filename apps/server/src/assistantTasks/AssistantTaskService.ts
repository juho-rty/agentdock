import {
  AssistantModelPickId,
  AssistantTask,
  AssistantTaskError,
  AssistantTaskId,
  ForwardCompatibleArray,
  type AssistantModelPickAnswerInput,
  type AssistantModelPickAnswerResult,
  type AssistantModelPickRecommended,
  type AssistantModelPickRequest,
  type AssistantRemindersSyncState,
  type AssistantRemindersSyncStatus,
  type AssistantTaskCreateInput,
  type AssistantTaskDeleteInput,
  type AssistantTaskDeleteResult,
  type AssistantTaskListResult,
  type AssistantTaskMutationResult,
  type AssistantTaskPriority,
  type AssistantTaskResource,
  type AssistantTaskResourceKind,
  type AssistantTaskStatus,
  type AssistantTaskStep,
  type AssistantTaskSuggestTitlesInput,
  type AssistantTaskSuggestTitlesResult,
  type AssistantTaskUpdate,
  type AssistantTaskUpdateInput,
  type AssistantTaskUpdateKind,
  type EnvironmentId,
  type ProjectId,
  type ProviderInstanceId,
  type ProviderOptionSelection,
  type ThreadId,
} from "@t3tools/contracts";
import {
  assistantTaskTitleCacheKey,
  isCompleteAssistantTaskTitle,
  sanitizeGeneratedAssistantTaskTitle,
  shortenAssistantTaskTitle,
  shouldRefineAssistantTaskTitle,
} from "@t3tools/shared/assistantTaskDraft";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as RemindersHelper from "./RemindersHelper.ts";
import {
  applyTaskPatch,
  planRemindersSync,
  REMINDERS_LIST_NAME,
  type ReminderRecord,
  type ReminderSnapshot,
  type ReminderWrite,
  type RemindersSyncPlan,
} from "./remindersSync.ts";

const STORE_FILE = "assistant-tasks.json";
const SYNC_DEBOUNCE = "2 seconds";
const SYNC_INTERVAL = "3 minutes";
const MODEL_PICK_TIMEOUT = "10 minutes";
const TITLE_SUGGEST_TIMEOUT = "6 seconds";
const MAX_SUGGEST_TITLE_ITEMS = 12;
const MAX_SUGGEST_TITLE_CACHE_ENTRIES = 200;
const ASSISTANT_TASK_TITLE_INSTRUCTIONS = [
  "Turn the task into a crisp, complete to-do title naming only the core action.",
  "Use the same language as the input (Korean when input is Korean, English when English).",
  "Length: 2 to 6 words in English, or at most 20 characters in Korean.",
  "Write a natural standalone noun phrase or to-do item (e.g. '노출도 명단 제출', '김진 교수님 방문 준비', 'NML 리비전 계획', 'Submit exposure list').",
  "Never output a truncated sentence fragment, connective ending (~하고, ~하며), dangling Korean particle (~는, ~의, ~을, ~를, ~에), or dangling bound noun (~수, ~것).",
  "Never include dates, deadlines, filler, politeness, quotes, or explanations. Output only the short title.",
].join(" ");
/** Forces Reminders sync on (1) or off (0), such as for a dev server or the background service. */
const SYNC_OVERRIDE_ENV = "AGENTDOCK_REMINDERS_SYNC";

const SETTINGS_PATH = `System Settings → Privacy & Security → Reminders on this Mac`;
const PENDING_MESSAGE = `Allow "AgentDock Reminders" when macOS asks, or in ${SETTINGS_PATH}.`;
const DENIED_MESSAGE = `Turn on "AgentDock Reminders" in ${SETTINGS_PATH}.`;
const SYNC_FAILED_MESSAGE = "Apple Reminders sync failed. AgentDock will try again.";
const ASSISTANT_OFF_MESSAGE = "Turn on the Assistant on this Mac to sync with Apple Reminders.";

const ReminderRecordSchema = Schema.Struct({
  reminderId: Schema.String,
  title: Schema.String,
  notes: Schema.String,
  due: Schema.NullOr(Schema.String),
  completed: Schema.Boolean,
  steps: Schema.Array(
    Schema.Struct({ id: Schema.String, line: Schema.String, done: Schema.Boolean }),
  ),
});

const StoreFile = Schema.Struct({
  version: Schema.Literal(1),
  tasks: ForwardCompatibleArray(AssistantTask),
  /** Sync bookkeeping that clients never see. */
  reminders: Schema.Struct({
    /** What was last written to each task's reminder: the base two-way changes are measured from. */
    written: Schema.Record(Schema.String, ReminderRecordSchema),
    /** Tasks whose reminder the user deleted. They never get another. */
    unlinked: Schema.Array(Schema.String),
    /** Reminders of tasks deleted with `deleteReminder`, removed on the next sync. */
    pendingDeletes: Schema.Array(Schema.String),
  }),
});
type StoreFile = typeof StoreFile.Type;

const decodeStore = Schema.decodeUnknownEffect(Schema.fromJsonString(StoreFile));
const encodeStore = Schema.encodeEffect(fromJsonStringPretty(StoreFile));

const EMPTY_STORE: StoreFile = {
  version: 1,
  tasks: [],
  reminders: { written: {}, unlinked: [], pendingDeletes: [] },
};

/** The Assistant's upsert through `assistant_task_save`. Lists replace the saved ones when given. */
export interface AssistantTaskSaveInput {
  readonly id?: AssistantTaskId | undefined;
  readonly title: string;
  readonly summary?: string | undefined;
  readonly description: string;
  readonly noticedAt?: string | undefined;
  readonly dueAt?: string | undefined;
  readonly status?: "suggested" | "started" | "dismissed" | undefined;
  readonly priority?: AssistantTaskPriority | undefined;
  readonly steps?:
    | ReadonlyArray<{
        readonly id?: string | undefined;
        readonly text: string;
        readonly done?: boolean | undefined;
        readonly date?: string | undefined;
      }>
    | undefined;
  readonly updates?:
    | ReadonlyArray<{
        readonly kind: AssistantTaskUpdateKind;
        readonly text: string;
        readonly source?: string | undefined;
        readonly at?: string | undefined;
      }>
    | undefined;
  readonly resources?:
    | ReadonlyArray<{
        readonly kind: AssistantTaskResourceKind;
        readonly title: string;
        readonly url?: string | undefined;
        readonly path?: string | undefined;
        readonly threadId?: ThreadId | undefined;
        readonly projectId?: ProjectId | undefined;
      }>
    | undefined;
  readonly prompt?: string | undefined;
}

export interface DueReminder {
  readonly title: string;
  readonly list: string;
  readonly due?: string | undefined;
  readonly notes?: string | undefined;
}

export interface AssistantModelPickPromptInput {
  readonly threadId: ThreadId;
  readonly summary: string;
  readonly recommended?: AssistantModelPickRecommended | undefined;
  readonly targetEnvironmentId?: EnvironmentId | undefined;
  readonly projectId?: ProjectId | undefined;
}

export type AssistantModelPickOutcome =
  | {
      readonly status: "picked";
      readonly target: {
        readonly providerInstanceId: ProviderInstanceId;
        readonly model: string;
        readonly options?: Readonly<Record<string, string | boolean>> | undefined;
      };
    }
  | { readonly status: "cancelled" }
  | { readonly status: "timed_out" };

export class AssistantTaskService extends Context.Service<
  AssistantTaskService,
  {
    readonly list: Effect.Effect<AssistantTaskListResult>;
    /** The full list now and after every change. */
    readonly subscribe: () => Stream.Stream<AssistantTaskListResult>;
    readonly create: (
      input: AssistantTaskCreateInput,
    ) => Effect.Effect<AssistantTaskMutationResult, AssistantTaskError>;
    readonly update: (
      input: AssistantTaskUpdateInput,
    ) => Effect.Effect<AssistantTaskMutationResult, AssistantTaskError>;
    readonly delete: (
      input: AssistantTaskDeleteInput,
    ) => Effect.Effect<AssistantTaskDeleteResult, AssistantTaskError>;
    readonly save: (
      input: AssistantTaskSaveInput,
    ) => Effect.Effect<AssistantTask, AssistantTaskError>;
    /** Syncs with Apple Reminders now, asking macOS for access if it never asked. */
    readonly syncReminders: Effect.Effect<AssistantTaskListResult>;
    /** The user's own incomplete reminders due within `days` or overdue, outside the AgentDock list. */
    readonly remindersDue: (days: number) => Effect.Effect<{
      readonly reminders: ReadonlyArray<DueReminder>;
      readonly sync: AssistantRemindersSyncState;
    }>;
    /** Generates short core-action to-do titles using the server's lightweight text generator, falling back to heuristics. */
    readonly suggestTitles: (
      input: AssistantTaskSuggestTitlesInput,
    ) => Effect.Effect<AssistantTaskSuggestTitlesResult>;
    /** Shows an inline model/effort picker card across connected clients and waits for the first answer. */
    readonly requestModelPick: (
      input: AssistantModelPickPromptInput,
    ) => Effect.Effect<AssistantModelPickOutcome>;
    /** Resolves a pending inline model/effort picker card; first answer wins atomically. */
    readonly answerModelPick: (
      input: AssistantModelPickAnswerInput,
    ) => Effect.Effect<AssistantModelPickAnswerResult>;
  }
>()("t3/assistantTasks/AssistantTaskService") {}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T/;
const isoInstant = (value: string) =>
  DATE_TIME.test(value)
    ? Option.getOrUndefined(Option.map(DateTime.make(value), DateTime.formatIso))
    : undefined;
const isDateOrDateTime = (value: string) =>
  DATE_ONLY.test(value) || isoInstant(value) !== undefined;
const sameText = (left: string, right: string) =>
  left.replace(/\s+/g, " ").trim().toLowerCase() ===
  right.replace(/\s+/g, " ").trim().toLowerCase();

const withStatus = (
  task: AssistantTask,
  status: AssistantTaskStatus,
  now: string,
): AssistantTask => {
  if (status === task.status) return task;
  const { completedAt: _completedAt, ...rest } = task;
  return status === "done" ? { ...rest, status, completedAt: now } : { ...rest, status };
};

const replaceTask = (store: StoreFile, task: AssistantTask): StoreFile => ({
  ...store,
  tasks: store.tasks.map((candidate) => (candidate.id === task.id ? task : candidate)),
});

const withLink = (task: AssistantTask, reminderId: string, now: string): AssistantTask => ({
  ...task,
  reminder: { reminderId, syncedAt: now },
});

const withoutLink = (task: AssistantTask): AssistantTask => {
  const { reminder: _reminder, ...rest } = task;
  return rest;
};

const withoutRecord = (written: StoreFile["reminders"]["written"], taskId: string) =>
  Object.fromEntries(Object.entries(written).filter(([id]) => id !== taskId));

/** Stores the reminders the helper saved, and unlinks tasks whose reminder vanished meanwhile. */
const applyWritten = (
  store: StoreFile,
  writes: ReadonlyArray<ReminderWrite>,
  written: ReadonlyArray<{
    readonly taskId: string;
    readonly reminderId?: string | undefined;
    readonly missing?: boolean | undefined;
  }>,
  now: string,
): StoreFile => {
  let next = store;
  for (const result of written) {
    const write = writes.find((candidate) => candidate.taskId === result.taskId);
    const task = next.tasks.find((candidate) => candidate.id === result.taskId);
    if (write === undefined || task === undefined) continue;
    if (result.reminderId !== undefined) {
      const reminderId = result.reminderId;
      next = {
        ...replaceTask(next, withLink(task, reminderId, now)),
        reminders: {
          ...next.reminders,
          written: { ...next.reminders.written, [task.id]: { reminderId, ...write.content } },
        },
      };
    } else if (result.missing === true) {
      next = unlink(next, task);
    }
  }
  return next;
};

const unlink = (store: StoreFile, task: AssistantTask): StoreFile => ({
  ...replaceTask(store, withoutLink(task)),
  reminders: {
    ...store.reminders,
    written: withoutRecord(store.reminders.written, task.id),
    unlinked: store.reminders.unlinked.includes(task.id)
      ? store.reminders.unlinked
      : [...store.reminders.unlinked, task.id],
  },
});

const applyPlan = (store: StoreFile, plan: RemindersSyncPlan, now: string): StoreFile => {
  let next = store;
  for (const patch of plan.patches) {
    const task = next.tasks.find((candidate) => candidate.id === patch.taskId);
    if (task === undefined) continue;
    if (patch.unlink === true) {
      next = unlink(next, task);
      continue;
    }
    const patched = applyTaskPatch(task, patch);
    const changed = patch.status !== undefined || patch.steps !== undefined;
    next = replaceTask(next, {
      ...patched,
      ...(patch.reminderId === undefined
        ? {}
        : { reminder: { reminderId: patch.reminderId, syncedAt: now } }),
      ...(changed ? { updatedAt: now } : {}),
    });
  }
  for (const { taskId, ...record } of plan.records) {
    const task = next.tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined) continue;
    next = {
      ...replaceTask(next, withLink(task, record.reminderId, now)),
      reminders: { ...next.reminders, written: { ...next.reminders.written, [taskId]: record } },
    };
  }
  return next;
};

const toUpsert = (write: ReminderWrite) => ({
  taskId: write.taskId,
  reminderId: write.reminderId,
  title: write.content.title,
  notes: write.content.notes,
  due: write.content.due,
  completed: write.content.completed,
});

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const helper = yield* RemindersHelper.RemindersHelper;
  const maybeTextGeneration = yield* Effect.serviceOption(TextGeneration.TextGeneration);
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const scope = yield* Effect.scope;

  const storePath = path.join(config.stateDir, STORE_FILE);
  const exists = yield* fs.exists(storePath).pipe(Effect.orElseSucceed(() => false));
  const initialText = exists
    ? yield* fs.readFileString(storePath).pipe(Effect.orElseSucceed(() => ""))
    : "";
  const initialStore = exists
    ? yield* decodeStore(initialText).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("The Assistant's task file is unreadable; starting empty.", {
            cause,
          }).pipe(
            // Kept for recovery by hand instead of being overwritten by the next save.
            Effect.andThen(fs.rename(storePath, `${storePath}.unreadable`).pipe(Effect.ignore)),
            Effect.as(EMPTY_STORE),
          ),
        ),
      )
    : EMPTY_STORE;

  const store = yield* Ref.make(initialStore);
  /** The file's text as last read or written, so a change that alters nothing skips the write. */
  const storeText = yield* Ref.make(initialText);
  const writeLock = yield* Semaphore.make(1);
  const syncLock = yield* Semaphore.make(1);
  const changes = yield* PubSub.sliding<void>(1);
  const syncRequests = yield* Queue.sliding<void>(1);
  const pendingModelPicks = yield* Ref.make(
    new Map<
      AssistantModelPickId,
      {
        readonly request: AssistantModelPickRequest;
        readonly deferred: Deferred.Deferred<AssistantModelPickOutcome>;
      }
    >(),
  );
  const titleSuggestionCache = new Map<string, string>();

  const rememberSuggestedTitle = (key: string, value: string) => {
    titleSuggestionCache.delete(key);
    titleSuggestionCache.set(key, value);
    if (titleSuggestionCache.size > MAX_SUGGEST_TITLE_CACHE_ENTRIES) {
      const oldestKey = titleSuggestionCache.keys().next().value;
      if (oldestKey !== undefined) titleSuggestionCache.delete(oldestKey);
    }
  };

  // The installed desktop app has a bootstrap token and no dev server URL.
  const installedApp =
    config.mode === "desktop" &&
    config.desktopBootstrapToken !== undefined &&
    config.devUrl === undefined;
  const override = environment[SYNC_OVERRIDE_ENV];
  const fixedReason =
    platform !== "darwin"
      ? "Apple Reminders sync needs the Assistant to run on a Mac."
      : override === "0"
        ? "Apple Reminders sync is turned off on this server."
        : override !== "1" && !installedApp
          ? "Apple Reminders sync runs only in the installed AgentDock app."
          : undefined;

  const syncState = yield* Ref.make<AssistantRemindersSyncState>({
    status: fixedReason === undefined ? "pending" : "unavailable",
    listName: REMINDERS_LIST_NAME,
    ...(fixedReason === undefined ? {} : { message: fixedReason }),
  });
  /** "running" while the macOS prompt may be up; the helper is busy until it is answered. */
  const accessRequest = yield* Ref.make<"never" | "running" | "asked">("never");

  const newId = (bytes: number) => random.randomBytes(bytes).pipe(Effect.map(Hex.encode));

  const list = Effect.all({
    tasks: Ref.get(store),
    reminders: Ref.get(syncState),
    picks: Ref.get(pendingModelPicks),
  }).pipe(
    Effect.map(({ tasks, reminders, picks }) => ({
      tasks: tasks.tasks,
      reminders,
      pendingModelPicks: Array.from(picks.values(), (entry) => entry.request),
    })),
  );

  const subscribe = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(list),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => list)),
        );
      }),
    );

  const requestSync = Queue.offer(syncRequests, undefined).pipe(Effect.asVoid);

  const mutate = <A>(
    change: (
      current: StoreFile,
      now: string,
    ) => Effect.Effect<readonly [StoreFile, A], AssistantTaskError>,
  ) =>
    writeLock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* Ref.get(store);
        const now = DateTime.formatIso(yield* DateTime.now);
        const [next, result] = yield* change(current, now);
        if (next === current) return result;
        const saveFailed = (cause: unknown) =>
          new AssistantTaskError({ message: "The Assistant's tasks could not be saved.", cause });
        const text = yield* encodeStore(next).pipe(Effect.mapError(saveFailed));
        if (text === (yield* Ref.get(storeText))) return result;
        yield* writeFileStringAtomically({ filePath: storePath, contents: `${text}\n` }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.mapError(saveFailed),
        );
        yield* Ref.set(store, next);
        yield* Ref.set(storeText, text);
        yield* PubSub.publish(changes, undefined);
        return result;
      }),
    );

  const findTask = (current: StoreFile, id: AssistantTaskId) => {
    const task = current.tasks.find((candidate) => candidate.id === id);
    return task === undefined
      ? Effect.fail(
          new AssistantTaskError({ message: "No Assistant task has this id.", taskId: id }),
        )
      : Effect.succeed(task);
  };

  const create = Effect.fn("AssistantTaskService.create")(function* (
    input: AssistantTaskCreateInput,
  ) {
    const invalid = [
      input.dueAt !== undefined && !isDateOrDateTime(input.dueAt) && "`dueAt`",
      input.steps?.some((step) => step.date !== undefined && !isDateOrDateTime(step.date)) &&
        "a step `date`",
    ].filter((field) => typeof field === "string");
    if (invalid.length > 0) {
      return yield* new AssistantTaskError({
        message: `Use YYYY-MM-DD or an ISO date-time for ${invalid.join(", ")}.`,
      });
    }
    const id = AssistantTaskId.make(yield* newId(6));
    const task = yield* mutate((current, now) =>
      Effect.gen(function* () {
        const steps: Array<AssistantTaskStep> = [];
        for (const step of input.steps ?? []) {
          steps.push({
            id: yield* newId(4),
            text: step.text,
            done: false,
            ...(step.date === undefined ? {} : { date: step.date }),
          });
        }
        const updates: Array<AssistantTaskUpdate> = [];
        for (const update of input.updates ?? []) {
          updates.push({
            id: yield* newId(4),
            kind: update.kind,
            text: update.text,
            ...(update.source === undefined ? {} : { source: update.source }),
            at: now,
          });
        }
        const created = withStatus(
          {
            id,
            title: input.title,
            ...(input.summary === undefined ? {} : { summary: input.summary }),
            description: input.description?.trim() ?? "",
            status: "suggested",
            ...(input.priority === undefined ? {} : { priority: input.priority }),
            noticedAt: now,
            ...(input.dueAt === undefined ? {} : { dueAt: input.dueAt }),
            steps,
            updates,
            resources: [],
            ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
            ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
            ...(input.sourceMessageId === undefined
              ? {}
              : { sourceMessageId: input.sourceMessageId }),
            createdAt: now,
            updatedAt: now,
          },
          input.status ?? "suggested",
          now,
        );
        return [{ ...current, tasks: [...current.tasks, created] }, created] as const;
      }),
    );
    yield* requestSync;
    return { task };
  });

  const update = Effect.fn("AssistantTaskService.update")(function* (
    input: AssistantTaskUpdateInput,
  ) {
    const task = yield* mutate((current, now) =>
      Effect.gen(function* () {
        let task = yield* findTask(current, input.id);
        if (input.status !== undefined) task = withStatus(task, input.status, now);
        const step = input.step;
        if (step !== undefined) {
          if (!task.steps.some((candidate) => candidate.id === step.id)) {
            return yield* new AssistantTaskError({
              message: "The task has no step with this id.",
              taskId: input.id,
            });
          }
          task = {
            ...task,
            steps: task.steps.map((candidate) =>
              candidate.id === step.id ? { ...candidate, done: step.done } : candidate,
            ),
          };
        }
        if (input.threadId !== undefined) task = { ...task, threadId: input.threadId };
        task = { ...task, updatedAt: now };
        return [replaceTask(current, task), task] as const;
      }),
    );
    yield* requestSync;
    return { task };
  });

  const remove = Effect.fn("AssistantTaskService.delete")(function* (
    input: AssistantTaskDeleteInput,
  ) {
    yield* mutate((current) =>
      Effect.gen(function* () {
        const task = yield* findTask(current, input.id);
        const reminderId =
          task.reminder?.reminderId ?? current.reminders.written[task.id]?.reminderId;
        const deleteReminder = input.deleteReminder && reminderId !== undefined;
        return [
          {
            ...current,
            tasks: current.tasks.filter((candidate) => candidate.id !== task.id),
            reminders: {
              written: withoutRecord(current.reminders.written, task.id),
              unlinked: current.reminders.unlinked.filter((id) => id !== task.id),
              pendingDeletes: deleteReminder
                ? [...current.reminders.pendingDeletes, reminderId]
                : current.reminders.pendingDeletes,
            },
          },
          undefined,
        ] as const;
      }),
    );
    if (input.deleteReminder) yield* requestSync;
    return { id: input.id };
  });

  // Untraced: per-item helpers inside the save span.
  const mergeSteps = Effect.fnUntraced(function* (
    existing: ReadonlyArray<AssistantTaskStep>,
    input: NonNullable<AssistantTaskSaveInput["steps"]>,
  ) {
    const unmatched = [...existing];
    const steps: Array<AssistantTaskStep> = [];
    for (const step of input) {
      let index =
        step.id === undefined ? -1 : unmatched.findIndex((candidate) => candidate.id === step.id);
      if (index === -1)
        index = unmatched.findIndex((candidate) => sameText(candidate.text, step.text));
      const match = index === -1 ? undefined : unmatched.splice(index, 1)[0];
      steps.push({
        id: match?.id ?? (yield* newId(4)),
        text: step.text,
        done: step.done ?? match?.done ?? false,
        ...(step.date === undefined ? {} : { date: step.date }),
      });
    }
    return steps;
  });

  const mergeUpdates = Effect.fnUntraced(function* (
    existing: ReadonlyArray<AssistantTaskUpdate>,
    input: NonNullable<AssistantTaskSaveInput["updates"]>,
    now: string,
  ) {
    const updates: Array<AssistantTaskUpdate> = [];
    for (const update of input) {
      const match = existing.find(
        (candidate) => candidate.kind === update.kind && sameText(candidate.text, update.text),
      );
      updates.push({
        id: match?.id ?? (yield* newId(4)),
        kind: update.kind,
        text: update.text,
        ...(update.source === undefined ? {} : { source: update.source }),
        at: (update.at === undefined ? undefined : isoInstant(update.at)) ?? match?.at ?? now,
      });
    }
    return updates;
  });

  const mergeResources = Effect.fnUntraced(function* (
    existing: ReadonlyArray<AssistantTaskResource>,
    input: NonNullable<AssistantTaskSaveInput["resources"]>,
  ) {
    const key = (resource: (typeof input)[number]) =>
      `${resource.kind}:${resource.url ?? resource.path ?? resource.threadId ?? resource.title}`;
    const resources: Array<AssistantTaskResource> = [];
    for (const resource of input) {
      const match = existing.find((candidate) => key(candidate) === key(resource));
      resources.push({ ...resource, id: match?.id ?? (yield* newId(4)) });
    }
    return resources;
  });

  const save = Effect.fn("AssistantTaskService.save")(function* (input: AssistantTaskSaveInput) {
    const invalid = [
      input.noticedAt !== undefined && isoInstant(input.noticedAt) === undefined && "`noticedAt`",
      input.dueAt !== undefined && !isDateOrDateTime(input.dueAt) && "`dueAt`",
      input.steps?.some((step) => step.date !== undefined && !isDateOrDateTime(step.date)) &&
        "a step `date`",
      input.updates?.some(
        (update) => update.at !== undefined && isoInstant(update.at) === undefined,
      ) && "an update `at`",
    ].filter((field) => typeof field === "string");
    if (invalid.length > 0) {
      return yield* new AssistantTaskError({
        message: `Use YYYY-MM-DD or an ISO date-time for ${invalid.join(", ")}.`,
      });
    }
    const freshId = AssistantTaskId.make(yield* newId(6));
    const task = yield* mutate((current, now) =>
      Effect.gen(function* () {
        const existing = input.id === undefined ? undefined : yield* findTask(current, input.id);
        const noticedAt = input.noticedAt === undefined ? undefined : isoInstant(input.noticedAt);
        const cleanTitle = input.title.trim();
        const resolvedTitle =
          !isCompleteAssistantTaskTitle(cleanTitle) ||
          (/[가-힣]/.test(cleanTitle) && cleanTitle.length > 28)
            ? shortenAssistantTaskTitle(cleanTitle) || cleanTitle
            : cleanTitle;
        let task: AssistantTask = {
          ...(existing ?? {
            id: freshId,
            status: "suggested" as const,
            noticedAt: now,
            createdAt: now,
          }),
          title: resolvedTitle,
          description: input.description.trim(),
          ...(input.summary === undefined ? {} : { summary: input.summary }),
          ...(input.priority === undefined ? {} : { priority: input.priority }),
          ...(noticedAt === undefined ? {} : { noticedAt }),
          ...(input.dueAt === undefined ? {} : { dueAt: input.dueAt }),
          ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
          steps:
            input.steps === undefined
              ? (existing?.steps ?? [])
              : yield* mergeSteps(existing?.steps ?? [], input.steps),
          updates:
            input.updates === undefined
              ? (existing?.updates ?? [])
              : yield* mergeUpdates(existing?.updates ?? [], input.updates, now),
          resources:
            input.resources === undefined
              ? (existing?.resources ?? [])
              : yield* mergeResources(existing?.resources ?? [], input.resources),
          updatedAt: now,
        };
        if (input.status !== undefined) task = withStatus(task, input.status, now);
        return [
          existing === undefined
            ? { ...current, tasks: [...current.tasks, task] }
            : replaceTask(current, task),
          task,
        ] as const;
      }),
    );
    yield* requestSync;
    return task;
  });

  // Untraced: bookkeeping inside the sync and tool spans.
  const setSyncState = Effect.fnUntraced(function* (
    status: AssistantRemindersSyncStatus,
    message?: string,
    syncedAt?: string,
  ) {
    const previous = yield* Ref.get(syncState);
    const lastSyncedAt = syncedAt ?? previous.lastSyncedAt;
    yield* Ref.set(syncState, {
      status,
      listName: REMINDERS_LIST_NAME,
      ...(message === undefined ? {} : { message }),
      ...(lastSyncedAt === undefined ? {} : { lastSyncedAt }),
    });
    // A new lastSyncedAt alone rides along with the next change instead of pushing every few minutes.
    if (previous.status !== status || previous.message !== message) {
      yield* PubSub.publish(changes, undefined);
    }
  });

  const unavailableReason = Effect.gen(function* () {
    if (fixedReason !== undefined) return fixedReason;
    const assistantEnabled = yield* settings.getSettings.pipe(
      Effect.map((current) => current.assistantEnabled),
      Effect.orElseSucceed(() => false),
    );
    return assistantEnabled ? undefined : ASSISTANT_OFF_MESSAGE;
  });

  const helperFailed = {
    RemindersHelperError: (error: RemindersHelper.RemindersHelperError) =>
      Effect.logWarning("Apple Reminders sync failed.", {
        stage: error.stage,
        cause: error.cause,
      }).pipe(Effect.andThen(setSyncState("error", SYNC_FAILED_MESSAGE))),
    RemindersHelperUnavailableError: (error: RemindersHelper.RemindersHelperUnavailableError) =>
      setSyncState("unavailable", error.message),
  };

  // Forked: the prompt can stay up for minutes, and nothing else waits on the answer.
  const askForAccess = Effect.gen(function* () {
    const start = yield* Ref.modify(accessRequest, (state) =>
      state === "running" ? [false, state] : [true, "running" as const],
    );
    if (!start) return;
    yield* setSyncState("pending", PENDING_MESSAGE);
    yield* helper.requestAccess.pipe(
      Effect.flatMap((authorization) =>
        authorization === "fullAccess"
          ? requestSync
          : authorization === "notDetermined"
            ? setSyncState("pending", PENDING_MESSAGE)
            : setSyncState("permission_denied", DENIED_MESSAGE),
      ),
      Effect.catchTags(helperFailed),
      Effect.ensuring(Ref.set(accessRequest, "asked")),
      Effect.forkIn(scope),
    );
  });

  /** Whether the helper may read and write reminders. macOS asks at most once per run unless the user syncs. */
  const authorized = Effect.fnUntraced(function* (
    authorization: string | undefined,
    userAsked: boolean,
  ) {
    if (authorization === "fullAccess") {
      const { status } = yield* Ref.get(syncState);
      if (status !== "ok" && status !== "error") yield* setSyncState("ok");
      return true;
    }
    if (authorization === "notDetermined") {
      if (userAsked || (yield* Ref.get(accessRequest)) === "never") yield* askForAccess;
      else yield* setSyncState("pending", PENDING_MESSAGE);
      return false;
    }
    yield* setSyncState("permission_denied", DENIED_MESSAGE);
    return false;
  });

  const runSync = Effect.fn("AssistantTaskService.syncReminders")(function* (userAsked: boolean) {
    const reason = yield* unavailableReason;
    if (reason !== undefined) return yield* setSyncState("unavailable", reason);
    // Clears the message once the Assistant is back on, even with nothing to sync.
    if ((yield* Ref.get(syncState)).message === ASSISTANT_OFF_MESSAGE)
      yield* setSyncState("pending");
    if ((yield* Ref.get(accessRequest)) === "running") return;
    const before = yield* Ref.get(store);
    const nowBefore = DateTime.formatIso(yield* DateTime.now);
    const reads = before.tasks.flatMap((task) =>
      task.reminder === undefined || task.status === "dismissed"
        ? []
        : [{ taskId: task.id, reminderId: task.reminder.reminderId }],
    );
    // Linked tasks wait for their reads, so this holds only the reminders to create.
    const creations = planRemindersSync({
      tasks: before.tasks,
      records: new Map(),
      snapshots: new Map(),
      deleted: new Set(before.reminders.unlinked),
      now: nowBefore,
    }).writes;
    const deletes = before.reminders.pendingDeletes;
    // Nothing to sync: don't start the helper, or ask for access before there is a task.
    if (reads.length === 0 && creations.length === 0 && deletes.length === 0) return;

    const first = yield* helper.sync({
      reads,
      upserts: creations.map(toUpsert),
      deletes,
      dueWithinDays: 0,
    });
    if (!(yield* authorized(first.authorization, userAsked))) return;
    const writes = yield* mutate((current, now) => {
      const linked = applyWritten(current, creations, first.written ?? [], now);
      const settled: StoreFile = {
        ...linked,
        reminders: {
          ...linked.reminders,
          pendingDeletes: linked.reminders.pendingDeletes.filter(
            (reminderId) => !(first.deleted ?? []).includes(reminderId),
          ),
        },
      };
      const plan = planRemindersSync({
        tasks: settled.tasks,
        records: new Map<string, ReminderRecord>(Object.entries(settled.reminders.written)),
        snapshots: new Map<string, ReminderSnapshot>(
          (first.items ?? []).map(({ taskId, ...snapshot }) => [taskId, snapshot]),
        ),
        deleted: new Set(settled.reminders.unlinked),
        now,
      });
      return Effect.succeed([applyPlan(settled, plan, now), plan.writes] as const);
    });
    let failedWrites = (first.written ?? []).some((result) => result.error !== undefined);
    if (writes.length > 0) {
      const second = yield* helper.sync({
        reads: [],
        upserts: writes.map(toUpsert),
        deletes: [],
        dueWithinDays: 0,
      });
      if (!(yield* authorized(second.authorization, userAsked))) return;
      yield* mutate((current, now) =>
        Effect.succeed([
          applyWritten(current, writes, second.written ?? [], now),
          undefined,
        ] as const),
      );
      failedWrites ||= (second.written ?? []).some((result) => result.error !== undefined);
    }
    const syncedAt = DateTime.formatIso(yield* DateTime.now);
    yield* failedWrites
      ? setSyncState("error", SYNC_FAILED_MESSAGE, syncedAt)
      : setSyncState("ok", undefined, syncedAt);
  });

  // Reminders failures land in the sync state; tasks keep working without them.
  const syncSafely = (userAsked: boolean) =>
    syncLock
      .withPermits(1)(runSync(userAsked))
      .pipe(
        Effect.catchTags({
          ...helperFailed,
          AssistantTaskError: (error) =>
            Effect.logWarning("Saving the Apple Reminders sync failed.", {
              cause: error.cause,
            }).pipe(Effect.andThen(setSyncState("error", SYNC_FAILED_MESSAGE))),
        }),
        // A bug in one sync must not end the loop that retries it.
        Effect.catchDefect((defect) =>
          Effect.logError("Apple Reminders sync crashed.", { defect }).pipe(
            Effect.andThen(setSyncState("error", SYNC_FAILED_MESSAGE)),
          ),
        ),
      );

  const remindersDue = Effect.fn("AssistantTaskService.remindersDue")(function* (days: number) {
    const reminders = yield* Effect.gen(function* () {
      const reason = yield* unavailableReason;
      if (reason !== undefined) {
        yield* setSyncState("unavailable", reason);
        return [];
      }
      if ((yield* Ref.get(accessRequest)) === "running") return [];
      const response = yield* helper.sync({
        reads: [],
        upserts: [],
        deletes: [],
        dueWithinDays: days,
      });
      return (yield* authorized(response.authorization, false)) ? (response.due ?? []) : [];
    }).pipe(
      Effect.catchTags({
        RemindersHelperError: (error) =>
          helperFailed.RemindersHelperError(error).pipe(Effect.as([])),
        RemindersHelperUnavailableError: (error) =>
          helperFailed.RemindersHelperUnavailableError(error).pipe(Effect.as([])),
      }),
    );
    return { reminders, sync: yield* Ref.get(syncState) };
  });

  const suggestTitles = Effect.fn("AssistantTaskService.suggestTitles")(function* (
    input: AssistantTaskSuggestTitlesInput,
  ) {
    const items = input.items.slice(0, MAX_SUGGEST_TITLE_ITEMS);
    if (items.length === 0) return { titles: {} };

    const modelSelection = Option.isSome(maybeTextGeneration)
      ? yield* settings.getSettings.pipe(
          Effect.map((current) => current.textGenerationModelSelection),
          Effect.orElseSucceed(() => undefined),
        )
      : undefined;

    const pairs = yield* Effect.forEach(
      items,
      (item) =>
        Effect.gen(function* () {
          const rawFallback = shortenAssistantTaskTitle(item.title) || item.title.trim();
          const fallback = isCompleteAssistantTaskTitle(rawFallback)
            ? rawFallback
            : shortenAssistantTaskTitle(item.description ?? "") || rawFallback;
          if (!shouldRefineAssistantTaskTitle(item.title, fallback, item.description)) {
            return [item.id, fallback] as const;
          }
          const cacheKey = assistantTaskTitleCacheKey({
            title: item.title,
            description: item.description,
          });
          const cached = titleSuggestionCache.get(cacheKey);
          if (cached !== undefined) {
            return [item.id, cached] as const;
          }
          if (Option.isNone(maybeTextGeneration) || modelSelection === undefined) {
            return [item.id, fallback] as const;
          }
          const contextSnippet = item.description?.trim().slice(0, 280);
          const message = contextSnippet
            ? `Task: ${item.title}\nContext: ${contextSnippet}`
            : `Task: ${item.title}`;
          const generated = yield* maybeTextGeneration.value
            .generateThreadTitle({
              cwd: config.stateDir,
              message,
              instructions: ASSISTANT_TASK_TITLE_INSTRUCTIONS,
              modelSelection,
            })
            .pipe(
              Effect.timeoutOption(TITLE_SUGGEST_TIMEOUT),
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.succeedNone,
              ),
            );
          const resolved = sanitizeGeneratedAssistantTaskTitle(
            Option.isSome(generated) ? generated.value.title : undefined,
            fallback,
          );
          if (Option.isSome(generated)) {
            rememberSuggestedTitle(cacheKey, resolved);
          }
          return [item.id, resolved] as const;
        }),
      { concurrency: 3 },
    );

    return { titles: Object.fromEntries(pairs) };
  });

  const requestModelPick = Effect.fn("AssistantTaskService.requestModelPick")(function* (
    input: AssistantModelPickPromptInput,
  ) {
    const id = AssistantModelPickId.make(`mpick:${yield* newId(8)}`);
    const createdAt = DateTime.formatIso(yield* DateTime.now);
    const request: AssistantModelPickRequest = {
      id,
      threadId: input.threadId,
      summary: input.summary,
      ...(input.recommended ? { recommended: input.recommended } : {}),
      ...(input.targetEnvironmentId ? { targetEnvironmentId: input.targetEnvironmentId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      createdAt,
    };
    return yield* Effect.acquireUseRelease(
      Effect.gen(function* () {
        const deferred = yield* Deferred.make<AssistantModelPickOutcome>();
        yield* Ref.update(pendingModelPicks, (current) => {
          const next = new Map(current);
          next.set(id, { request, deferred });
          return next;
        });
        yield* PubSub.publish(changes, undefined);
        return deferred;
      }),
      (deferred) =>
        Deferred.await(deferred).pipe(
          Effect.timeoutOption(MODEL_PICK_TIMEOUT),
          Effect.map((outcome) =>
            Option.isSome(outcome) ? outcome.value : ({ status: "timed_out" } as const),
          ),
        ),
      () =>
        Ref.modify(pendingModelPicks, (current) => {
          if (!current.has(id)) return [false, current] as const;
          const next = new Map(current);
          next.delete(id);
          return [true, next] as const;
        }).pipe(
          Effect.flatMap((removed) => (removed ? PubSub.publish(changes, undefined) : Effect.void)),
          Effect.asVoid,
        ),
    );
  });

  const answerModelPick = Effect.fn("AssistantTaskService.answerModelPick")(function* (
    input: AssistantModelPickAnswerInput,
  ) {
    const entry = yield* Ref.modify(pendingModelPicks, (current) => {
      const found = current.get(input.id);
      if (found === undefined) return [undefined, current] as const;
      const next = new Map(current);
      next.delete(input.id);
      return [found, next] as const;
    });
    if (entry === undefined) {
      return { accepted: false };
    }
    yield* PubSub.publish(changes, undefined);
    const outcome: AssistantModelPickOutcome =
      input.decision.type === "cancel"
        ? { status: "cancelled" }
        : {
            status: "picked",
            target: {
              providerInstanceId: input.decision.providerInstanceId,
              model: input.decision.model,
              ...(input.decision.options && input.decision.options.length > 0
                ? {
                    options: Object.fromEntries(
                      input.decision.options.map((opt: ProviderOptionSelection) => [
                        opt.id,
                        opt.value,
                      ]),
                    ),
                  }
                : {}),
            },
          };
    const accepted = yield* Deferred.succeed(entry.deferred, outcome);
    return { accepted };
  });

  if (fixedReason === undefined) {
    const settingsChanges = yield* settings.subscribeChanges;
    yield* forkParked(
      settingsChanges.pipe(
        Stream.map((current) => current.assistantEnabled),
        Stream.changes,
        Stream.runForEach(() => requestSync),
      ),
    );
    yield* forkParked(
      Effect.forever(
        Effect.sleep(SYNC_DEBOUNCE).pipe(
          Effect.andThen(Queue.clear(syncRequests)),
          Effect.andThen(syncSafely(false)),
          Effect.andThen(Queue.take(syncRequests).pipe(Effect.timeoutOption(SYNC_INTERVAL))),
        ),
      ),
    );
  }

  return AssistantTaskService.of({
    list,
    subscribe,
    create,
    update,
    delete: remove,
    save,
    syncReminders: syncSafely(true).pipe(Effect.andThen(list)),
    remindersDue,
    suggestTitles,
    requestModelPick,
    answerModelPick,
  });
});

export const layer = Layer.effect(AssistantTaskService, make);
