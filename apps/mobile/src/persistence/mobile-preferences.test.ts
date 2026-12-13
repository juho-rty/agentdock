import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

const secureStore = vi.hoisted(() => new Map<string, string>());

// Without SQLite the store keeps preferences in secure storage, which this map stands in for.
vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: () => Promise.reject(new Error("SQLite is not available in tests")),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => secureStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    secureStore.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    secureStore.delete(key);
  },
}));

import * as MobileDatabase from "./mobile-database";
import * as MobilePreferences from "./mobile-preferences";
import * as MobileSecureStorage from "./mobile-secure-storage";

const store = MobilePreferences.layer.pipe(
  Layer.provide(Layer.mergeAll(MobileDatabase.layer, MobileSecureStorage.layer)),
);

function savedEarlier(preferences: object | null) {
  secureStore.clear();
  if (preferences === null) return;
  secureStore.set(
    "t3code.preferences.fallback",
    JSON.stringify({ payload: JSON.stringify(preferences), updatedAt: 1 }),
  );
}

describe("mobile preferences tab order", () => {
  it.effect("moves the Assistant to the front of an order saved before it led, once", () =>
    Effect.gen(function* () {
      savedEarlier({
        navigationTabOrder: ["threads", "assistant", "usage", "pullRequests", "issues"],
      });
      const preferences = yield* MobilePreferences.MobilePreferencesStore;
      const leading = ["assistant", "threads", "usage", "pullRequests", "issues"];
      expect((yield* preferences.load).navigationTabOrder).toEqual(leading);

      // Saving another setting keeps it in front.
      yield* preferences.savePatch({ baseFontSize: 18 });
      expect((yield* preferences.load).navigationTabOrder).toEqual(leading);

      // An order the user arranges afterwards stays theirs, through later saves too.
      const arranged = ["threads", "assistant", "usage", "pullRequests", "issues"];
      yield* preferences.savePatch({
        navigationTabOrder: arranged,
        navigationTabOrderRevision: MobilePreferences.NAVIGATION_TAB_ORDER_REVISION,
      });
      yield* preferences.savePatch({ baseFontSize: 17 });
      expect((yield* preferences.load).navigationTabOrder).toEqual(arranged);
    }).pipe(Effect.provide(store)),
  );

  it.effect("puts the Assistant first in an order saved before it existed", () =>
    Effect.gen(function* () {
      savedEarlier({ navigationTabOrder: ["usage", "threads", "pullRequests", "issues"] });
      const preferences = yield* MobilePreferences.MobilePreferencesStore;
      expect((yield* preferences.load).navigationTabOrder).toEqual([
        "assistant",
        "usage",
        "threads",
        "pullRequests",
        "issues",
      ]);
    }).pipe(Effect.provide(store)),
  );

  it.effect("keeps a reset order empty and a fresh install's arrangement as saved", () =>
    Effect.gen(function* () {
      savedEarlier({ navigationTabOrder: [] });
      const preferences = yield* MobilePreferences.MobilePreferencesStore;
      expect((yield* preferences.load).navigationTabOrder).toEqual([]);

      savedEarlier(null);
      const arranged = ["usage", "threads", "assistant", "pullRequests", "issues"];
      yield* preferences.savePatch({
        navigationTabOrder: arranged,
        navigationTabOrderRevision: MobilePreferences.NAVIGATION_TAB_ORDER_REVISION,
      });
      expect((yield* preferences.load).navigationTabOrder).toEqual(arranged);
    }).pipe(Effect.provide(store)),
  );
});
