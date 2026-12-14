import { useState } from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

const INK = {
  colorClassName: "accent-foreground",
  stroke: "currentColor",
  strokeWidth: 1.55,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** Claude Duet-style hand-drawn lined notepad with a small leaf beside it. */
export function AssistantBoatArt(props: { readonly evening?: boolean; readonly size?: number }) {
  const height = props.size ?? 44;
  const width = Math.round((height * 52) / 44);
  return (
    <Svg width={width} height={height} viewBox="0 0 52 44" accessible={false}>
      <ThemedPath
        d="M5.5 6.5c6.8-.5 14.5-.6 21.8-.2.4 9.5.3 19.6-.2 29.8-7.4.3-14.8.4-21.5-.1-.4-9.6-.3-19.8-.1-29.5Z"
        fill="currentColor"
        fillOpacity={0.05}
        {...INK}
      />
      <ThemedPath d="M9.5 13.5q2.4-2.2 4.6 0t4.6 0 4.6 0" fill="none" {...INK} strokeWidth={1.45} />
      <ThemedPath d="M9.5 21.5q2.4-2.2 4.6 0t4.6 0 4.6 0" fill="none" {...INK} strokeWidth={1.45} />
      <ThemedPath d="M9.5 29.5q2.4-2.2 4.6 0t4.6 0 4.6 0" fill="none" {...INK} strokeWidth={1.45} />
      <ThemedPath d="M35.5 35.5c-.2-6.5.8-12.8 3.2-17.8" fill="none" {...INK} strokeWidth={1.4} />
      <ThemedPath
        d="M35.4 29.5c-3.8-3.8-4.2-9.6-1.2-13.6 3.5-2.6 8.2-1.8 10.6 1.5 1.8 3.6.3 8.8-3.4 11.4-2.2 1.5-4.3 1.7-6 .7Z"
        fill="currentColor"
        fillOpacity={0.08}
        {...INK}
        strokeWidth={1.45}
      />
      <ThemedPath d="M36.3 25.5c2.2-2.2 4.3-4.6 6.2-7.2" fill="none" {...INK} strokeWidth={1.25} />
    </Svg>
  );
}

/** Crisp Gmail-inspired multi-color M icon for email-sourced tasks (matches Duet Tasks rows). */
export function AssistantGmailMark(props: { readonly size?: number }) {
  const size = props.size ?? 20;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessible={false}>
      <Path d="M3.5 18.5V8.6L8 12.1v6.4H5.2c-.94 0-1.7-.76-1.7-1.7Z" fill="#4285F4" />
      <Path d="M20.5 18.5V8.6L16 12.1v6.4h2.8c.94 0 1.7-.76 1.7-1.7Z" fill="#34A853" />
      <Path d="M16 12.1V6.8l2.58-1.93c1.02-.77 2.42-.04 2.42 1.24V8.6L16 12.1Z" fill="#FBBC04" />
      <Path d="M8 12.1V6.8L12 9.85 16 6.8v5.3l-4 3.05L8 12.1Z" fill="#EA4335" />
      <Path d="M3.5 8.6V6.11c0-1.28 1.4-2.01 2.42-1.24L8 6.8v5.3L3.5 8.6Z" fill="#C5221F" />
    </Svg>
  );
}

const WAVE_LENGTH = 10;

/** A thin hand-drawn wave across the column, between a task's steps and its history. */
export function AssistantWavyDivider() {
  const [width, setWidth] = useState(0);
  const waves = Math.ceil(width / WAVE_LENGTH);
  const path =
    waves > 0
      ? `M0 4 q${WAVE_LENGTH / 4} -3 ${WAVE_LENGTH / 2} 0${` t${WAVE_LENGTH / 2} 0`.repeat(waves * 2 - 1)}`
      : null;
  return (
    <View
      accessible={false}
      className="h-2.5 self-stretch overflow-hidden"
      onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}
    >
      {path ? (
        <Svg width={width} height={8}>
          <ThemedPath
            d={path}
            colorClassName="accent-icon-muted"
            stroke="currentColor"
            strokeOpacity={0.5}
            strokeWidth={1.25}
            strokeLinecap="round"
            fill="none"
          />
        </Svg>
      ) : null}
    </View>
  );
}
