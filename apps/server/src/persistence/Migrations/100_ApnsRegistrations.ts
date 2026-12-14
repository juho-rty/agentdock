import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // One row per installed iPhone app that asked for push alerts through Apple. The topic is
  // the app's bundle ID, the environment picks Apple's production or sandbox servers, and the
  // labels are the phone's own words for each kind of alert. The session is the paired phone;
  // a revoked session gets no pushes.
  yield* sql`
    CREATE TABLE IF NOT EXISTS apns_registrations (
      device_token TEXT PRIMARY KEY,
      topic TEXT NOT NULL,
      environment TEXT NOT NULL,
      session_id TEXT NOT NULL,
      labels_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_apns_registrations_session
    ON apns_registrations(session_id)
  `;
});
