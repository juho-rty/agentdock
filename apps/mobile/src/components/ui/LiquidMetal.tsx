import { useId, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { AppText as Text } from "./AppText";

export type LiquidMetalFinish = "chrome" | "graphite";

// Polished metal mirrors a bright sky over a dark horizon just below its middle, then a lighter,
// faintly cool lip: those bands, and a soft diagonal glint, read as liquid metal, not a gradient.
const FINISHES = {
  chrome: {
    stops: [
      [0, "#FFFFFF"],
      [0.4, "#EDF0F3"],
      [0.5, "#D3D8DF"],
      [0.55, "#BFC6CF"],
      [1, "#EEF2F7"],
    ],
    rim: "rgba(17, 19, 22, 0.16)",
    glint: "rgba(255, 255, 255, 0.95)",
    sheen: 0.75,
    foreground: "#111316",
  },
  graphite: {
    stops: [
      [0, "#7A7F88"],
      [0.4, "#3B3E44"],
      [0.5, "#25272B"],
      [0.55, "#151619"],
      [1, "#464B54"],
    ],
    rim: "rgba(255, 255, 255, 0.18)",
    glint: "rgba(255, 255, 255, 0.45)",
    sheen: 0.24,
    foreground: "#F7F8FA",
  },
} as const;

/** A prominent control contrasts with the page; a quiet one matches it. */
export function useLiquidMetalFinish(prominent: boolean): LiquidMetalFinish {
  const dark = useAppearancePreferences().themeAppearance === "dark";
  return prominent === dark ? "chrome" : "graphite";
}

export function liquidMetalForeground(finish: LiquidMetalFinish) {
  return FINISHES[finish].foreground;
}

/** A static metal face; the gradients are drawn once, so it costs nothing while idle. */
export function LiquidMetalSurface(props: {
  readonly finish: LiquidMetalFinish;
  readonly radius: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const id = "metal" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const finish = FINISHES[props.finish];
  return (
    <View
      style={[styles.surface, { borderRadius: props.radius, borderColor: finish.rim }, props.style]}
    >
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <LinearGradient id={id + "body"} x1="0" y1="0" x2="0" y2="1">
            {finish.stops.map(([offset, color]) => (
              <Stop key={offset} offset={offset} stopColor={color} />
            ))}
          </LinearGradient>
          <LinearGradient id={id + "sheen"} x1="0" y1="0" x2="1" y2="1">
            <Stop offset={0.22} stopColor="#FFFFFF" stopOpacity={0} />
            <Stop offset={0.4} stopColor="#FFFFFF" stopOpacity={finish.sheen} />
            <Stop offset={0.58} stopColor="#FFFFFF" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id}body)`} />
        <Rect width="100%" height="100%" fill={`url(#${id}sheen)`} />
      </Svg>
      <View
        pointerEvents="none"
        style={[
          styles.glint,
          { backgroundColor: finish.glint, left: props.radius * 0.7, right: props.radius * 0.7 },
        ]}
      />
      {props.children}
    </View>
  );
}

/** A capsule button with a liquid metal face that gives under the finger. */
export function LiquidMetalButton(props: {
  readonly label: string;
  readonly icon?: AppSymbolName;
  readonly leading?: ReactNode;
  readonly trailingIcon?: AppSymbolName;
  readonly prominent?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly accessibilityLabel?: string;
  readonly accessibilityRole?: "button" | "link";
  readonly style?: StyleProp<ViewStyle>;
}) {
  const finish = useLiquidMetalFinish(props.prominent === true);
  const foreground = FINISHES[finish].foreground;
  const reduceMotion = useReducedMotion();
  const press = useSharedValue(0);
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - press.get() * 0.045 }],
  }));
  const settle = (to: number) => {
    press.set(reduceMotion ? to : withSpring(to, { damping: 15, stiffness: 340, mass: 0.5 }));
  };
  return (
    <Pressable
      accessibilityRole={props.accessibilityRole ?? "button"}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      onPressIn={() => settle(1)}
      onPressOut={() => settle(0)}
      hitSlop={4}
      style={props.style}
    >
      <Animated.View
        style={[
          pressStyle,
          props.prominent && !props.disabled ? styles.lift : null,
          props.disabled ? styles.disabled : null,
        ]}
      >
        <LiquidMetalSurface finish={finish} radius={22} style={styles.button}>
          {props.leading ??
            (props.icon ? <SymbolView name={props.icon} size={15} tintColor={foreground} /> : null)}
          <Text
            className="shrink font-t3-semibold text-sm"
            style={{ color: foreground }}
            numberOfLines={1}
            maxFontSizeMultiplier={1.4}
          >
            {props.label}
          </Text>
          {props.trailingIcon ? (
            <View style={styles.trailing}>
              <SymbolView name={props.trailingIcon} size={12} tintColor={foreground} />
            </View>
          ) : null}
        </LiquidMetalSurface>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  surface: {
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth * 2,
  },
  glint: {
    position: "absolute",
    top: 1,
    height: StyleSheet.hairlineWidth * 2,
  },
  button: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingHorizontal: 18,
  },
  trailing: {
    opacity: 0.65,
  },
  lift: {
    shadowColor: "#000000",
    shadowOpacity: 0.22,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  disabled: {
    opacity: 0.45,
  },
});
