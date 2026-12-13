import { useGT, useMessages } from "gt-react-native";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Image } from "expo-image";
import { AsyncResult } from "effect/reactivity";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  defaultHiddenNavigationTabs,
  isSharedSlotTab,
  moveNavigationTab,
  navigationCustomizationAvailable,
  toggleNavigationTabVisibility,
} from "../layout/workspace/navigation-tab-order";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SymbolView } from "../../components/ui/AppSymbol";
import { isMobileLiteBuild } from "../../lib/liteMode";
// An order the user arranges carries the revision, so the Assistant is never moved again.
import { NAVIGATION_TAB_ORDER_REVISION } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useNavigationTabOrder,
  useUserHiddenNavigationTabs,
  useEnabledNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { resolveWorkspaceTabOrder } from "../layout/workspace/workspace-tabs-state";
import { useControlTheme } from "../../components/ui/useControlTheme";

// The Assistant's tab carries the AgentDock mark, here as in the tab bar.
const ASSISTANT_ICON = require("../../../assets/icons/agentdock-mark.png");

export function SettingsNavigationRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const iconColor = useControlTheme().colors["--color-icon"];
  const order = useNavigationTabOrder();
  const { layout } = useAdaptiveWorkspaceLayout();
  const capacity = Platform.OS === "android" && layout.usesSplitView ? 5 : 4;
  const liteBuild = isMobileLiteBuild();
  const hidden = useUserHiddenNavigationTabs();
  const enabled = useEnabledNavigationTabs();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const customizable = navigationCustomizationAvailable();
  const ready = customizable && AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const save = useAtomSet(updateMobilePreferencesAtom);
  return (
    <SettingsScreen title={gt("Navigation tabs")}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        <Text className="px-2 text-sm text-foreground-muted">
          {customizable
            ? gt(
                "Phones show the first four enabled sections; Android tablet rails show all enabled sections. Remaining sections appear at the top of Settings. Hidden sections appear only here. Settings always stays last. Saved on this device.",
              )
            : gt(
                "Tab customization becomes available when there are six sections, including Settings.",
              )}
        </Text>
        <SettingsSection title={gt("Tab order")}>
          {order.map((tab, index) => {
            const tabIndex = enabled.indexOf(tab);
            const statusText = hidden.includes(tab)
              ? liteBuild && isSharedSlotTab(tab)
                ? gt("In Settings")
                : gt("Hidden", { $context: "navigation tab visibility status" })
              : tabIndex >= 0 && tabIndex < capacity
                ? gt("Tab {position}", { position: tabIndex + 1 })
                : gt("In Settings");
            return (
              <View key={tab} className="flex-row items-center gap-3 px-4 py-3">
                {tab === "assistant" ? (
                  <Image
                    source={ASSISTANT_ICON}
                    tintColor={iconColor}
                    accessible={false}
                    style={{ width: 22, height: 22 }}
                  />
                ) : (
                  <SymbolView
                    name={NAVIGATION_TAB_ICONS[tab]}
                    size={22}
                    tintColorClassName="accent-icon"
                  />
                )}
                <View className="flex-1">
                  <Text>{m(WORKSPACE_TAB_LABELS[tab])}</Text>
                  <Text className="text-xs text-foreground-muted">{statusText}</Text>
                </View>
                <IconButton
                  icon={hidden.includes(tab) ? "eye.slash" : "eye"}
                  accessibilityLabel={
                    hidden.includes(tab)
                      ? gt("Show {tab}", { tab: m(WORKSPACE_TAB_LABELS[tab]) })
                      : gt("Hide {tab}", { tab: m(WORKSPACE_TAB_LABELS[tab]) })
                  }
                  disabled={!ready}
                  onPress={() =>
                    save({
                      transform: (current) => ({
                        hiddenNavigationTabs: toggleNavigationTabVisibility(
                          current.hiddenNavigationTabs,
                          tab,
                          liteBuild,
                        ),
                      }),
                    })
                  }
                />
                <IconButton
                  icon="arrow.up"
                  accessibilityLabel={gt("Move {tab} up", { tab: m(WORKSPACE_TAB_LABELS[tab]) })}
                  disabled={!ready || index === 0}
                  onPress={() =>
                    save({
                      transform: (current) => ({
                        navigationTabOrder: moveNavigationTab(
                          resolveWorkspaceTabOrder(current.navigationTabOrder),
                          tab,
                          index - 1,
                        ),
                        navigationTabOrderRevision: NAVIGATION_TAB_ORDER_REVISION,
                      }),
                    })
                  }
                />
                <IconButton
                  icon="arrow.down"
                  accessibilityLabel={gt("Move {tab} down", { tab: m(WORKSPACE_TAB_LABELS[tab]) })}
                  disabled={!ready || index === order.length - 1}
                  onPress={() =>
                    save({
                      transform: (current) => ({
                        navigationTabOrder: moveNavigationTab(
                          resolveWorkspaceTabOrder(current.navigationTabOrder),
                          tab,
                          index + 1,
                        ),
                        navigationTabOrderRevision: NAVIGATION_TAB_ORDER_REVISION,
                      }),
                    })
                  }
                />
              </View>
            );
          })}
        </SettingsSection>
        <Button
          label={gt("Reset tabs")}
          tone="text"
          disabled={!ready}
          onPress={() =>
            save({
              navigationTabOrder: [],
              hiddenNavigationTabs: [...defaultHiddenNavigationTabs(liteBuild)],
            })
          }
        />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
