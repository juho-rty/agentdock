/**
 * Sends alerts straight to Apple with the owner's APNs key, named by `apns.json` in the
 * server's home. Without that file nothing is sent and phones keep their local alerts.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect's crypto cannot load a PEM key.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp2 from "node:http2";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import {
  ApnsConfigFile,
  apnsCollapseId,
  apnsOrigin,
  apnsPayload,
  apnsRequestHeaders,
  makeProviderToken,
  PROVIDER_TOKEN_MAX_AGE_SECONDS,
  readApnsResponse,
  type ApnsAlert,
  type ApnsVerdict,
  type ApsEnvironment,
} from "./apns.ts";

const APNS_CONFIG_FILE = "apns.json";
const REQUEST_TIMEOUT_MS = 15_000;
const IDLE_SESSION_MAX_MS = 3 * 60_000;
/** No phone holds it: Apple checks the key and topic, then refuses the token itself. */
const PROBE_DEVICE_TOKEN = "0".repeat(64);

export class ApnsSendError extends Schema.TaggedError<ApnsSendError>()("ApnsSendError", {
  message: Schema.String,
}) {}

export interface ApnsKey {
  readonly key: NodeCrypto.KeyObject;
  readonly keyId: string;
  readonly teamId: string;
}

export interface ApnsSendInput {
  readonly deviceToken: string;
  /** The app's bundle ID. */
  readonly topic: string;
  readonly environment: ApsEnvironment;
  readonly alert: ApnsAlert;
  readonly expiresAtSeconds: number;
}

export class ApnsClient extends Context.Service<
  ApnsClient,
  {
    /** False when `apns.json` is missing or names no usable key; `send` then always fails. */
    readonly configured: boolean;
    readonly send: (input: ApnsSendInput) => Effect.Effect<ApnsVerdict, ApnsSendError>;
    /** Whether Apple takes this key for the app in that environment; false when unsure. */
    readonly reaches: (environment: ApsEnvironment, topic: string) => Effect.Effect<boolean>;
  }
>()("t3/push/ApnsClient") {}

