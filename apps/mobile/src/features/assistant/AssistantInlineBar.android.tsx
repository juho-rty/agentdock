import { Pressable, View } from "react-native";

import type { AppBarAction } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { useHasWorkspaceAppBar } from "../../components/ui/WorkspaceAppBar.android";
import { cn } from "../../lib/cn";

/** The workspace bar keeps only a tab's title, so the Assistant's buttons sit in a row under it. */
export function AssistantInlineBar(props: {
  readonly leading: ReadonlyArray<AppBarAction>;
  readonly trailing: ReadonlyArray<AppBarAction>;
}) {
  const inWorkspaceBar = useHasWorkspaceAppBar();
  if (!inWorkspaceBar) return null;
  return (
    <View className="flex-row items-center justify-between gap-2 px-2 pb-1">
      <View className="flex-row items-center">{props.leading.map(renderButton)}</View>
      <View className="flex-row items-center gap-1.5">{props.trailing.map(renderButton)}</View>
    </View>
  );
}

function renderButton(action: AppBarAction) {
  const accessibilityLabel = action.badge
    ? `${action.accessibilityLabel}, ${action.badge}`
    : action.accessibilityLabel;
  if (action.label) {
    const warningBadge = action.badgeTone === "warning";
    return (
      <Pressable
        key={action.accessibilityLabel}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        disabled={action.disabled}
        onPress={action.onPress}
        className="h-9 flex-row items-center gap-1.5 rounded-full border border-border/80 bg-card px-3 active:opacity-70"
        style={{ opacity: action.disabled ? 0.45 : 1 }}
      >
        <SymbolView name={action.icon} size={15} tintColorClassName="accent-foreground" />
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.15}
          className="text-sm font-t3-semibold text-foreground"
        >
          {action.label}
        </Text>
        {action.badge ? (
          <View
            className={cn(
              "min-w-4 items-center justify-center rounded-full px-1 py-0.5",
              warningBadge ? "border border-warning-border bg-warning" : "bg-primary",
            )}
          >
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
              className={cn(
                "text-[10px] leading-[12px] font-t3-bold tabular-nums",
                warningBadge ? "text-warning-foreground" : "text-primary-foreground",
              )}
            >
              {action.badge}
            </Text>
          </View>
        ) : null}
      </Pressable>
    );
  }
  return (
    <View key={action.accessibilityLabel}>
      <IconButton
        accessibilityLabel={accessibilityLabel}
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
          className={cn(
            "absolute top-1 right-1 h-4 min-w-4 items-center justify-center rounded-full px-1",
            action.badgeTone === "warning"
              ? "border border-warning-border bg-warning"
              : "bg-primary",
          )}
        >
          <Text
            className={cn(
              "text-[10px] font-t3-bold tabular-nums",
              action.badgeTone === "warning"
                ? "text-warning-foreground"
                : "text-primary-foreground",
            )}
          >
            {action.badge}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
