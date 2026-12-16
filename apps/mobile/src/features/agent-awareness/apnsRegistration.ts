import type { ApnsRegistrationInput, EnvironmentId } from "@t3tools/contracts";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { createEnvironmentCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { msg } from "gt-react-native";
import { Platform } from "react-native";

import { connectionAtomRuntime } from "../../connection/runtime";
import { m } from "../../i18n/messages";
import { mobilePreferencesAtom } from "../../state/preferences";
import { workspaceConnections } from "../../state/workspace";
import {
  coveredEnvironments,
  orderForApns,
  syncApnsRegistrations,
  type ApnsCoverage,
} from "./apnsRegistrationPlan";
import { resolveApsEnvironment } from "./registrationPayload";

const REQUEST_TIMEOUT_MS = 10_000;
// A failed request is tried again a few times, then waits for the next change.
const RETRY_DELAYS_MS = [15_000, 60_000, 240_000];
const PREFERRED_HOST = process.env.EXPO_PUBLIC_AGENTDOCK_ASSISTANT_ENVIRONMENT;

const registerCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "environment-data:server:push-apns-register",
  execute: (input: ApnsRegistrationInput) =>
    executeConnectedEnvironmentHttpRequest({
      group: "webPush",
      method: "POST",
      url: (urls) => urls.apnsRegister(),
      timeoutMs: REQUEST_TIMEOUT_MS,
      request: ({ client, headers }) => client.apnsRegister({ headers, payload: input }),
    }),
});

const unregisterCommand = createEnvironmentCommand(connectionAtomRuntime, {
  label: "environment-data:server:push-apns-unregister",
  execute: (input: { readonly deviceToken: string }) =>
    executeConnectedEnvironmentHttpRequest({
      group: "webPush",
      method: "POST",
      url: (urls) => urls.apnsUnregister(),
      timeoutMs: REQUEST_TIMEOUT_MS,
      request: ({ client, headers }) => client.apnsUnregister({ headers, payload: input }),
    }),
});

let covered: ReadonlySet<EnvironmentId> = new Set();

/** True when a computer alerts the closed app for this environment, so the phone stays quiet. */
export function isAlertedThroughApns(environmentId: EnvironmentId): boolean {
  return covered.has(environmentId);
}

/** Builds that carry the push entitlement: TestFlight, and dev builds made to test it. */
export function supportsDirectApnsPush(): boolean {
  return Platform.OS === "ios" && Constants.expoConfig?.extra?.iosApnsPush === true;
}

/**
 * Hands the phone's APNs token to every connected computer, and takes it back when thread
 * notifications are turned off. A computer holding the owner's APNs key then alerts the phone
 * while the app is closed, for itself and the computers it links to.
 */
export function installApnsRegistration(registry: AtomRegistry.AtomRegistry): () => void {
  const topic = Constants.expoConfig?.ios?.bundleIdentifier;
  if (!supportsDirectApnsPush() || topic === undefined) return () => {};
  const environment = resolveApsEnvironment(Constants.expoConfig?.extra?.appVariant);
  let disposed = false;
  let deviceToken: string | null = null;
  let answers: ReadonlyMap<EnvironmentId, ApnsCoverage> = new Map();
  let connected = new Set<EnvironmentId>();
  let lastEnabled: boolean | null = null;
  let running = false;
  let again = false;
  let retries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const run = async () => {
    const preferences = registry.get(mobilePreferencesAtom);
    if (deviceToken === null || !AsyncResult.isSuccess(preferences)) return;
    const token = deviceToken;
    const enabled = preferences.value.threadNotificationsEnabled !== false;
    lastEnabled = enabled;
    const labels = {
      approval: m(msg("Approval needed")),
      input: m(msg("Input needed")),
      completed: m(msg("Thread completed")),
      failed: m(msg("Thread failed")),
      assistant: m(msg("Assistant", { $context: "Assistant notification title" })),
      assistantCompleted: m(msg("New reply")),
      assistantFailed: m(msg("Failed")),
    };
    // The computer checks the session's scopes itself; ones still loading here would skip it.
    const { answers: next, failed } = await syncApnsRegistrations({
      environmentIds: orderForApns([...connected], PREFERRED_HOST),
      enabled,
      previous: answers,
      register: async (environmentId) => {
        const result = await runAtomCommand(
          registry,
          registerCommand,
          { environmentId, input: { deviceToken: token, topic, environment, labels } },
          // A computer on an older version has no such endpoint; it keeps the phone's own alerts.
          { reportFailure: false },
        );
        return AsyncResult.isSuccess(result) ? result.value : null;
      },
      unregister: async (environmentId) => {
        await runAtomCommand(
          registry,
          unregisterCommand,
          { environmentId, input: { deviceToken: token } },
          { reportFailure: false },
        );
      },
    });
    if (disposed) return;
    answers = next;
    covered = coveredEnvironments(next);
    const delay = failed ? RETRY_DELAYS_MS[retries] : undefined;
    if (delay === undefined || retryTimer !== undefined) return;
    retries += 1;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      sync({ retry: true });
    }, delay);
  };

  const sync = ({ retry = false } = {}) => {
    if (!retry) {
      retries = 0;
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
    if (running) {
      again = true;
      return;
    }
    running = true;
    void run()
      .catch(() => undefined)
      .finally(() => {
        running = false;
        if (again && !disposed) {
          again = false;
          sync();
        }
      });
  };

  const acceptToken = (token: Notifications.DevicePushToken) => {
    if (token.type !== "ios" || typeof token.data !== "string") return;
    const next = token.data.toLowerCase();
    if (next === deviceToken) return;
    deviceToken = next;
    sync();
  };

  // Fails without the push entitlement; the phone then keeps its own alerts.
  void Notifications.getDevicePushTokenAsync()
    .then(acceptToken)
    .catch(() => undefined);
  const tokenSubscription = Notifications.addPushTokenListener(acceptToken);

  const unsubscribeEnvironments = registry.subscribe(
    workspaceConnections.environmentsAtom,
    (environments) => {
      const nextConnected = new Set(
        environments
          .filter((entry) => entry.isEnabled && entry.connectionState === "connected")
          .map((entry) => entry.environmentId),
      );
      const changed =
        nextConnected.size !== connected.size ||
        [...nextConnected].some((id) => !connected.has(id));
      connected = nextConnected;
      if (changed) sync();
    },
    { immediate: true },
  );

  const unsubscribePreferences = registry.subscribe(mobilePreferencesAtom, (preferences) => {
    if (!AsyncResult.isSuccess(preferences)) return;
    if ((preferences.value.threadNotificationsEnabled !== false) !== lastEnabled) sync();
  });

  return () => {
    disposed = true;
    clearTimeout(retryTimer);
    tokenSubscription.remove();
    unsubscribeEnvironments();
    unsubscribePreferences();
  };
}
