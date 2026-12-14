import { useGT } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";

import { COMPOSER_BOTTOM_GUTTER, useComposerChrome } from "../../components/ComposerSurface";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { AssistantVoicePhase } from "./useAssistantVoice";

const COMPOSER_SHADOW =
  Platform.OS === "android" ? undefined : "shadow-[0_6px_28px] shadow-adaptive-black-a15-a35";

/** The composer pill's glass, so controls beside it read as the same surface. */
function ComposerGlass(props: { readonly radius: number }) {
  const { themeVariables } = useAppearancePreferences();
  return (
    <GlassSurface
      chrome="none"
      fallbackColor={themeVariables["--color-composer-surface"]}
      fallbackClassName="border border-composer-border"
      glassEffectStyle="regular"
      tintColor="transparent"
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        borderRadius: props.radius,
      }}
    >
      {null}
    </GlassSurface>
  );
}

/** The round button left of the composer: shows which view is open and switches to the other. */
export function AssistantViewToggle(props: {
  readonly view: "chat" | "tasks";
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { usesLargeControls } = useComposerChrome();
  const size = usesLargeControls ? 62 : 48;
  return (
    <View className={COMPOSER_SHADOW} style={{ borderRadius: size / 2 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.view === "chat" ? gt("Show tasks") : gt("Show chat")}
        accessibilityState={{ disabled: props.disabled }}
        disabled={props.disabled}
        onPress={props.onPress}
        className="items-center justify-center overflow-hidden active:opacity-70"
        style={{ width: size, height: size, borderRadius: size / 2 }}
      >
        <ComposerGlass radius={size / 2} />
        <SymbolView
          name={props.view === "chat" ? "bubble.left" : "checklist"}
          size={usesLargeControls ? 22 : 20}
          tintColorClassName="accent-icon"
        />
      </Pressable>
    </View>
  );
}

/** Dictation into the field; tapping again stops it. */
export function AssistantMicButton(props: {
  readonly dictating: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { usesLargeControls } = useComposerChrome();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.dictating ? gt("Stop dictation") : gt("Start dictation")}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
      style={{ opacity: props.disabled ? 0.4 : 1 }}
    >
      {props.dictating ? (
        <View className="size-[30px] items-center justify-center rounded-full bg-prominent-action">
          <SymbolView
            name="mic"
            size={16}
            weight="semibold"
            tintColorClassName="accent-prominent-action-foreground"
          />
        </View>
      ) : (
        <SymbolView
          name="mic"
          size={usesLargeControls ? 24 : 20}
          tintColorClassName="accent-icon"
        />
      )}
    </Pressable>
  );
}

/** Takes the composer's place while voice mode runs: what is happening, and a way out. */
export function AssistantVoiceBar(props: {
  readonly phase: Exclude<AssistantVoicePhase, "off">;
  readonly heard: string;
  readonly bottomInset: number;
  readonly onEnd: () => void;
}) {
  const gt = useGT();
  const { usesLargeControls } = useComposerChrome();
  const height = usesLargeControls ? 62 : 48;
  const label =
    props.phase === "listening"
      ? gt("Listening…")
      : props.phase === "speaking"
        ? gt("Speaking…")
        : gt("Thinking…");
  const heard = props.phase === "listening" ? props.heard.trim() : "";
  return (
    <View
      className="px-[12px]"
      style={{ paddingTop: 6, paddingBottom: props.bottomInset + COMPOSER_BOTTOM_GUTTER }}
    >
      <View className={COMPOSER_SHADOW} style={{ borderRadius: height / 2 }}>
        <View
          className="flex-row items-center gap-3 overflow-hidden pr-1 pl-4"
          style={{ minHeight: height, borderRadius: height / 2 }}
        >
          <ComposerGlass radius={height / 2} />
          <SymbolView
            name={props.phase === "speaking" ? "waveform" : "mic"}
            size={18}
            tintColorClassName="accent-icon"
          />
          <View
            accessible
            accessibilityLiveRegion="polite"
            accessibilityLabel={heard ? `${label} ${heard}` : label}
            className="min-w-0 flex-1 py-1.5"
          >
            <Text className="text-base font-t3-medium text-foreground">{label}</Text>
            {heard ? (
              <Text numberOfLines={1} className="text-sm text-foreground-muted">
                {heard}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("End voice mode")}
            onPress={props.onEnd}
            className="size-[44px] items-center justify-center active:opacity-70"
          >
            <View className="size-[30px] items-center justify-center rounded-full bg-prominent-action">
              <SymbolView
                name="xmark"
                size={14}
                weight="semibold"
                tintColorClassName="accent-prominent-action-foreground"
              />
            </View>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
