import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  AssistantMailModelReply,
  AssistantMailOfferModelReply,
  AssistantModelReply,
  type AssistantReply,
  type AssistantRequest,
  type AssistantSendMailRequest,
  type ClaudeSettings,
  TextGenerationError,
} from "@t3tools/contracts";
import { readAssistantBlocks } from "./AssistantAttachments.ts";
import {
  ClaudeMailQuery,
  GMAIL_READ_DISALLOWED,
  GMAIL_READ_TOOLS,
  GMAIL_SEARCH_TOOL,
  GMAIL_SERVER_URL,
  sendGmail,
} from "./ClaudeAssistantMail.ts";
import { assistantPrompt, isAssistantModel } from "@t3tools/shared/assistantRouting";
import { resolveSpawnCommand } from "@t3tools/shared/shell";

import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import {
  normalizeCliError,
  toJsonSchemaObject,
} from "@t3tools/provider-core/server/textGenerationUtils";
import {
  getModelSelectionBooleanOptionValue,
  getModelSelectionStringOptionValue,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";
import {
  BUNDLED_CLAUDE_MODEL_CATALOG,
  type ClaudeModelCatalog,
  getClaudeCatalogModelCapabilities,
  normalizeClaudeCatalogEffort,
  resolveClaudeCatalogApiModelId,
  resolveClaudeCatalogEffort,
  resolveClaudeModelSlug,
  scopeClaudeModelCatalog,
} from "../provider/ClaudeModelCatalog.ts";
import {
  hasClaudeManagedMcpConfig,
  makeClaudeEnvironment,
} from "../provider/Drivers/ClaudeHome.ts";
import { resolveClaudeSdkExecutablePath } from "../provider/Drivers/ClaudeExecutable.ts";
import { readClaudeLaunchArgSettings } from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import { resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";

const CLAUDE_TIMEOUT_MS = 180_000;
/** `--tools` takes bare names; patterns go in the allow list. */
const CLAUDE_INVESTIGATION_TOOLS = "Read,Grep,Glob,Bash";
/** In dontAsk mode every call outside this list, Bash included, is refused. */
const CLAUDE_INVESTIGATION_ALLOWED = [
  "Read",
  "Grep",
  "Glob",
  "Bash(git diff:*)",
  "Bash(git log:*)",
  "Bash(git show:*)",
].join(",");
// Denies override allows; block git --output/-o because allowed trailing args can otherwise write anywhere.
const CLAUDE_INVESTIGATION_DENIED = ["Bash(git * --output*)", "Bash(git * -o *)"].join(",");

const NO_SESSION_PERSISTENCE = "--no-session-persistence";
// Claude Code before 2.0.63 exits with this on stderr; those runs retry without the flag.
const NO_SESSION_PERSISTENCE_REJECTED = `error: unknown option '${NO_SESSION_PERSISTENCE}'`;

const ClaudeOutputEnvelope = Schema.Struct({
  structured_output: Schema.Unknown,
});
const ClaudeOutputMessage = Schema.Struct({
  type: Schema.String,
  structured_output: Schema.optionalKey(Schema.Unknown),
});
const isClaudeOutputEnvelope = Schema.is(ClaudeOutputEnvelope);
const decodeClaudeInit = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literal("system"),
      subtype: Schema.Literal("init"),
      tools: Schema.Array(Schema.String),
    }),
  ),
);

const encodeJsonString = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeClaudeOutput = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Union([ClaudeOutputEnvelope, Schema.Array(ClaudeOutputMessage)])),
);

// Only `success` results carry `result`; error subtypes such as
// error_max_structured_output_retries report through `errors` instead.
const ClaudeErrorResult = Schema.Struct({
  is_error: Schema.Literal(true),
  result: Schema.optionalKey(Schema.String),
  errors: Schema.optionalKey(Schema.Array(Schema.String)),
});
const isClaudeErrorResult = Schema.is(ClaudeErrorResult);
const decodeJsonOption = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

// Claude reports JSON errors on stdout; stderr may contain only wrapper notices.
function claudeErrorResult(stdout: string): string | undefined {
  const output = Option.getOrUndefined(decodeJsonOption(stdout));
  const messages: ReadonlyArray<unknown> = Array.isArray(output) ? output : [output];
  return messages
    .filter(isClaudeErrorResult)
    .map((message) =>
      (
        message.result ??
        // error_during_execution mixes CLI telemetry into the list.
        message.errors?.filter((error) => !error.startsWith("[ede_diagnostic]")).join("\n") ??
        ""
      ).trim(),
    )
    .findLast((result) => result.length > 0);
}

