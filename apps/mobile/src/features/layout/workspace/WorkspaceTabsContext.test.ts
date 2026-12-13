import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import type { Preferences } from "../../../persistence/mobile-preferences";
import { resolveWorkspaceTabsSelection } from "./WorkspaceTabsContext";
import { initialWorkspaceTabsState, workspaceTabsReducer } from "./workspace-tabs-state";

vi.mock("../../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  updateMobilePreferencesAtom: {},
}));

const saved = (preferences: Preferences) => AsyncResult.success(preferences);

describe("the tab the app opens on", () => {
  it("is the Assistant, the leftmost tab of a new install", () => {
    const state = resolveWorkspaceTabsSelection(initialWorkspaceTabsState(), saved({}), true);
    expect(state.selectedTab).toBe("assistant");
  });

  it("is whichever tab the user put leftmost, or the first one left shown", () => {
    const launch = initialWorkspaceTabsState();
    const moved = saved({ navigationTabOrder: ["usage", "assistant", "threads"] });
    expect(resolveWorkspaceTabsSelection(launch, moved, true).selectedTab).toBe("usage");
    const hidden = saved({ hiddenNavigationTabs: ["assistant"] });
    expect(resolveWorkspaceTabsSelection(launch, hidden, true).selectedTab).toBe("threads");
  });

  it("gives way to a page a link opened, and to a tab the user chose", () => {
    const linked = initialWorkspaceTabsState("pullRequests");
    expect(resolveWorkspaceTabsSelection(linked, saved({}), false).selectedTab).toBe(
      "pullRequests",
    );
    const chosen = workspaceTabsReducer(initialWorkspaceTabsState(), {
      type: "select",
      tab: "usage",
    });
    expect(resolveWorkspaceTabsSelection(chosen, saved({}), true).selectedTab).toBe("usage");
  });
});
