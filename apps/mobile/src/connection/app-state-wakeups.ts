import type { Wakeups } from "@t3tools/client-runtime/connection";

const MOBILE_LONG_BACKGROUND_AFTER_MS = 10_000;

export type MobileApplicationActiveWakeup = Extract<
  Wakeups.ConnectionWakeup,
  "application-active-probe" | "application-active-long"
>;

export function mobileApplicationActiveWakeup(
  backgroundedAtMs: number | null,
  activeAtMs: number,
): MobileApplicationActiveWakeup {
  return backgroundedAtMs !== null &&
    activeAtMs - backgroundedAtMs >= MOBILE_LONG_BACKGROUND_AFTER_MS
    ? "application-active-long"
    : "application-active-probe";
}

/**
 * Tracks AppState transitions so only a real `background -> active` resume emits a wakeup,
 * ignoring `active -> inactive -> active` overlays such as Control Center or Notification Center.
 */
export function createMobileAppStateWakeupTracker(
  initialState: string | null | undefined,
  initialNowMs: number,
): {
  readonly onAppStateChange: (
    nextState: string,
    nowMs: number,
  ) => MobileApplicationActiveWakeup | null;
} {
  let sawBackground = initialState === "background";
  let backgroundedAtMs: number | null = sawBackground ? initialNowMs : null;

  return {
    onAppStateChange(nextState: string, nowMs: number): MobileApplicationActiveWakeup | null {
      if (nextState === "background") {
        sawBackground = true;
        backgroundedAtMs = nowMs;
        return null;
      }
      if (nextState === "active" && sawBackground) {
        const wakeup = mobileApplicationActiveWakeup(backgroundedAtMs, nowMs);
        sawBackground = false;
        backgroundedAtMs = null;
        return wakeup;
      }
      return null;
    },
  };
}
