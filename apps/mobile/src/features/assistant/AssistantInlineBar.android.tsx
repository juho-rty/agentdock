import { View } from "react-native";

import type { AppBarAction } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { useHasWorkspaceAppBar } from "../../components/ui/WorkspaceAppBar.android";

/** The workspace bar keeps only a tab's title, so the Assistant's buttons sit in a row under it. */
export function AssistantInlineBar(props: {
  readonly leading: ReadonlyArray<AppBarAction>;
  readonly trailing: ReadonlyArray<AppBarAction>;
}) {
  const inWorkspaceBar = useHasWorkspaceAppBar();
  if (!inWorkspaceBar) return null;
  return (
    <View className="flex-row items-center justify-between px-2 pb-1">
      <View className="flex-row items-center">{props.leading.map(renderButton)}</View>
      <View className="flex-row items-center">{props.trailing.map(renderButton)}</View>
    </View>
  );
}

function renderButton(action: AppBarAction) {
  return (
    <View key={action.accessibilityLabel}>
      <IconButton
        accessibilityLabel={
          action.badge ? `${action.accessibilityLabel}, ${action.badge}` : action.accessibilityLabel
        }
        icon={action.icon}
        disabled={action.disabled}
        selected={action.selected}
        variant={action.selected ? "tonal" : "standard"}
        tintColorClassName={action.destructive ? "accent-danger-foreground" : undefined}
        onPress={action.onPress}
      />
      {action.badge ? (
        <View
          pointerEvents="none"
          className="absolute top-1 right-1 h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1"
        >
          <Text className="text-[10px] font-t3-bold text-primary-foreground">{action.badge}</Text>
        </View>
      ) : null}
    </View>
  );
}
