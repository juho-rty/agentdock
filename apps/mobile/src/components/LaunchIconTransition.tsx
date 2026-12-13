import { useEffect, useState, useSyncExternalStore } from "react";
import {
  AccessibilityInfo,
  Animated,
  Appearance,
  Easing,
  Image,
  Platform,
  StyleSheet,
  useAnimatedValue,
  useWindowDimensions,
} from "react-native";

import { AGENTDOCK_ROUNDED_ICON_SOURCE } from "./brandAssets";

// The native splash (app.config.ts): the rounded icon at 220pt, centered on a plain background.
const SPLASH_ICON_SIZE = 220;
const SPLASH_BACKGROUND = { light: "#ffffff", dark: "#0a0a0a" } as const;
// Read at launch, before an in-app appearance override: the native splash follows the system.
const launchScheme = Appearance.getColorScheme();
const REVEAL_MS = 420;
const REDUCED_MOTION_REVEAL_MS = 220;
const REVEAL_SCALE = 1.2;
// After the splash hides, the UI thread still has to mount and draw the first screen, and a
// reveal started during that work freezes midway. A native-driven tick of this length ends only
// once that thread draws frames again, so the icon waits on the splash background until then.
const SETTLE_MS = 160;
// A navigator that never reports ready must not keep the overlay on screen.
const NAVIGATION_WAIT_MS = 2_000;
const STEADY = { inputRange: [0, 1], outputRange: [1, 1] };

/** A launch milestone that happens once. */
function milestone(reached: boolean) {
  const listeners = new Set<() => void>();
  return {
    get: () => reached,
    reach: () => {
      if (reached) return;
      reached = true;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const splashHidden = milestone(false);
const navigationReady = milestone(false);
// Without the overlay there is no icon to wait for.
const iconShown = milestone(skipped());

/** Lets the reveal start once the native splash, which the overlay covers exactly, is gone. */
export function markLaunchSplashHidden() {
  splashHidden.reach();
}

/** The navigator has rendered its first screen, which the reveal uncovers. */
export function markLaunchNavigationReady() {
  navigationReady.reach();
}

/**
 * True once the overlay's icon has its image. Hiding the native splash before then shows the
 * plain background without the icon for a few frames.
 */
export function useLaunchIconReady() {
  return useSyncExternalStore(iconShown.subscribe, iconShown.get);
}

function skipped() {
  return (
    Platform.OS !== "ios" ||
    process.env.EXPO_PUBLIC_SHOWCASE === "1" ||
    process.env.NODE_ENV === "test"
  );
}

/**
 * Picks up where the native splash leaves off: once the first screen is drawn, the centered icon
 * grows slightly as it fades out with the splash background, uncovering the app. It never takes
 * touches.
 */
export function LaunchIconTransition() {
  const [finished, setFinished] = useState(skipped);
  const [gaveUp, setGaveUp] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const hidden = useSyncExternalStore(splashHidden.subscribe, splashHidden.get);
  const navigated = useSyncExternalStore(navigationReady.subscribe, navigationReady.get);
  const { width, height } = useWindowDimensions();
  const reveal = useAnimatedValue(0, { useNativeDriver: true });
  const settle = useAnimatedValue(0, { useNativeDriver: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bounds the wait for the first screen, so a navigator that fails to start cannot leave the overlay on screen
  useEffect(() => {
    if (finished || !hidden || navigated) return;
    const timer = setTimeout(() => setGaveUp(true), NAVIGATION_WAIT_MS);
    return () => clearTimeout(timer);
  }, [finished, hidden, navigated]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the native-driven reveal once the first screen is drawn and unmounts the overlay when it ends
  useEffect(() => {
    if (finished || !hidden || !(navigated || gaveUp)) return;
    let cancelled = false;
    let animation: Animated.CompositeAnimation | null = null;
    settle.setValue(0);
    const tick = Animated.timing(settle, {
      toValue: 1,
      duration: SETTLE_MS,
      useNativeDriver: true,
    });
    tick.start(({ finished: ticked }) => {
      if (!ticked || cancelled) return;
      void AccessibilityInfo.isReduceMotionEnabled()
        .catch(() => false)
        .then((reduced) => {
          if (cancelled) return;
          setReducedMotion(reduced);
          animation = Animated.timing(reveal, {
            toValue: 1,
            duration: reduced ? REDUCED_MOTION_REVEAL_MS : REVEAL_MS,
            easing: Easing.bezier(0.4, 0, 0.2, 1),
            useNativeDriver: true,
          });
          animation.start(({ finished: done }) => {
            if (done) setFinished(true);
          });
        });
    });
    return () => {
      cancelled = true;
      tick.stop();
      animation?.stop();
    };
  }, [finished, hidden, navigated, gaveUp, reveal, settle]);

  if (finished) return null;
  const veil = reveal.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  // The icon is gone a little before the background, so it never floats over the app.
  const iconOpacity = reveal.interpolate({
    inputRange: [0, 0.8],
    outputRange: [1, 0],
    extrapolate: "clamp",
  });
  const scale = reducedMotion
    ? 1
    : reveal.interpolate({ inputRange: [0, 1], outputRange: [1, REVEAL_SCALE] });
  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      // The settle tick drives a property that never changes, so it runs on the UI thread.
      style={[StyleSheet.absoluteFill, { opacity: settle.interpolate(STEADY) }]}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor:
              launchScheme === "dark" ? SPLASH_BACKGROUND.dark : SPLASH_BACKGROUND.light,
            opacity: veil,
          },
        ]}
      />
      <Animated.View
        style={{
          position: "absolute",
          left: width / 2 - SPLASH_ICON_SIZE / 2,
          top: height / 2 - SPLASH_ICON_SIZE / 2,
          width: SPLASH_ICON_SIZE,
          height: SPLASH_ICON_SIZE,
          opacity: iconOpacity,
          transform: [{ scale }],
        }}
      >
        <Image
          source={AGENTDOCK_ROUNDED_ICON_SOURCE}
          accessibilityIgnoresInvertColors
          onLoad={iconShown.reach}
          // A missing icon must not hold the splash; the background still matches it.
          onError={iconShown.reach}
          style={{ width: SPLASH_ICON_SIZE, height: SPLASH_ICON_SIZE }}
        />
      </Animated.View>
    </Animated.View>
  );
}
