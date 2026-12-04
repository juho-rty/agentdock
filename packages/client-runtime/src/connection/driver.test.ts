import { EnvironmentId, type ServerConfig } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as RpcSession from "../rpc/session.ts";
import type { ConnectionCatalogEntry } from "./catalog.ts";
import * as ConnectionDriver from "./driver.ts";
import { ConnectionTransientError, SshConnectionTarget, type PreparedConnection } from "./model.ts";
import * as ConnectionResolver from "./resolver.ts";

const sshTarget = (connectionId: string) =>
  new SshConnectionTarget({
    environmentId: EnvironmentId.make("environment-1"),
    label: "Test environment",
    connectionId,
  });

const ENTRY: ConnectionCatalogEntry = {
  target: sshTarget("ssh-first"),
  profile: Option.none(),
  enabled: true,
  alternateRoutes: [{ target: sshTarget("ssh-second"), profile: Option.none() }],
};

describe("ConnectionDriver", () => {
  it.effect("reports preparing before each route it prepares", () =>
    Effect.gen(function* () {
      const stages = yield* Ref.make<ReadonlyArray<string>>([]);
      const driver = yield* ConnectionDriver.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(ConnectionResolver.ConnectionResolver)({
              prepare: (entry) =>
                Effect.succeed({
                  environmentId: entry.target.environmentId,
                  label: entry.target.label,
                  httpBaseUrl: "http://127.0.0.1:1",
                  socketUrl: "ws://127.0.0.1:1/ws",
                  httpAuthorization: null,
                  target: entry.target,
                } satisfies PreparedConnection),
            }),
            Layer.mock(RpcSession.RpcSessionFactory)({
              connect: () =>
                Effect.fail(
                  new ConnectionTransientError({ reason: "transport", detail: "Socket closed." }),
                ),
            }),
            Layer.mock(RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization)({
              forgetConnection: () => Effect.void,
            }),
            // SSH routes have no HTTP check, so the driver never sends a request.
            FetchHttpClient.layer,
          ),
        ),
      );

      yield* driver
        .connect(ENTRY, (progress) => Ref.update(stages, (all) => [...all, progress.stage]))
        .pipe(Effect.scoped, Effect.flip);

      expect(yield* Ref.get(stages)).toEqual([
        "preparing",
        "preparing",
        "opening",
        "preparing",
        "opening",
      ]);
    }),
  );

  it.effect(
    "forgets a host whose socket failed before ready and confirms the one that connected",
    () =>
      Effect.gen(function* () {
        const outcomes = yield* Ref.make<ReadonlyArray<string>>([]);
        const record = (outcome: string) => Ref.update(outcomes, (all) => [...all, outcome]);
        const live = { environmentId: EnvironmentId.make("environment-1"), serverVersion: "live" };
        const driver = yield* ConnectionDriver.make.pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(ConnectionResolver.ConnectionResolver)({
                prepare: (entry) =>
                  Effect.succeed({
                    environmentId: entry.target.environmentId,
                    label: entry.target.label,
                    httpBaseUrl: "http://127.0.0.1:1",
                    socketUrl: `ws://127.0.0.1:1/ws?route=${entry.target._tag === "SshConnectionTarget" ? entry.target.connectionId : ""}`,
                    httpAuthorization: null,
                    target: entry.target,
                  } satisfies PreparedConnection),
              }),
              Layer.mock(RpcSession.RpcSessionFactory)({
                connect: (prepared) =>
                  prepared.socketUrl.endsWith("ssh-first")
                    ? Effect.fail(
                        new ConnectionTransientError({ reason: "transport", detail: "Closed." }),
                      )
                    : Effect.succeed({
                        ready: Effect.void,
                        initialConfig: Effect.succeed({
                          environment: live,
                        } as unknown as ServerConfig),
                      } as unknown as RpcSession.RpcSession),
              }),
              Layer.mock(RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization)({
                confirmConnection: (prepared) =>
                  record(`confirm ${prepared.socketUrl} ${prepared.descriptor?.serverVersion}`),
                forgetConnection: (prepared) => record(`forget ${prepared.socketUrl}`),
              }),
              FetchHttpClient.layer,
            ),
          ),
        );

        yield* driver.connect(ENTRY, () => Effect.void).pipe(Effect.scoped);

        expect(yield* Ref.get(outcomes)).toEqual([
          "forget ws://127.0.0.1:1/ws?route=ssh-first",
          "confirm ws://127.0.0.1:1/ws?route=ssh-second live",
        ]);
      }),
  );
});
