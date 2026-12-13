import { describe, expect, it } from "vite-plus/test";
import {
  LITE_DEFAULT_HIDDEN_TABS,
  NAVIGATION_TAB_ORDER,
  navigationCustomizationAvailable,
  moveNavigationTab,
  overflowNavigationTabs,
  enabledNavigationTabs,
  resolveEffectiveHiddenNavigationTabs,
  settingsOverflowNavigationTabs,
  sharedSlotAbsentee,
  toggleNavigationTabVisibility,
  resolveSelectedNavigationTab,
  resolveNavigationTabOrder,
  selectedNavigationTab,
  visibleNavigationTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("enables customization when three or more sections are registered", () => {
    expect(navigationCustomizationAvailable()).toBe(true);
    expect(navigationCustomizationAvailable(2)).toBe(false);
    expect(navigationCustomizationAvailable(3)).toBe(true);
    expect(navigationCustomizationAvailable(4)).toBe(true);
    expect(navigationCustomizationAvailable(5)).toBe(true);
    expect(navigationCustomizationAvailable(6)).toBe(true);
  });

  it("toggles Lite default-hidden tabs cleanly from undefined initial state without inversion", () => {
    expect(resolveEffectiveHiddenNavigationTabs(undefined, true)).toEqual(LITE_DEFAULT_HIDDEN_TABS);
    expect(resolveEffectiveHiddenNavigationTabs(undefined, false)).toEqual([]);
    // Unhiding pullRequests on a fresh Lite install keeps issues hidden and enables pullRequests.
    const afterShowingPrs = toggleNavigationTabVisibility(undefined, "pullRequests", true);
    expect(afterShowingPrs).toEqual(["issues"]);
    // Unhiding issues next leaves no hidden tabs.
    expect(toggleNavigationTabVisibility(afterShowingPrs, "issues", true)).toEqual([]);
  });

  it("exposes Pull Requests and Issues as Settings overflow rows when hidden from the bottom bar in Lite mode", () => {
    expect(
      settingsOverflowNavigationTabs(undefined, ["pullRequests", "issues"], { liteBuild: true }),
    ).toEqual(["pullRequests", "issues"]);
    expect(settingsOverflowNavigationTabs(undefined, ["issues"], { liteBuild: true })).toEqual([
      "issues",
    ]);
    expect(
      settingsOverflowNavigationTabs(undefined, ["pullRequests", "issues"], { liteBuild: false }),
    ).toEqual([]);
  });

  it("fills missing sections and drops removed placeholders, duplicates, and Settings", () => {
    expect(
      resolveNavigationTabOrder(["usage", "home", "inbox", "settings", "usage", null]),
    ).toEqual(["assistant", "usage", "threads", "pullRequests", "issues"]);
    expect(resolveNavigationTabOrder()).toEqual(NAVIGATION_TAB_ORDER);
  });

  it("leads with the Assistant, adding it first to an older saved order without moving the rest", () => {
    expect(NAVIGATION_TAB_ORDER[0]).toBe("assistant");
    const oldOrder = ["issues", "usage", "threads", "pullRequests"];
    expect(resolveNavigationTabOrder(oldOrder)).toEqual(["assistant", ...oldOrder]);
    // Where the user moved it stays theirs.
    const moved = ["threads", "pullRequests", "assistant", "issues", "usage"];
    expect(resolveNavigationTabOrder(moved)).toEqual(moved);
    expect(visibleNavigationTabs(undefined, LITE_DEFAULT_HIDDEN_TABS)).toEqual([
      "assistant",
      "threads",
      "usage",
    ]);
    expect(selectedNavigationTab(undefined, "assistant", false, ["assistant"])).toBe("settings");
  });

  it("gives the shared slot to the open list, or else the one opened last", () => {
    expect(sharedSlotAbsentee("issues", "pullRequests")).toBe("pullRequests");
    expect(sharedSlotAbsentee("pullRequests", "issues")).toBe("issues");
    expect(sharedSlotAbsentee("threads", "issues")).toBe("pullRequests");
    expect(sharedSlotAbsentee("usage", undefined)).toBe("issues");
  });

  it("moves a section without changing the relative order of the others", () => {
    for (const tab of NAVIGATION_TAB_ORDER) {
      for (let position = 0; position < NAVIGATION_TAB_ORDER.length; position++) {
        const order = moveNavigationTab(NAVIGATION_TAB_ORDER, tab, position);
        expect(order[position]).toBe(tab);
        expect(order.filter((other) => other !== tab)).toEqual(
          NAVIGATION_TAB_ORDER.filter((other) => other !== tab),
        );
      }
    }
  });

  it("fits every visible section with either shared tab and keeps Settings selected during editing", () => {
    const hidden = [sharedSlotAbsentee("assistant", undefined)];
    expect(visibleNavigationTabs(undefined, hidden)).toEqual([
      "assistant",
      "threads",
      "pullRequests",
      "usage",
    ]);
    expect(visibleNavigationTabs(undefined, ["pullRequests"])).toEqual([
      "assistant",
      "threads",
      "issues",
      "usage",
    ]);
    expect(overflowNavigationTabs(undefined, hidden)).toEqual([]);
    expect(selectedNavigationTab(undefined, "threads", true)).toBe("settings");
    expect(selectedNavigationTab(undefined, "usage", false, hidden)).toBe("usage");
    expect(selectedNavigationTab(undefined, "usage", false, [], 2)).toBe("settings");
  });

  it("removes hidden sections from navigation and restores their saved positions", () => {
    const order = moveNavigationTab(undefined, "usage", 0);
    const hidden = toggleNavigationTabVisibility([], "usage");
    expect(enabledNavigationTabs(order, hidden)).toEqual([
      "assistant",
      "threads",
      "pullRequests",
      "issues",
    ]);
    expect(toggleNavigationTabVisibility(hidden, "usage")).toEqual([]);
    expect(visibleNavigationTabs(order, [], 5)).toEqual(order);
    expect(enabledNavigationTabs(undefined, ["home", "inbox", "settings"])).toEqual(
      NAVIGATION_TAB_ORDER,
    );
  });

  it("falls back when the selected section is hidden, including when all are hidden", () => {
    expect(resolveSelectedNavigationTab(undefined, ["assistant"], "assistant")).toBe("threads");
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "threads")).toBe("assistant");
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "usage")).toBe("usage");
    expect(
      resolveSelectedNavigationTab(undefined, NAVIGATION_TAB_ORDER, "threads"),
    ).toBeUndefined();
  });
});