type ClaudeGenerationRequest<S extends Schema.Top> = Omit<
  TextGenerationOperations.Request<S>,
  "operation"
> & {
  readonly operation: TextGenerationOperations.Operation | "answerAssistant";
  /** Opens the Gmail connected to Claude, read-only; fails with `assistantMail` without it. */
  readonly gmail?: boolean;
};

/** "Name <name@example.com>" becomes the plain address Gmail takes. */
function plainAddresses(addresses: ReadonlyArray<string>) {
  return addresses
    .map((address) => (/<([^<>]+)>\s*$/u.exec(address)?.[1] ?? address).trim())
    .filter((address) => address.length > 0);
}

function mailReply(reply: typeof AssistantMailModelReply.Type): AssistantReply {
  if (reply.action === "answer") return { action: "answer", answer: reply.answer, subject: "" };
  const { to, cc, subject, body, thread } = reply.mail;
  return {
    action: "send",
    answer: reply.answer,
    subject: "",
    mail: {
      to: plainAddresses(to),
      cc: plainAddresses(cc),
      subject: subject.trim(),
      body,
      thread: thread.trim(),
    },
  };
}

export const makeClaudeTextGeneration = Effect.fn("makeClaudeTextGeneration")(function* (
  claudeSettings: ClaudeSettings,
  environment?: NodeJS.ProcessEnv,
  modelCatalog: Effect.Effect<ClaudeModelCatalog> = Effect.succeed(BUNDLED_CLAUDE_MODEL_CATALOG),
  routeModelCatalog: (
    catalog: ClaudeModelCatalog,
    cwd: string,
  ) => Effect.Effect<ClaudeModelCatalog> = Effect.succeed,
) {
  const commandSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const claudeEnvironment = yield* makeClaudeEnvironment(claudeSettings, environment);
  const scopedModelCatalog = modelCatalog.pipe(
    Effect.map((catalog) => scopeClaudeModelCatalog(catalog, claudeSettings.customModels)),
  );

  const readStreamAsString = <E>(
    operation: string,
    stream: Stream.Stream<Uint8Array, E>,
  ): Effect.Effect<string, TextGenerationError> =>
    stream.pipe(
      Stream.decodeText(),
      Stream.runFold(
        () => "",
        (acc, chunk) => acc + chunk,
      ),
      Effect.mapError((cause) =>
        normalizeCliError("claude", operation, cause, "Failed to collect process output"),
      ),
    );

  const encodeJsonForOperation = (
    operation: ClaudeGenerationRequest<Schema.Top>["operation"],
    value: unknown,
    detail: string,
  ): Effect.Effect<string, TextGenerationError> =>
    encodeJsonString(value).pipe(
      Effect.mapError(
        (cause) =>
          new TextGenerationError({
            operation,
            detail,
            cause,
          }),
      ),
    );

  const readImageBlocks = Effect.fn("readImageBlocks")(function* (
    attachments: TextGenerationOperations.Request<Schema.Top>["attachments"],
  ) {
    const blocks: Array<{
      type: "image";
      source: { type: "base64"; media_type: string; data: string };
    }> = [];
    for (const attachment of attachments ?? []) {
      if (attachment.type !== "image") continue;
      const attachmentPath = resolveAttachmentPath({
        attachmentsDir: serverConfig.attachmentsDir,
        attachment,
      });
      if (!attachmentPath) continue;
      const bytes = yield* fileSystem
        .readFile(attachmentPath)
        .pipe(Effect.orElseSucceed(() => null));
      if (!bytes) continue;
      blocks.push({
        type: "image",
        source: {
          type: "base64",
          media_type: attachment.mimeType,
          data: Buffer.from(bytes).toString("base64"),
        },
      });
    }
    return blocks;
  });

  const runClaudeJson = Effect.fn("runClaudeJson")(function* <S extends Schema.Top>({
    operation,
    cwd,
    prompt,
    outputSchema: outputSchemaJson,
    modelSelection,
    investigate,
    attachments,
    gmail = false,
  }: ClaudeGenerationRequest<S>): Effect.fn.Return<
    S["Type"],
    TextGenerationError,
    S["DecodingServices"] | Scope.Scope
  > {
    const workingDirectory =
      operation === "generateThreadTitle" || operation === "answerAssistant"
        ? yield* fileSystem
            .makeTempDirectoryScoped({ prefix: "t3code-claude-title-" })
            .pipe(
              Effect.mapError((cause) =>
                normalizeCliError("claude", operation, cause, "Failed to create title directory"),
              ),
            )
        : cwd;
    const catalog = yield* routeModelCatalog(yield* scopedModelCatalog, workingDirectory);
    const resolvedModelSelection = {
      ...modelSelection,
      model: resolveClaudeModelSlug(catalog, modelSelection.model),
    };
    const apiModel = resolveClaudeCatalogApiModelId(catalog, resolvedModelSelection);
    if (
      operation === "answerAssistant" &&
      (!isAssistantModel(resolvedModelSelection.model) || !isAssistantModel(apiModel))
    ) {
      return yield* new TextGenerationError({
        operation,
        detail: "Assistant requires Claude Opus or Sonnet.",
      });
    }
    const jsonSchemaStr = yield* encodeJsonForOperation(
      operation,
      toJsonSchemaObject(outputSchemaJson),
      "Failed to encode structured output schema.",
    );
    const caps = getClaudeCatalogModelCapabilities(catalog, resolvedModelSelection.model);
    const descriptors = getProviderOptionDescriptors({
      caps,
      selections: resolvedModelSelection.options,
    });
    const findDescriptor = (id: string) => descriptors.find((descriptor) => descriptor.id === id);
    const rawEffortSelection = getModelSelectionStringOptionValue(resolvedModelSelection, "effort");
    const resolvedEffort = resolveClaudeCatalogEffort(
      catalog,
      resolvedModelSelection.model,
      rawEffortSelection,
    );
    const cliEffort = normalizeClaudeCatalogEffort(
      catalog,
      resolvedEffort,
      resolvedModelSelection.model,
    );
    const ultracode = findDescriptor("ultracode")?.currentValue;
    const thinkingDescriptor = findDescriptor("thinking");
    const fastModeDescriptor = findDescriptor("fastMode");
    // Only a chosen value; otherwise Claude Code's own default applies, as in chat turns.
    const thinking =
      thinkingDescriptor?.type === "boolean"
        ? getModelSelectionBooleanOptionValue(resolvedModelSelection, "thinking")
        : undefined;
    const fastMode =
      fastModeDescriptor?.type === "boolean" ? fastModeDescriptor.currentValue : undefined;
    const launchArgSettings = yield* readClaudeLaunchArgSettings({
      settings: claudeSettings,
      cwd,
      fileSystem,
      path,
    }).pipe(
      Effect.mapError(
        (cause) => new TextGenerationError({ operation, detail: cause.message, cause }),
      ),
    );
    const settings = {
      ...launchArgSettings,
      disableAllHooks: true,
      ...(typeof thinking === "boolean" ? { alwaysThinkingEnabled: thinking } : {}),
      ...(fastMode ? { fastMode: true } : {}),
      ...(typeof ultracode === "boolean" ? { ultracode } : {}),
      ...(gmail ? { allowedMcpServers: [{ serverUrl: GMAIL_SERVER_URL }] } : {}),
    };
    const settingsJson = yield* encodeJsonForOperation(
      operation,
      settings,
      "Failed to encode Claude CLI settings.",
    );

    const blocks =
      operation === "answerAssistant" && attachments?.length
        ? yield* readAssistantBlocks(attachments, serverConfig.attachmentsDir).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
          )
        : yield* readImageBlocks(attachments);
    const streamJson = blocks.length > 0;
    // Gmail runs stream their init message, which lists the tools that connected.
    const streamOutput = streamJson || gmail;
    const stdin = streamJson
      ? `${yield* encodeJsonForOperation(
          operation,
          {
            type: "user",
            message: { role: "user", content: [{ type: "text", text: prompt }, ...blocks] },
          },
          "Failed to encode Claude CLI input.",
        )}\n`
      : prompt;

    const runClaudeCommand = Effect.fn("runClaudeJson.runClaudeCommand")(function* (
      noSessionPersistence: boolean,
    ) {
      const managedMcpConfig = yield* hasClaudeManagedMcpConfig();
      const spawnCommand = yield* resolveSpawnCommand(
        claudeSettings.binaryPath || "claude",
        [
          "-p",
          ...(streamJson ? ["--input-format", "stream-json"] : []),
          ...(streamOutput
            ? ["--output-format", "stream-json", "--verbose"]
            : ["--output-format", "json"]),
          "--json-schema",
          jsonSchemaStr,
          "--model",
          apiModel,
          ...(cliEffort ? ["--effort", cliEffort] : []),
          "--settings",
          settingsJson,
          ...(investigate
            ? [
                "--tools",
                CLAUDE_INVESTIGATION_TOOLS,
                "--allowedTools",
                CLAUDE_INVESTIGATION_ALLOWED,
                "--disallowedTools",
                CLAUDE_INVESTIGATION_DENIED,
              ]
            : ["--tools", ""]),
          ...(gmail
            ? [
                "--allowedTools",
                GMAIL_READ_TOOLS.join(","),
                "--disallowedTools",
                GMAIL_READ_DISALLOWED.join(","),
              ]
            : []),
          ...(investigate ? ["--setting-sources", "user"] : []),
          // Without settings files no allow rule can reach past the read-only Gmail tools.
          ...(gmail ? ["--setting-sources", ""] : []),
          "--disable-slash-commands",
          ...(noSessionPersistence ? [NO_SESSION_PERSISTENCE] : []),
          // managed-mcp.json already isolates servers and makes Claude reject this flag.
          // The flag also drops claude.ai connectors; Gmail runs isolate with allowedMcpServers.
          ...(managedMcpConfig || gmail ? [] : ["--strict-mcp-config"]),
          "--permission-mode",
          "dontAsk",
        ],
        { env: claudeEnvironment },
      );
      const command = ChildProcess.make(spawnCommand.command, spawnCommand.args, {
        env: claudeEnvironment,
        cwd: workingDirectory,
        shell: spawnCommand.shell,
        stdin: {
          stream: Stream.encodeText(Stream.make(stdin)),
        },
        forceKillAfter: "1 second",
      });

      const child = yield* commandSpawner
        .spawn(command)
        .pipe(
          Effect.mapError((cause) =>
            normalizeCliError("claude", operation, cause, "Failed to spawn Claude CLI process"),
          ),
        );

      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          readStreamAsString(operation, child.stdout),
          readStreamAsString(operation, child.stderr),
          child.exitCode.pipe(
            Effect.mapError((cause) =>
              normalizeCliError("claude", operation, cause, "Failed to read Claude CLI exit code"),
            ),
          ),
        ],
        { concurrency: "unbounded" },
      );

      // stream-json prints one message per line and ends with the result message.
      const lines = streamOutput ? stdout.trim().split("\n") : [];
      const init = gmail
        ? lines.map((line) => Option.getOrUndefined(decodeClaudeInit(line))).find(Boolean)
        : undefined;
      return {
        stdout: streamOutput ? (lines.at(-1) ?? "") : stdout,
        gmailConnected: init === undefined || init.tools.includes(GMAIL_SEARCH_TOOL),
        stderr,
        exitCode,
      };
    });

    const rawStdout = yield* runClaudeCommand(true).pipe(
      Effect.filterOrElse(
        (result) =>
          operation === "answerAssistant" ||
          result.exitCode === 0 ||
          !result.stderr.includes(NO_SESSION_PERSISTENCE_REJECTED),
        () => runClaudeCommand(false),
      ),
      Effect.flatMap(({ stdout, gmailConnected, stderr, exitCode }) => {
        if (!gmailConnected)
          return Effect.fail(
            new TextGenerationError({
              operation: "assistantMail",
              detail: "Gmail is not connected to Claude on this computer.",
            }),
          );
        if (exitCode === 0) return Effect.succeed(stdout);
        const stderrDetail = stderr.trim();
        const stdoutDetail = stdout.trim();
        const detail =
          claudeErrorResult(stdoutDetail) ??
          (stderrDetail.length > 0 ? stderrDetail : stdoutDetail);
        return Effect.fail(
          new TextGenerationError({
            operation,
            detail:
              detail.length > 0
                ? `Claude CLI command failed: ${detail}`
                : `Claude CLI command failed with code ${exitCode}.`,
          }),
        );
      }),
      Effect.scoped,
      Effect.timeoutOption(
        gmail
          ? CLAUDE_TIMEOUT_MS
          : operation === "answerAssistant"
            ? 120_000
            : (investigate?.timeoutMs ?? CLAUDE_TIMEOUT_MS),
      ),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              new TextGenerationError({ operation, detail: "Claude CLI request timed out." }),
            ),
          onSome: (value) => Effect.succeed(value),
        }),
      ),
    );

    const output = yield* decodeClaudeOutput(rawStdout).pipe(
      Effect.catchTags({
        SchemaError: (cause) =>
          Effect.fail(
            new TextGenerationError({
              operation,
              detail: "Claude CLI returned unexpected output format.",
              cause,
            }),
          ),
      }),
    );
    const envelope = isClaudeOutputEnvelope(output)
      ? output
      : output.findLast((message) => message.type === "result");

    const decodeOutput = Schema.decodeEffect(outputSchemaJson);
    return yield* decodeOutput(envelope?.structured_output).pipe(
      Effect.catchTags({
        SchemaError: (cause) =>
          Effect.fail(
            new TextGenerationError({
              operation,
              detail: "Claude returned invalid structured output.",
              cause,
            }),
          ),
      }),
    );
  });

  const sendAssistantMail = Effect.fn("ClaudeTextGeneration.sendAssistantMail")(function* (
    input: AssistantSendMailRequest,
  ) {
    const operation = "sendAssistantMail";
    const cwd = yield* fileSystem
      .makeTempDirectoryScoped({ prefix: "t3code-claude-mail-" })
      .pipe(
        Effect.mapError((cause) =>
          normalizeCliError("claude", operation, cause, "Failed to create mail directory"),
        ),
      );
    const catalog = yield* routeModelCatalog(yield* scopedModelCatalog, cwd);
    const model = resolveClaudeModelSlug(catalog, input.model);
    const apiModel = resolveClaudeCatalogApiModelId(catalog, {
      instanceId: input.instanceId,
      model,
    });
    if (!isAssistantModel(model) || !isAssistantModel(apiModel))
      return yield* new TextGenerationError({
        operation,
        detail: "Assistant requires Claude Opus or Sonnet.",
      });
    const executablePath = yield* resolveClaudeSdkExecutablePath(
      claudeSettings.binaryPath || "claude",
      claudeEnvironment,
    );
    const query = yield* ClaudeMailQuery;
    const outcome = yield* Effect.tryPromise({
      try: (signal) =>
        sendGmail({
          query,
          mail: input.mail,
          model: apiModel,
          cwd,
          executablePath,
          environment: claudeEnvironment,
          signal,
        }),
      catch: (cause) =>
        new TextGenerationError({ operation, detail: "Claude could not send the email.", cause }),
    }).pipe(
      Effect.timeoutOption(CLAUDE_TIMEOUT_MS),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(new TextGenerationError({ operation, detail: "Sending timed out." })),
          onSome: Effect.succeed,
        }),
      ),
    );
    switch (outcome.type) {
      case "sent":
        return { url: outcome.url };
      case "disconnected":
        return yield* new TextGenerationError({
          operation: "assistantMail",
          detail: "Gmail is not connected to Claude on this computer.",
        });
      case "failed":
        return yield* new TextGenerationError({ operation, detail: outcome.detail });
    }
  });

  const run = <S extends Schema.Top>(request: ClaudeGenerationRequest<S>) =>
    Effect.scoped(runClaudeJson(request));
  const answerAssistant = Effect.fn("ClaudeTextGeneration.answerAssistant")(function* (
    input: AssistantRequest,
  ) {
    const request = {
      operation: "answerAssistant",
      cwd: "",
      modelSelection: { instanceId: input.instanceId, model: input.model },
      prompt: assistantPrompt(input),
      attachments: input.attachments,
    } as const;
    if (input.mail === "read")
      return mailReply(
        yield* run({ ...request, gmail: true, outputSchema: AssistantMailModelReply }),
      );
    const reply: AssistantReply = yield* run({
      ...request,
      outputSchema: input.mail === "offer" ? AssistantMailOfferModelReply : AssistantModelReply,
    });
    return reply;
  });
  return {
    ...TextGenerationOperations.fromRunner("ClaudeTextGeneration", run),
    answerAssistant,
    sendAssistantMail: (input: AssistantSendMailRequest) => Effect.scoped(sendAssistantMail(input)),
  };
});
