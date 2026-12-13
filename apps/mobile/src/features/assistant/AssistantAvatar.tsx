import { Image } from "expo-image";
import { useEffect } from "react";
import { Animated, Easing, useAnimatedValue } from "react-native";

import { AGENTDOCK_ROUNDED_ICON_SOURCE } from "../../components/brandAssets";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";

/** The Assistant's face is the AgentDock icon. While it works, the icon breathes. */
export function AssistantAvatar(props: { readonly size: number; readonly working?: boolean }) {
  const { size } = props;
  const appActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
  const breath = useAnimatedValue(0, { useNativeDriver: true });
  const animate = !!props.working && appActive && !reducedMotion;

  // A native-driven loop, so a long wait costs no React commits.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the breathing loop while the Assistant works and the app is active, and stops it on cleanup
  useEffect(() => {
    breath.setValue(0);
    if (!animate) return;
    const half = (toValue: number) =>
      Animated.timing(breath, {
        toValue,
        duration: 650,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      });
    const loop = Animated.loop(Animated.sequence([half(1), half(0)]));
    loop.start();
    return () => loop.stop();
  }, [animate, breath]);

  return (
    <Animated.View
      accessible={false}
      style={{
        width: size,
        height: size,
        opacity: breath.interpolate({ inputRange: [0, 1], outputRange: [1, 0.55] }),
        transform: [{ scale: breath.interpolate({ inputRange: [0, 1], outputRange: [1, 0.88] }) }],
      }}
    >
      <Image
        source={AGENTDOCK_ROUNDED_ICON_SOURCE}
        accessibilityIgnoresInvertColors
        style={{ width: size, height: size }}
      />
    </Animated.View>
  );
}
