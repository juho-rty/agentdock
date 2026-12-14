import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { PersistenceDecodeError, PersistenceSqlError } from "./Errors.ts";

export type ApnsRegistrationsRepositoryError = PersistenceSqlError | PersistenceDecodeError;

const RegistrationRow = Schema.Struct({
  deviceToken: Schema.String,
  topic: Schema.String,
  environment: Schema.Literals(["production", "sandbox"]),
  labelsJson: Schema.NullOr(Schema.String),
});
export type ApnsRegistrationRow = typeof RegistrationRow.Type;

/** iPhone apps that get alerts through Apple, each tied to the paired session that asked. */
export class ApnsRegistrationsRepository extends Context.Service<
  ApnsRegistrationsRepository,
  {
    /**
     * Saves a device token. The app's previous token from the same session is dropped, so a
     * rotated token never leaves the old one buzzing the same phone twice.
     */
    readonly upsert: (input: {
      readonly deviceToken: string;
      readonly topic: string;
      readonly environment: "production" | "sandbox";
      readonly sessionId: string;
      readonly labelsJson: string | null;
      /** As an ISO instant. */
      readonly now: string;
    }) => Effect.Effect<void, ApnsRegistrationsRepositoryError>;
    readonly remove: (deviceToken: string) => Effect.Effect<void, ApnsRegistrationsRepositoryError>;
    /** Registrations whose session is neither revoked nor expired at `now`, an ISO instant. */
    readonly listDeliverable: (
      now: string,
    ) => Effect.Effect<ReadonlyArray<ApnsRegistrationRow>, ApnsRegistrationsRepositoryError>;
  }
>()("t3/persistence/ApnsRegistrations/ApnsRegistrationsRepository") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const listDeliverableRows = SqlSchema.findAll({
    Request: Schema.String,
    Result: RegistrationRow,
    execute: (now) =>
      sql`
        SELECT r.device_token AS "deviceToken", r.topic AS "topic",
          r.environment AS "environment", r.labels_json AS "labelsJson"
        FROM apns_registrations r
        JOIN auth_sessions a ON a.session_id = r.session_id
        WHERE a.revoked_at IS NULL
          AND a.expires_at > ${now}
        ORDER BY r.created_at, r.device_token
      `,
  });

  return ApnsRegistrationsRepository.of({
    upsert: Effect.fn("ApnsRegistrationsRepository.upsert")(
      function* (input) {
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* sql`
              DELETE FROM apns_registrations
              WHERE session_id = ${input.sessionId}
                AND topic = ${input.topic}
                AND device_token <> ${input.deviceToken}
            `;
            yield* sql`
              INSERT INTO apns_registrations
                (device_token, topic, environment, session_id, labels_json, created_at, updated_at)
              VALUES (${input.deviceToken}, ${input.topic}, ${input.environment},
                ${input.sessionId}, ${input.labelsJson}, ${input.now}, ${input.now})
              ON CONFLICT (device_token) DO UPDATE SET
                topic = excluded.topic,
                environment = excluded.environment,
                session_id = excluded.session_id,
                labels_json = excluded.labels_json,
                updated_at = excluded.updated_at
            `;
          }),
        );
      },
      Effect.mapError(
        (cause) => new PersistenceSqlError({ operation: "upsertApnsRegistration", cause }),
      ),
    ),
    remove: Effect.fn("ApnsRegistrationsRepository.remove")(
      function* (deviceToken) {
        yield* sql`DELETE FROM apns_registrations WHERE device_token = ${deviceToken}`;
      },
      Effect.mapError(
        (cause) => new PersistenceSqlError({ operation: "removeApnsRegistration", cause }),
      ),
    ),
    listDeliverable: Effect.fn("ApnsRegistrationsRepository.listDeliverable")(
      function* (now) {
        return yield* listDeliverableRows(now);
      },
      Effect.mapError((cause): ApnsRegistrationsRepositoryError =>
        Schema.isSchemaError(cause)
          ? PersistenceDecodeError.fromSchemaError("ApnsRegistration", cause)
          : new PersistenceSqlError({ operation: "listApnsRegistrations", cause }),
      ),
    ),
  });
});

export const layer = Layer.effect(ApnsRegistrationsRepository, make);
