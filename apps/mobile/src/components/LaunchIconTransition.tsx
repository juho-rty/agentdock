import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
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
  View,
  type ViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AGENTDOCK_ROUNDED_ICON_SOURCE } from "./brandAssets";

// The native splash (app.config.ts): the rounded icon at 220pt, centered on a plain background.
const SPLASH_ICON_SIZE = 220;
const SPLASH_BACKGROUND = { light: "#ffffff", dark: "#0a0a0a" } as const;
// Read at launch, before an in-app appearance override: the native splash follows the system.
const launchScheme = Appearance.getColorScheme();
const FLIGHT_MS = 680;

type Landing = {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  /** An identical icon stays visible as it lands; the monochrome mark fades in under it. */
  readonly kind: "icon" | "mark";
};

const targets = new Map<ViewInstance, Landing["kind"]>();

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
// Without the overlay there is no icon to wait for.
const iconShown = milestone(skipped());

/** Lets the icon leave the center once the native splash, which it covers exactly, is gone. */
export function markLaunchSplashHidden() {
  splashHidden.reach();
}

/**
 * True once the overlay's icon has its image. Hiding the native splash before then shows the
 * plain background without the icon for a few frames.
 */
export function useLaunchIconReady() {
  return useSyncExternalStore(iconShown.subscribe, iconShown.get);
}

/** Where the launch icon lands: the brand mark or the Assistant's icon in the first screen's bar. */
export function LaunchIconTarget(props: {
  readonly kind: Landing["kind"];
  readonly children: ReactNode;
}) {
  const { kind } = props;
  return (
    <View
      collapsable={false}
      ref={(view) => {
        if (!view) return;
        targets.set(view, kind);
        return () => {
          targets.delete(view);
        };
      }}
    >
      {props.children}
    </View>
  );
}

function measure(view: ViewInstance) {
  return new Promise<{ x: number; y: number; width: number; height: number } | null>((resolve) => {
    try {
      view.measureInWindow((x, y, width, height) => resolve({ x, y, width, height }));
    } catch {
      resolve(null);
    }
  });
}

/** The top-left target on screen; views of tabs that are not shown measure empty. */
async function findLanding(width: number, height: number): Promise<Landing | null> {
  const found = await Promise.all(
    [...targets].map(async ([view, kind]) => ({ rect: await measure(view), kind })),
  );
  const visible = found.flatMap(({ rect, kind }) =>
    rect &&
    rect.width > 0 &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x < width / 2 &&
    rect.y < height / 4
      ? [{ x: rect.x, y: rect.y, size: rect.width, kind }]
      : [],
  );
  return visible.sort((a, b) => a.x + a.y - (b.x + b.y))[0] ?? null;
}

function skipped() {
  return (
    Platform.OS !== "ios" ||
    process.env.EXPO_PUBLIC_SHOWCASE === "1" ||
    process.env.NODE_ENV === "test"
  );
}

/**
 * Picks up where the native splash leaves off: the centered icon glides to the top left of the
 * first screen while the splash background fades. It never takes touches.
 */
export function LaunchIconTransition() {
  const [finished, setFinished] = useState(skipped);
  const [landing, setLanding] = useState<Landing | null>(null);
  const hidden = useSyncExternalStore(splashHidden.subscribe, splashHidden.get);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const flight = useAnimatedValue(0, { useNativeDriver: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures where the icon lands once the native splash is gone and the first screen has laid out its bar
  useEffect(() => {
    if (finished || !hidden) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void Promise.all([
        findLanding(width, height),
        AccessibilityInfo.isReduceMotionEnabled().catch(() => false),
      ]).then(([target, reduced]) => {
        if (cancelled) return;
        if (reduced) {
          Animated.timing(flight, {
            toValue: 1,
            duration: 220,
            useNativeDriver: true,
          }).start(() => setFinished(true));
          return;
        }
        setLanding(target ?? { x: 16 + insets.left, y: insets.top + 10, size: 26, kind: "mark" });
      });
    }, 50);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [finished, hidden, width, height, insets.left, insets.top, flight]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the native-driven flight once its landing is known and unmounts the overlay when it ends
  useEffect(() => {
    if (!landing) return;
    const animation = Animated.timing(flight, {
      toValue: 1,
      duration: FLIGHT_MS,
      easing: Easing.bezier(0.32, 0.72, 0, 1),
      useNativeDriver: true,
    });
    animation.start(() => setFinished(true));
    return () => animation.stop();
  }, [landing, flight]);

  if (finished) return null;
  const left = width / 2 - SPLASH_ICON_SIZE / 2;
  const top = height / 2 - SPLASH_ICON_SIZE / 2;
  const end = landing ?? {
    x: left,
    y: top,
    size: SPLASH_ICON_SIZE,
    kind: "icon" as const,
  };
  const translateX = flight.interpolate({
    inputRange: [0, 1],
    outputRange: [0, end.x + end.size / 2 - width / 2],
  });
  const translateY = flight.interpolate({
    inputRange: [0, 1],
    outputRange: [0, end.y + end.size / 2 - height / 2],
  });
  const scale = flight.interpolate({
    inputRange: [0, 1],
    outputRange: [1, end.size / SPLASH_ICON_SIZE],
  });
  // Without a landing (reduced motion), everything fades in place.
  const veil = flight.interpolate({
    inputRange: landing ? [0, 0.1, 0.7, 1] : [0, 1],
    outputRange: landing ? [1, 1, 0, 0] : [1, 0],
  });
  const iconOpacity = flight.interpolate({
    inputRange: landing ? [0, 0.75, 1] : [0, 1],
    outputRange: landing ? [1, 1, end.kind === "icon" ? 1 : 0] : [1, 0],
  });
  return (
    <View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={StyleSheet.absoluteFill}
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
          left,
          top,
          width: SPLASH_ICON_SIZE,
          height: SPLASH_ICON_SIZE,
          opacity: iconOpacity,
          transform: [{ translateX }, { translateY }, { scale }],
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
    </View>
  );
}
