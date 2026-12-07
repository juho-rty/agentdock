import { describe, expect, it } from "vite-plus/test";

import { createMobileAppStateWakeupTracker } from "./app-state-wakeups";

describe("createMobileAppStateWakeupTracker", () => {
  it("ignores active -> inactive -> active transitions without entering background", () => {
    const tracker = createMobileAppStateWakeupTracker("active", 1_000);
    expect(tracker.onAppStateChange("inactive", 2_000)).toBeNull();
    expect(tracker.onAppStateChange("active", 3_000)).toBeNull();
  });

  it("emits probe after short background and long wakeup after >= 10s in background", () => {
    const tracker = createMobileAppStateWakeupTracker("active", 1_000);
    expect(tracker.onAppStateChange("inactive", 2_000)).toBeNull();
    expect(tracker.onAppStateChange("background", 2_500)).toBeNull();
    expect(tracker.onAppStateChange("active", 5_000)).toBe("application-active-probe");

    // Subsequent inactive -> active without background stays silent.
    expect(tracker.onAppStateChange("inactive", 6_000)).toBeNull();
    expect(tracker.onAppStateChange("active", 7_000)).toBeNull();

    // Long background emits application-active-long.
    expect(tracker.onAppStateChange("background", 10_000)).toBeNull();
    expect(tracker.onAppStateChange("active", 20_500)).toBe("application-active-long");
  });

  it("emits wakeup on first active transition when launched in background", () => {
    const tracker = createMobileAppStateWakeupTracker("background", 1_000);
    expect(tracker.onAppStateChange("active", 3_000)).toBe("application-active-probe");
  });
});
