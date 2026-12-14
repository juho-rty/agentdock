import { useState } from "react";
import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);
const ThemedCircle = withUniwind(Circle);

const INK = {
  colorClassName: "accent-foreground",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** The briefing's line drawing: a paper boat on the water under the sun or the moon. */
export function AssistantBoatArt(props: { readonly evening: boolean; readonly size?: number }) {
  const size = props.size ?? 48;
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" accessible={false}>
      {props.evening ? (
        <ThemedPath
          d="M37 4 A6 6 0 1 0 42.54 12.31 A5 5 0 0 1 37 4 Z"
          fill="currentColor"
          fillOpacity={0.12}
          {...INK}
        />
      ) : (
        <>
          <ThemedCircle cx={38} cy={10} r={4.2} fill="currentColor" fillOpacity={0.12} {...INK} />
          <ThemedPath
            d="M38 2.4v1.6M38 16v1.6M30.4 10H32M44 10h1.6M32.7 4.7l1.1 1.1M42.2 14.2l1.1 1.1M43.3 4.7l-1.1 1.1"
            fill="none"
            {...INK}
          />
        </>
      )}
      <ThemedPath
        d="M7 26 H17 L24 13 L31 26 H41 L34.5 34.5 H13.5 Z M24 13 V26"
        fill="none"
        {...INK}
      />
      <ThemedPath d="M5 38.5 q3 -2.4 6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0" fill="none" {...INK} />
      <ThemedPath d="M12 43.5 q3 -2.4 6 0 t6 0 t6 0 t6 0" fill="none" {...INK} />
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
      className="h-2 self-stretch overflow-hidden"
      onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}
    >
      {path ? (
        <Svg width={width} height={8}>
          <ThemedPath
            d={path}
            colorClassName="accent-icon-muted"
            stroke="currentColor"
            strokeOpacity={0.5}
            strokeWidth={1.2}
            strokeLinecap="round"
            fill="none"
          />
        </Svg>
      ) : null}
    </View>
  );
}
