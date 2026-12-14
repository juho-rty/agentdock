import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ApnsRegistrations from "./ApnsRegistrations.ts";
import * as SqlitePersistence from "./Sqlite.ts";

const layer = ApnsRegistrations.layer.pipe(
  Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
);

const NOW = "2026-12-14T00:00:00.000Z";
const TOPIC = "kr.example.agentdock";
const token = (digit: string) => digit.repeat(64);

const addSession = Effect.fn(function* (
  sessionId: string,
  options: { readonly expiresAt?: string; readonly revokedAt?: string } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at, revoked_at)
    VALUES (${sessionId}, 'phone', '[]', 'bearer-session-token', ${NOW},
      ${options.expiresAt ?? "2027-01-01T00:00:00.000Z"}, ${options.revokedAt ?? null})
  `;
});

const register = (deviceToken: string, sessionId: string, topic = TOPIC) =>
  Effect.flatMap(ApnsRegistrations.ApnsRegistrationsRepository, (repository) =>
    repository.upsert({
      deviceToken,
      topic,
      environment: "production",
      sessionId,
      labelsJson: null,
      now: NOW,
    }),
  );

const deliverableTokens = Effect.flatMap(
  ApnsRegistrations.ApnsRegistrationsRepository,
  (repository) => repository.listDeliverable(NOW),
).pipe(Effect.map((rows) => rows.map((row) => row.deviceToken)));

it.effect("a rotated token replaces the app's old one, but other phones and apps keep theirs", () =>
  Effect.gen(function* () {
    yield* addSession("phone-a");
    yield* addSession("phone-b");
    yield* register(token("a"), "phone-a");
    yield* register(token("b"), "phone-b");
    yield* register(token("c"), "phone-a", "kr.example.other");
    yield* register(token("d"), "phone-a");
    assert.deepEqual([...(yield* deliverableTokens)].sort(), [token("b"), token("c"), token("d")]);
  }).pipe(Effect.provide(layer)),
);

it.effect("a token registered again moves to the session that sent it", () =>
  Effect.gen(function* () {
    yield* addSession("old-pairing", { revokedAt: NOW });
    yield* addSession("new-pairing");
    yield* register(token("a"), "old-pairing");
    assert.deepEqual(yield* deliverableTokens, []);
    yield* register(token("a"), "new-pairing");
    assert.deepEqual(yield* deliverableTokens, [token("a")]);
  }).pipe(Effect.provide(layer)),
);

it.effect("revoked or expired sessions get nothing, and removed tokens are gone", () =>
  Effect.gen(function* () {
    const repository = yield* ApnsRegistrations.ApnsRegistrationsRepository;
    yield* addSession("live");
    yield* addSession("revoked", { revokedAt: NOW });
    yield* addSession("expired", { expiresAt: "2026-12-13T00:00:00.000Z" });
    yield* register(token("a"), "live");
    yield* register(token("b"), "revoked");
    yield* register(token("c"), "expired");
    assert.deepEqual(yield* deliverableTokens, [token("a")]);
    yield* repository.remove(token("a"));
    assert.deepEqual(yield* deliverableTokens, []);
  }).pipe(Effect.provide(layer)),
);
