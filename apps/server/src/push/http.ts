import { AuthOrchestrationReadScope, EnvironmentHttpApi } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import {
  annotateEnvironmentRequest,
  failEnvironmentInternal,
  failEnvironmentInvalidRequest,
  requireEnvironmentScope,
} from "../auth/http.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as ApnsRegistrations from "../persistence/ApnsRegistrations.ts";
import * as WebPushSubscriptions from "../persistence/WebPushSubscriptions.ts";
import { encodeApnsLabels } from "./apns.ts";
import * as ApnsClient from "./ApnsClient.ts";
import { getOrCreateVapidKeyPair } from "./vapidKeys.ts";
import { isAllowedPushEndpoint, isValidSubscriptionKeys } from "./webPush.ts";

// Anyone who may read threads may be told about them; a push says no more than the thread list.
const SCOPE = AuthOrchestrationReadScope;

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "webPush",
  Effect.fnUntraced(function* (handlers) {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const subscriptions = yield* WebPushSubscriptions.WebPushSubscriptionsRepository;
    const registrations = yield* ApnsRegistrations.ApnsRegistrationsRepository;
    const apns = yield* ApnsClient.ApnsClient;
    const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
    const peerLinks = yield* PeerLinks.PeerLinks;

    // WebPushNotifier also announces what reachable linked environments report, so the phone
    // can leave those to this server too.
    const announcedEnvironmentIds = Effect.gen(function* () {
      const self = yield* serverEnvironment.getEnvironmentId;
      if (!(yield* peerLinks.enabled)) return [self];
      const links = yield* peerLinks.list.pipe(Effect.orElseSucceed(() => []));
      return [
        self,
        ...links.filter((link) => link.status === "reachable").map((link) => link.environmentId),
      ];
    });

    return handlers
      .handle(
        "vapidPublicKey",
        Effect.fn("environment.webPush.vapidPublicKey")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(SCOPE);
          const keys = yield* getOrCreateVapidKeyPair(secrets).pipe(
            Effect.catch((error) => failEnvironmentInternal("internal_error", error)),
          );
          return { publicKey: keys.publicKey };
        }),
      )
      .handle(
        "subscribe",
        Effect.fn("environment.webPush.subscribe")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          const session = yield* requireEnvironmentScope(SCOPE);
          const { endpoint, keys } = args.payload;
          if (!isAllowedPushEndpoint(endpoint) || !isValidSubscriptionKeys(keys)) {
            return yield* failEnvironmentInvalidRequest("invalid_command");
          }
          yield* subscriptions
            .upsert({
              endpoint,
              p256dh: keys.p256dh,
              auth: keys.auth,
              sessionId: session.sessionId,
              createdAt: DateTime.formatIso(yield* DateTime.now),
            })
            .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
        }),
      )
      .handle(
        "unsubscribe",
        Effect.fn("environment.webPush.unsubscribe")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(SCOPE);
          yield* subscriptions
            .remove(args.payload.endpoint)
            .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
        }),
      )
      .handle(
        "apnsRegister",
        Effect.fn("environment.webPush.apnsRegister")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          const session = yield* requireEnvironmentScope(SCOPE);
          if (!apns.configured) return { delivering: false, environmentIds: [] };
          const { deviceToken, topic, environment, labels } = args.payload;
          const token = deviceToken.toLowerCase();
          if (!(yield* apns.reaches(environment, topic))) {
            yield* registrations
              .remove(token)
              .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
            return { delivering: false, environmentIds: [] };
          }
          const now = DateTime.formatIso(yield* DateTime.now);
          yield* encodeApnsLabels(labels).pipe(
            Effect.flatMap((labelsJson) =>
              registrations.upsert({
                deviceToken: token,
                topic,
                environment,
                sessionId: session.sessionId,
                labelsJson,
                now,
              }),
            ),
            Effect.catch((error) => failEnvironmentInternal("internal_error", error)),
          );
          return { delivering: true, environmentIds: yield* announcedEnvironmentIds };
        }),
      )
      .handle(
        "apnsUnregister",
        Effect.fn("environment.webPush.apnsUnregister")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(SCOPE);
          yield* registrations
            .remove(args.payload.deviceToken.toLowerCase())
            .pipe(Effect.catch((error) => failEnvironmentInternal("internal_error", error)));
        }),
      );
  }),
);
