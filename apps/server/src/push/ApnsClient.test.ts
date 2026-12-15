// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodeHttp2 from "node:http2";

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import type { ApnsAlert } from "./apns.ts";
import * as ApnsClient from "./ApnsClient.ts";

interface SeenRequest {
  readonly headers: NodeHttp2.IncomingHttpHeaders;
  readonly body: string;
}

type MockAnswer =
  | { readonly status: number; readonly body?: string }
  /** Drops the whole connection mid-request, as a connection that died while idle would. */
  | "drop";

/** A stand-in for Apple's push service, over cleartext HTTP/2; answers are used in order. */
const mockApns = (answers: ReadonlyArray<MockAnswer>) =>
  Effect.acquireRelease(
    Effect.callback<{
      readonly origin: string;
      readonly seen: Array<SeenRequest>;
      readonly sessions: Set<NodeHttp2.ServerHttp2Session>;
      readonly server: NodeHttp2.Http2Server;
    }>((resume) => {
      const seen: Array<SeenRequest> = [];
      const sessions = new Set<NodeHttp2.ServerHttp2Session>();
      let next = 0;
      const server = NodeHttp2.createServer();
      server.on("session", (session) => sessions.add(session));
      server.on("stream", (stream, headers) => {
        const chunks: Array<Buffer> = [];
        stream.on("data", (chunk: Buffer) => chunks.push(chunk));
        stream.on("end", () => {
          seen.push({ headers, body: Buffer.concat(chunks).toString("utf8") });
          const answer = answers[next++] ?? { status: 200 };
          if (answer === "drop") {
            stream.session?.destroy();
            return;
          }
          stream.respond({ ":status": answer.status, "content-type": "application/json" });
          stream.end(answer.body ?? "");
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        resume(Effect.succeed({ origin: `http://127.0.0.1:${port}`, seen, sessions, server }));
      });
    }),
    ({ server, sessions }) =>
      Effect.callback<void>((resume) => {
        for (const session of sessions) session.destroy();
        server.close(() => resume(Effect.void));
      }),
  );

const signingKey = (): ApnsClient.ApnsKey => ({
  key: NodeCrypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey,
  keyId: "ABC123DEFG",
  teamId: "TEAM123456",
});

const alert: ApnsAlert = {
  title: "Approval needed",
  body: "Fix the build",
  environmentId: "env-1",
  threadId: "thread-1",
};

const sendInput = {
  deviceToken: "ab".repeat(32),
  topic: "kr.example.agentdock",
  environment: "production",
  alert,
  expiresAtSeconds: 2_000,
} as const;

it.live("sends an alert with the headers APNs needs, over one connection and one token", () =>
  Effect.gen(function* () {
    const apns = yield* mockApns([]);
    const client = yield* ApnsClient.make({ key: signingKey(), originFor: () => apns.origin });
    assert.isTrue(client.configured);
    assert.deepEqual(yield* client.send(sendInput), { kind: "delivered" });
    assert.deepEqual(yield* client.send(sendInput), { kind: "delivered" });

    const [first, second] = apns.seen;
    assert.include(first!.headers, {
      ":method": "POST",
      ":path": `/3/device/${"ab".repeat(32)}`,
      "apns-topic": "kr.example.agentdock",
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": "2000",
    });
    assert.match(String(first!.headers["apns-collapse-id"]), /^thread-[0-9a-f]{16}$/);
    assert.match(String(first!.headers.authorization), /^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    assert.strictEqual(second!.headers.authorization, first!.headers.authorization);
    assert.strictEqual(apns.sessions.size, 1);
    assert.deepInclude(JSON.parse(first!.body), {
      aps: {
        alert: { title: "Approval needed", body: "Fix the build" },
        sound: "default",
        "thread-id": "env-1",
      },
    });
  }).pipe(Effect.scoped),
);

it.live("renews the provider token once when APNs says it expired", () =>
  Effect.gen(function* () {
    const apns = yield* mockApns([{ status: 403, body: '{"reason":"ExpiredProviderToken"}' }]);
    const client = yield* ApnsClient.make({ key: signingKey(), originFor: () => apns.origin });
    assert.deepEqual(yield* client.send(sendInput), { kind: "delivered" });
    assert.strictEqual(apns.seen.length, 2);
    assert.notStrictEqual(apns.seen[1]!.headers.authorization, apns.seen[0]!.headers.authorization);
  }).pipe(Effect.scoped),
);

it.live("resends once on a fresh connection when the connection drops", () =>
  Effect.gen(function* () {
    const apns = yield* mockApns(["drop"]);
    const client = yield* ApnsClient.make({ key: signingKey(), originFor: () => apns.origin });
    assert.deepEqual(yield* client.send(sendInput), { kind: "delivered" });
    assert.strictEqual(apns.seen.length, 2);
    assert.strictEqual(apns.sessions.size, 2);
  }).pipe(Effect.scoped),
);

it.live("reports a removed app's token as gone", () =>
  Effect.gen(function* () {
    const apns = yield* mockApns([{ status: 410, body: '{"reason":"Unregistered"}' }]);
    const client = yield* ApnsClient.make({ key: signingKey(), originFor: () => apns.origin });
    assert.deepEqual(yield* client.send(sendInput), { kind: "token-gone", reason: "Unregistered" });
  }).pipe(Effect.scoped),
);

it.live("sends nothing without a key", () =>
  Effect.gen(function* () {
    const client = yield* ApnsClient.make({ key: null });
    assert.isFalse(client.configured);
    const error = yield* Effect.flip(client.send(sendInput));
    assert.strictEqual(error._tag, "ApnsSendError");
    assert.isFalse(yield* client.reaches("production", "kr.example.agentdock"));
  }).pipe(Effect.scoped),
);

it.live("asks Apple once per environment whether the key reaches the app", () =>
  Effect.gen(function* () {
    const apns = yield* mockApns([
      { status: 403, body: '{"reason":"BadEnvironmentKeyInToken"}' },
      { status: 400, body: '{"reason":"BadDeviceToken"}' },
      "drop",
      "drop",
    ]);
    const client = yield* ApnsClient.make({ key: signingKey(), originFor: () => apns.origin });
    assert.isFalse(yield* client.reaches("production", "kr.example.agentdock"));
    assert.isTrue(yield* client.reaches("sandbox", "kr.example.agentdock"));
    assert.isFalse(yield* client.reaches("production", "kr.example.agentdock"));
    assert.strictEqual(apns.seen.length, 2);
    assert.strictEqual(apns.seen[0]!.headers[":path"], `/3/device/${"0".repeat(64)}`);

    // An unreachable Apple is not remembered as a refusal.
    assert.isFalse(yield* client.reaches("production", "kr.example.other"));
    assert.isTrue(yield* client.reaches("production", "kr.example.other"));
    assert.strictEqual(apns.seen.length, 5);
  }).pipe(Effect.scoped),
);

it.live("opens a fresh HTTP/2 session once an existing session exceeds maxIdleMs", () =>
  Effect.gen(function* () {
    const apns = yield* mockApns([]);
    const client = yield* ApnsClient.make({
      key: signingKey(),
      originFor: () => apns.origin,
      maxIdleMs: -1,
    });
    assert.deepEqual(yield* client.send(sendInput), { kind: "delivered" });
    assert.deepEqual(yield* client.send(sendInput), { kind: "delivered" });
    assert.strictEqual(apns.seen.length, 2);
    assert.strictEqual(apns.sessions.size, 2);
  }).pipe(Effect.scoped),
);
