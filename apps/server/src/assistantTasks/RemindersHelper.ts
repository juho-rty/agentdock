import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import { REMINDERS_HELPER_INFO_PLIST, REMINDERS_HELPER_SOURCE } from "./remindersHelperSource.ts";
import { REMINDERS_LIST_NAME } from "./remindersSync.ts";

const BUNDLE_ID = "com.agentdock.reminders";
const APP_NAME = "AgentDockReminders";
// Swift 6 rejects the helper's top-level globals; the source targets Swift 5 mode.
const SWIFT_ARGUMENTS = ["-swift-version", "5", "-O"];
const CALL_TIMEOUT_SECONDS = 60;
// The user may take minutes to answer the macOS prompt.
const ACCESS_TIMEOUT_SECONDS = 600;
// The helper exits on its own timeout; this one covers a launch that never starts it.
const LAUNCH_GRACE_SECONDS = 15;

export class RemindersHelperUnavailableError extends Schema.TaggedError<RemindersHelperUnavailableError>()(
  "RemindersHelperUnavailableError",
  {},
) {
  override get message(): string {
    return "Install the Xcode Command Line Tools (xcode-select --install) so AgentDock can sync with Apple Reminders.";
  }
}

export class RemindersHelperError extends Schema.TaggedError<RemindersHelperError>()(
  "RemindersHelperError",
  {
    stage: Schema.Literals(["build", "launch", "timeout", "response"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `The Apple Reminders helper failed during ${this.stage}.`;
  }
}

const HelperResponse = Schema.Struct({
  ok: Schema.Boolean,
  /** EventKit's authorization: notDetermined, restricted, denied, fullAccess or writeOnly. */
  authorization: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  items: Schema.optional(
    Schema.Array(
      Schema.Struct({
        taskId: Schema.String,
        exists: Schema.Boolean,
        reminderId: Schema.optional(Schema.String),
        title: Schema.optional(Schema.String),
        notes: Schema.optional(Schema.String),
        completed: Schema.optional(Schema.Boolean),
        completionDate: Schema.optional(Schema.String),
        due: Schema.optional(Schema.String),
      }),
    ),
  ),
  written: Schema.optional(
    Schema.Array(
      Schema.Struct({
        taskId: Schema.String,
        reminderId: Schema.optional(Schema.String),
        missing: Schema.optional(Schema.Boolean),
        error: Schema.optional(Schema.String),
      }),
    ),
  ),
  deleted: Schema.optional(Schema.Array(Schema.String)),
  due: Schema.optional(
    Schema.Array(
      Schema.Struct({
        title: Schema.String,
        list: Schema.String,
        due: Schema.optional(Schema.String),
        notes: Schema.optional(Schema.String),
      }),
    ),
  ),
});
export type RemindersHelperResponse = typeof HelperResponse.Type;

const decodeResponse = Schema.decodeUnknownEffect(Schema.fromJsonString(HelperResponse));
const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export interface RemindersHelperSyncRequest {
  /** Linked reminders to read, found by id or by their task's marker line. */
  readonly reads: ReadonlyArray<{ readonly taskId: string; readonly reminderId: string }>;
  /** A null reminderId creates the reminder in the AgentDock list. */
  readonly upserts: ReadonlyArray<{
    readonly taskId: string;
    readonly reminderId: string | null;
    readonly title: string;
    readonly notes: string;
    readonly due: string | null;
    readonly completed: boolean;
  }>;
  readonly deletes: ReadonlyArray<string>;
  /** Also return incomplete reminders from the user's other lists due within this many days. */
  readonly dueWithinDays: number;
}

type HelperFailure = RemindersHelperError | RemindersHelperUnavailableError;

export class RemindersHelper extends Context.Service<
  RemindersHelper,
  {
    /** Never prompts. Returns EventKit's authorization. */
    readonly status: Effect.Effect<string, HelperFailure>;
    /** Shows the macOS prompt if access was never asked for, and waits for the answer. */
    readonly requestAccess: Effect.Effect<string, HelperFailure>;
    readonly sync: (
      request: RemindersHelperSyncRequest,
    ) => Effect.Effect<RemindersHelperResponse, HelperFailure>;
  }
>()("t3/assistantTasks/RemindersHelper") {}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const helperDue = (due: string | null) =>
  due === null ? null : DATE_ONLY.test(due) ? { date: due } : { atMs: Date.parse(due) };

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const digest = yield* Digest.Digest;
  const home = yield* HostProcess.HomeDirectory;
  // A fixed home outside AgentDock's data, so every AgentDock install shares one macOS grant.
  const root = path.join(home, "Library", "Application Support", BUNDLE_ID);
  const bundle = path.join(root, `${APP_NAME}.app`);
  const executable = path.join(bundle, "Contents", "MacOS", APP_NAME);
  const hashPath = path.join(root, `${APP_NAME}.app.sha256`);
  const callsDirectory = path.join(root, "calls");
  const lock = yield* Semaphore.make(1);

  const run = (command: string, args: ReadonlyArray<string>, timeout: Duration.Input) =>
    runner.run({
      command,
      args,
      timeout,
      timeoutBehavior: "timedOutResult",
      maxOutputBytes: 256 * 1024,
      outputMode: "truncate",
    });

  const buildFailure = (cause: unknown) => new RemindersHelperError({ stage: "build", cause });

  // Rebuilding changes the ad-hoc signature, and macOS ties the Reminders grant to it.
  const ensureBuilt = Effect.fn("RemindersHelper.ensureBuilt")(function* () {
    const wanted = yield* digest.digestHex(
      Digest.sha256,
      new TextEncoder().encode(
        [REMINDERS_HELPER_SOURCE, REMINDERS_HELPER_INFO_PLIST, ...SWIFT_ARGUMENTS].join("\0"),
      ),
    );
    const built = yield* fs.readFileString(hashPath).pipe(Effect.orElseSucceed(() => ""));
    const present = yield* fs.exists(executable).pipe(Effect.orElseSucceed(() => false));
    if (present && built.trim() === wanted) return;

    // Only reports. Running xcrun without the tools opens Apple's install dialog instead.
    const tools = yield* run("/usr/bin/xcode-select", ["-p"], "10 seconds").pipe(
      Effect.mapError(buildFailure),
    );
    if (tools.code !== 0) return yield* new RemindersHelperUnavailableError();
    const swiftc = yield* run("/usr/bin/xcrun", ["--find", "swiftc"], "1 minute").pipe(
      Effect.mapError(buildFailure),
    );
    if (swiftc.code !== 0) return yield* new RemindersHelperUnavailableError();

    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* fs.makeDirectory(root, { recursive: true });
        const staging = yield* Effect.acquireRelease(
          fs.makeTempDirectory({ directory: root, prefix: "build-" }),
          (directory) => fs.remove(directory, { recursive: true }).pipe(Effect.ignore),
        );
        const source = path.join(staging, `${APP_NAME}.swift`);
        const stagedBundle = path.join(staging, `${APP_NAME}.app`);
        const contents = path.join(stagedBundle, "Contents");
        yield* fs.makeDirectory(path.join(contents, "MacOS"), { recursive: true });
        yield* fs.writeFileString(source, REMINDERS_HELPER_SOURCE);
        yield* fs.writeFileString(path.join(contents, "Info.plist"), REMINDERS_HELPER_INFO_PLIST);
        const compiled = yield* run(
          "/usr/bin/xcrun",
          ["swiftc", ...SWIFT_ARGUMENTS, "-o", path.join(contents, "MacOS", APP_NAME), source],
          "5 minutes",
        );
        if (compiled.code !== 0 || compiled.timedOut) {
          return yield* buildFailure(compiled.stderr.slice(-2000));
        }
        const signed = yield* run(
          "/usr/bin/codesign",
          ["--force", "--sign", "-", stagedBundle],
          "1 minute",
        );
        if (signed.code !== 0 || signed.timedOut) {
          return yield* buildFailure(signed.stderr.slice(-2000));
        }
        yield* fs.remove(bundle, { recursive: true, force: true });
        yield* fs.rename(stagedBundle, bundle);
        yield* fs.writeFileString(hashPath, `${wanted}\n`);
      }),
    ).pipe(
      Effect.catchTags({
        PlatformError: (error) => Effect.fail(buildFailure(error)),
        ProcessSpawnError: (error) => Effect.fail(buildFailure(error)),
        ProcessStdinError: (error) => Effect.fail(buildFailure(error)),
        ProcessOutputLimitError: (error) => Effect.fail(buildFailure(error)),
        ProcessReadError: (error) => Effect.fail(buildFailure(error)),
        ProcessTimeoutError: (error) => Effect.fail(buildFailure(error)),
      }),
    );
  });

  // LaunchServices starts the helper as its own app, so macOS asks about and remembers
  // "AgentDock Reminders" rather than whichever process launched it.
  const call = Effect.fn("RemindersHelper.call")(
    function* (
      command: "status" | "request-access" | "sync",
      request: object,
      timeoutSeconds: number,
    ) {
      yield* Effect.annotateCurrentSpan({ "reminders.command": command });
      yield* ensureBuilt();
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const launchFailure = (cause: unknown) =>
            new RemindersHelperError({ stage: "launch", cause });
          yield* fs
            .makeDirectory(callsDirectory, { recursive: true })
            .pipe(Effect.mapError(launchFailure));
          const directory = yield* Effect.acquireRelease(
            fs.makeTempDirectory({ directory: callsDirectory, prefix: `${command}-` }),
            (created) => fs.remove(created, { recursive: true }).pipe(Effect.ignore),
          ).pipe(Effect.mapError(launchFailure));
          const requestPath = path.join(directory, "request.json");
          const responsePath = path.join(directory, "response.json");
          yield* encodeRequest({ ...request, timeoutSeconds, listName: REMINDERS_LIST_NAME }).pipe(
            Effect.flatMap((text) => fs.writeFileString(requestPath, text)),
            Effect.mapError(launchFailure),
          );
          const launched = yield* run(
            "/usr/bin/open",
            ["-W", "-n", "-g", "-a", bundle, "--args", command, requestPath, responsePath],
            Duration.seconds(timeoutSeconds + LAUNCH_GRACE_SECONDS),
          ).pipe(Effect.mapError(launchFailure));
          if (launched.timedOut) return yield* new RemindersHelperError({ stage: "timeout" });
          if (launched.code !== 0) return yield* launchFailure(launched.stderr.slice(-2000));
          const response = yield* fs.readFileString(responsePath).pipe(
            Effect.flatMap(decodeResponse),
            Effect.mapError((cause) => new RemindersHelperError({ stage: "response", cause })),
          );
          if (!response.ok) {
            return yield* new RemindersHelperError({
              stage: response.error === "timeout" ? "timeout" : "response",
              cause: response.error,
            });
          }
          return response;
        }),
      );
    },
    (effect) => lock.withPermits(1)(effect),
  );

  return RemindersHelper.of({
    status: call("status", {}, CALL_TIMEOUT_SECONDS).pipe(
      Effect.map((response) => response.authorization ?? "unknown"),
    ),
    requestAccess: call("request-access", {}, ACCESS_TIMEOUT_SECONDS).pipe(
      Effect.map((response) => response.authorization ?? "unknown"),
    ),
    // Untraced: `call` names the span.
    sync: Effect.fnUntraced(function* (request) {
      return yield* call(
        "sync",
        {
          reads: request.reads,
          upserts: request.upserts.map((upsert) => ({ ...upsert, due: helperDue(upsert.due) })),
          deletes: request.deletes,
          dueWithinDays: request.dueWithinDays,
        },
        CALL_TIMEOUT_SECONDS,
      );
    }),
  });
});

export const layer = Layer.effect(RemindersHelper, make);
