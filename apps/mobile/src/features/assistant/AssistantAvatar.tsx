import { Image } from "expo-image";

import { AGENTDOCK_ROUNDED_ICON_SOURCE } from "../../components/brandAssets";

/** The Assistant's face is the AgentDock icon, shown beside its name in the bar. */
export function AssistantAvatar(props: { readonly size: number }) {
  return (
    <Image
      source={AGENTDOCK_ROUNDED_ICON_SOURCE}
      accessible={false}
      accessibilityIgnoresInvertColors
      style={{ width: props.size, height: props.size }}
    />
  );
}