export const make = Effect.fn("ApnsClient.make")(function* (options: {
  readonly key: ApnsKey | null;
  /** Tests point this at a local mock; Apple's hosts otherwise. */
  readonly originFor?: (environment: ApsEnvironment) => string;
  /** Force a fresh HTTP/2 connection after this much idle time (negative refreshes every send in tests). */
  readonly maxIdleMs?: number;
}) {
  const { key } = options;
  const originFor = options.originFor ?? apnsOrigin;
  const maxIdleMs = options.maxIdleMs ?? IDLE_SESSION_MAX_MS;
  // Apple asks providers to keep one connection open rather than reconnect per push.
  const sessions = new Map<
    string,
    { readonly session: NodeHttp2.ClientHttp2Session; lastUsedAtMillis: number }
  >();
  let providerToken: { readonly value: string; readonly issuedAt: number } | null = null;

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const entry of sessions.values()) entry.session.close();
      sessions.clear();
    }),
  );

  const sessionFor = (origin: string, nowMillis: number): NodeHttp2.ClientHttp2Session => {
    const existing = sessions.get(origin);
    if (existing !== undefined && !existing.session.closed && !existing.session.destroyed) {
      if (nowMillis - existing.lastUsedAtMillis <= maxIdleMs) {
        existing.lastUsedAtMillis = nowMillis;
        return existing.session;
      }
      sessions.delete(origin);
      existing.session.close();
    }
    const session = NodeHttp2.connect(origin);
    const entry = { session, lastUsedAtMillis: nowMillis };
    const forget = () => {
      if (sessions.get(origin) === entry) sessions.delete(origin);
    };
    session.on("connect", (_connectedSession, socket) => {
      if ("setKeepAlive" in socket && typeof socket.setKeepAlive === "function") {
        socket.setKeepAlive(true, 60_000);
      }
    });
    // A session error with no listener would crash the server; the request reports it.
    session.on("error", forget);
    session.on("goaway", forget);
    session.on("close", forget);
    sessions.set(origin, entry);
    return session;
  };

  const currentProviderToken = Effect.fnUntraced(function* (signingKey: ApnsKey, renew: boolean) {
    const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    if (
      !renew &&
      providerToken !== null &&
      nowSeconds - providerToken.issuedAt < PROVIDER_TOKEN_MAX_AGE_SECONDS
    ) {
      return providerToken.value;
    }
    const value = makeProviderToken({ ...signingKey, issuedAtSeconds: nowSeconds });
    providerToken = { value, issuedAt: nowSeconds };
    return value;
  });

  const post = (input: ApnsSendInput, token: string, nowMillis: number) =>
    Effect.callback<{ readonly status: number; readonly body: string }, ApnsSendError>((resume) => {
      let settled = false;
      const settle = (effect: Effect.Effect<{ status: number; body: string }, ApnsSendError>) => {
        if (settled) return;
        settled = true;
        resume(effect);
      };
      let session: NodeHttp2.ClientHttp2Session;
      let request: NodeHttp2.ClientHttp2Stream;
      try {
        const origin = originFor(input.environment);
        session = sessionFor(origin, nowMillis);
        request = session.request(
          apnsRequestHeaders({
            deviceToken: input.deviceToken,
            providerToken: token,
            topic: input.topic,
            collapseId: apnsCollapseId(input.alert.environmentId, input.alert.threadId),
            expiresAtSeconds: input.expiresAtSeconds,
          }),
        );
      } catch (cause) {
        settle(Effect.fail(new ApnsSendError({ message: String(cause) })));
        return;
      }
      let status = 0;
      const chunks: Array<Buffer> = [];
      request.on("response", (headers) => {
        status = Number(headers[":status"] ?? 0);
      });
      request.on("data", (chunk: Buffer | string) => {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      });
      request.on("end", () => {
        settle(
          status === 0
            ? Effect.fail(
                new ApnsSendError({ message: "the connection closed before APNs answered" }),
              )
            : Effect.succeed({ status, body: Buffer.concat(chunks).toString("utf8") }),
        );
      });
      request.on("error", (error) => {
        settle(Effect.fail(new ApnsSendError({ message: error.message })));
      });
      request.on("close", () => {
        settle(
          Effect.fail(new ApnsSendError({ message: "the connection closed before APNs answered" })),
        );
      });
      request.setTimeout(REQUEST_TIMEOUT_MS, () => {
        // Likely a connection that died while idle; the next push opens a fresh one.
        session.destroy();
        settle(Effect.fail(new ApnsSendError({ message: "APNs did not answer in time" })));
      });
      request.end(apnsPayload(input.alert));
      return Effect.sync(() => {
        if (!request.closed) request.close(NodeHttp2.constants.NGHTTP2_CANCEL);
      });
    });

  const touchSession = Effect.fnUntraced(function* (environment: ApsEnvironment) {
    const current = sessions.get(originFor(environment));
    if (current !== undefined && !current.session.closed && !current.session.destroyed) {
      current.lastUsedAtMillis = yield* Clock.currentTimeMillis;
    }
  });

  // One retry on a fresh connection; a repeat that did arrive replaces the first (collapse id).
  const postWithRetry = (input: ApnsSendInput, token: string) =>
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((nowMillis) =>
        post(input, token, nowMillis).pipe(
          Effect.catchTags({
            ApnsSendError: () =>
              Clock.currentTimeMillis.pipe(
                Effect.flatMap((retryNow) => post(input, token, retryNow)),
              ),
          }),
          Effect.tap(() => touchSession(input.environment)),
        ),
      ),
    );

  const send = Effect.fn("ApnsClient.send")(function* (input: ApnsSendInput) {
    if (key === null) return yield* new ApnsSendError({ message: "APNs is not configured" });
    const first = yield* postWithRetry(input, yield* currentProviderToken(key, false));
    const verdict = readApnsResponse(first.status, first.body);
    if (verdict.kind !== "renew-provider-token") return verdict;
    const retry = yield* postWithRetry(input, yield* currentProviderToken(key, true));
    const retried = readApnsResponse(retry.status, retry.body);
    return retried.kind === "renew-provider-token"
      ? ({ kind: "rejected", reason: "ExpiredProviderToken" } as const)
      : retried;
  });

  // A key can be limited to one APNs environment, and then drops every alert sent to the other.
  const reachable = new Map<string, boolean>();
  const reaches = Effect.fn("ApnsClient.reaches")(function* (
    environment: ApsEnvironment,
    topic: string,
  ) {
    if (key === null) return false;
    const known = reachable.get(`${environment} ${topic}`);
    if (known !== undefined) return known;
    const verdict = yield* send({
      deviceToken: PROBE_DEVICE_TOKEN,
      topic,
      environment,
      alert: { title: "", body: "", environmentId: "", threadId: "" },
      expiresAtSeconds: 0,
    }).pipe(Effect.option);
    // Unreachable: ask again at the next registration.
    if (verdict._tag === "None") return false;
    // Refusing the made-up token means Apple accepted the key and topic.
    const accepted = verdict.value.kind !== "rejected";
    reachable.set(`${environment} ${topic}`, accepted);
    if (verdict.value.kind === "rejected") {
      yield* Effect.logWarning("APNs refused the key for this app; phones keep their own alerts", {
        environment,
        topic,
        reason: verdict.value.reason,
      });
    }
    return accepted;
  });

  return ApnsClient.of({ configured: key !== null, send, reaches });
});

const decodeConfig = Schema.decodeUnknownOption(Schema.fromJsonString(ApnsConfigFile));

/** The key named by `apns.json`, or null with the reason logged. Never logs the key itself. */
const loadApnsKey = Effect.fn("ApnsClient.loadApnsKey")(function* (configPath: string) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(configPath).pipe(Effect.orElseSucceed(() => false)))) {
    yield* Effect.logDebug("APNs push is off: no apns.json", { configPath });
    return null;
  }
  const text = yield* fs.readFileString(configPath).pipe(Effect.option);
  const config = text._tag === "Some" ? decodeConfig(text.value) : text;
  if (config._tag === "None") {
    yield* Effect.logWarning("APNs push is off: apns.json needs keyPath, keyId and teamId", {
      configPath,
    });
    return null;
  }
  const keyPath = config.value.keyPath;
  const pem = yield* fs.readFileString(keyPath).pipe(Effect.option);
  const key =
    pem._tag === "Some"
      ? yield* Effect.try({
          try: () => NodeCrypto.createPrivateKey(pem.value),
          catch: () => new ApnsSendError({ message: "not a private key" }),
        }).pipe(Effect.option)
      : pem;
  if (key._tag === "None" || key.value.asymmetricKeyType !== "ec") {
    yield* Effect.logWarning("APNs push is off: the key file is missing or not an APNs key", {
      keyPath,
    });
    return null;
  }
  yield* Effect.logInfo("APNs push is on", {
    keyId: config.value.keyId,
    teamId: config.value.teamId,
  });
  return { key: key.value, keyId: config.value.keyId, teamId: config.value.teamId };
});

export const layer = Layer.effect(
  ApnsClient,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const key = yield* loadApnsKey(path.join(config.baseDir, APNS_CONFIG_FILE));
    return yield* make({ key });
  }),
);
