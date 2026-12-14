import {
  filterEnabledModelPickerProviders,
  resolveAssistantModelPickerEffortControl,
  resolveInitialAssistantModelPick,
  setAssistantModelPickOption,
  switchAssistantModelPickModel,
  visibleModelsForPickerProvider,
  type AssistantModelPickSelection,
} from "@t3tools/client-runtime/assistant-model-picker";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "@t3tools/client-runtime/state/provider-instance-display";
import type {
  AssistantModelPickAnswerInput,
  AssistantModelPickRequest,
  ProviderInstanceId,
  ServerConfig,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function AssistantModelPickCard(props: {
  readonly request: AssistantModelPickRequest;
  readonly serverConfig: ServerConfig | null;
  readonly submitting: boolean;
  readonly onAnswer: (input: AssistantModelPickAnswerInput) => Promise<unknown>;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const surfaceColor = themeVariables["--color-grouped-card"] ?? "#ffffff";
  const projectId = props.request.projectId ?? null;
  const serverSettings = props.serverConfig?.settings;

  const enabledProviders = filterEnabledModelPickerProviders({
    providers: props.serverConfig?.providers ?? [],
    settings: serverSettings ?? null,
    managedPolicy: props.serverConfig?.managedPolicy ?? null,
    projectId,
  });

  const initialSelection = resolveInitialAssistantModelPick({
    providers: enabledProviders,
    recommended: props.request.recommended ?? null,
    defaultModelSelection: serverSettings?.defaultModelSelection ?? null,
    settings: serverSettings ?? null,
  });

  const [selection, setSelection] = useState<AssistantModelPickSelection | null>(initialSelection);
  const [expanded, setExpanded] = useState(false);
  const effectiveSelection = selection ?? initialSelection;

  const badgeEntries = enabledProviders.map((provider) => ({
    driverKind: provider.driver,
    enabled: provider.enabled,
  }));

  const activeProvider = effectiveSelection
    ? enabledProviders.find((p) => p.instanceId === effectiveSelection.providerInstanceId)
    : undefined;
  const activeModel = activeProvider?.models.find((m) => m.slug === effectiveSelection?.model);
  const activeModelLabel = activeModel?.name ?? effectiveSelection?.model ?? gt("Choose model");

  const effortControl = resolveAssistantModelPickerEffortControl({
    model: activeModel,
    options: effectiveSelection?.options ?? [],
  });

  const handleSelectModel = (providerInstanceId: ProviderInstanceId, model: string) => {
    setSelection((current) =>
      switchAssistantModelPickModel({
        providers: enabledProviders,
        providerInstanceId,
        model,
        previousOptions: (current ?? initialSelection)?.options ?? [],
      }),
    );
    setExpanded(false);
  };

  const handleStart = () => {
    if (!effectiveSelection || props.submitting) return;
    void props.onAnswer({
      id: props.request.id,
      decision: {
        type: "pick",
        providerInstanceId: effectiveSelection.providerInstanceId,
        model: effectiveSelection.model,
        ...(effectiveSelection.options.length > 0
          ? { options: [...effectiveSelection.options] }
          : {}),
      },
    });
  };

  const handleCancel = () => {
    if (props.submitting) return;
    void props.onAnswer({
      id: props.request.id,
      decision: { type: "cancel" },
    });
  };

  const renderProviderGlyph = (provider: (typeof enabledProviders)[number], size = 15) => {
    const accentColor = normalizeProviderAccentColor(provider.accentColor);
    const displayName = resolveProviderInstanceDisplayName(provider);
    const showBadge = shouldShowInstanceBadge(
      { driverKind: provider.driver, accentColor, enabled: provider.enabled },
      badgeEntries,
    );
    if (showBadge) {
      return (
        <ProviderInstanceIcon
          provider={provider.driver}
          iconUrl={provider.iconUrl}
          displayName={displayName}
          accentColor={accentColor}
          showBadge
          surfaceColor={surfaceColor}
          size={size}
        />
      );
    }
    return <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={size} />;
  };

  return (
    <View className="rounded-[24px] border border-border/80 bg-grouped-card p-4">
      <View className="flex-row items-start justify-between gap-2">
        <View className="min-w-0 flex-1">
          <Text className="text-xs font-t3-medium text-foreground-muted">
            {gt("Choose model & effort")}
          </Text>
          <Text className="mt-0.5 text-sm font-t3-semibold text-foreground" numberOfLines={2}>
            {props.request.summary}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Cancel")}
          hitSlop={8}
          disabled={props.submitting}
          onPress={handleCancel}
          className="size-7 items-center justify-center rounded-full active:opacity-60"
        >
          <SymbolView name="xmark" size={13} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </View>

      {effectiveSelection && activeProvider ? (
        <View className="mt-3 gap-2.5">
          {/* Composer-style model selector pill */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Choose model")}
            accessibilityState={{ expanded }}
            disabled={props.submitting}
            onPress={() => setExpanded((open) => !open)}
            className="flex-row items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2.5 active:opacity-75"
          >
            {renderProviderGlyph(activeProvider, 16)}
            <Text
              className="min-w-0 flex-1 text-sm font-t3-semibold text-foreground"
              numberOfLines={1}
            >
              {activeModelLabel}
            </Text>
            <SymbolView
              name={expanded ? "chevron.up" : "chevron.down"}
              size={12}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>

          {expanded ? (
            <ScrollView
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              className="max-h-52 rounded-2xl border border-border bg-card"
              contentContainerClassName="py-1.5"
            >
              {enabledProviders.map((provider) => {
                const models = visibleModelsForPickerProvider({
                  provider,
                  settings: serverSettings ?? null,
                  keepSlug:
                    effectiveSelection.providerInstanceId === provider.instanceId
                      ? effectiveSelection.model
                      : props.request.recommended?.model,
                });
                if (models.length === 0) return null;
                const providerTitle = resolveProviderInstanceDisplayName(provider);
                return (
                  <View key={provider.instanceId} className="pb-1">
                    <View className="flex-row items-center gap-1.5 px-3 py-1">
                      {renderProviderGlyph(provider, 13)}
                      <Text className="text-xs font-t3-semibold text-foreground-muted">
                        {providerTitle}
                      </Text>
                    </View>
                    {models.map((model) => {
                      const selected =
                        effectiveSelection.providerInstanceId === provider.instanceId &&
                        effectiveSelection.model === model.slug;
                      const label = model.name;
                      return (
                        <Pressable
                          key={`${provider.instanceId}:${model.slug}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          onPress={() => handleSelectModel(provider.instanceId, model.slug)}
                          className={cn(
                            "flex-row items-center justify-between px-3 py-2 active:bg-subtle",
                            selected && "bg-subtle/70",
                          )}
                        >
                          <Text
                            numberOfLines={1}
                            className={cn(
                              "min-w-0 flex-1 text-sm",
                              selected
                                ? "font-t3-semibold text-foreground"
                                : "font-t3-regular text-foreground",
                            )}
                          >
                            {label}
                          </Text>
                          {selected ? (
                            <SymbolView
                              name="checkmark"
                              size={13}
                              tintColorClassName="accent-icon"
                            />
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                );
              })}
            </ScrollView>
          ) : null}

          {/* Effort segmented control */}
          {effortControl ? (
            <View className="gap-1">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {effortControl.descriptor.label}
              </Text>
              {effortControl.kind === "select" ? (
                <View className="flex-row rounded-xl bg-subtle p-1">
                  {effortControl.choices.map((choice) => {
                    const checked = choice.id === effortControl.selectedValue;
                    return (
                      <Pressable
                        key={choice.id}
                        accessibilityRole="radio"
                        accessibilityState={{ checked }}
                        disabled={props.submitting}
                        onPress={() =>
                          setSelection((current) => {
                            const base = current ?? effectiveSelection;
                            return {
                              ...base,
                              options: setAssistantModelPickOption(
                                base.options,
                                effortControl.descriptor.id,
                                choice.id,
                              ),
                            };
                          })
                        }
                        className={cn(
                          "grow items-center justify-center rounded-lg px-2 py-1.5",
                          checked && "bg-card",
                        )}
                      >
                        <Text
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.85}
                          className={cn(
                            "text-xs",
                            checked
                              ? "font-t3-semibold text-foreground"
                              : "font-t3-medium text-foreground-muted",
                          )}
                        >
                          {choice.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <View className="flex-row rounded-xl bg-subtle p-1">
                  {([false, true] as const).map((boolVal) => {
                    const checked = effortControl.value === boolVal;
                    return (
                      <Pressable
                        key={String(boolVal)}
                        accessibilityRole="radio"
                        accessibilityState={{ checked }}
                        disabled={props.submitting}
                        onPress={() =>
                          setSelection((current) => {
                            const base = current ?? effectiveSelection;
                            return {
                              ...base,
                              options: setAssistantModelPickOption(
                                base.options,
                                effortControl.descriptor.id,
                                boolVal,
                              ),
                            };
                          })
                        }
                        className={cn(
                          "flex-1 items-center justify-center rounded-lg px-2 py-1.5",
                          checked && "bg-card",
                        )}
                      >
                        <Text
                          className={cn(
                            "text-xs",
                            checked
                              ? "font-t3-semibold text-foreground"
                              : "font-t3-medium text-foreground-muted",
                          )}
                        >
                          {boolVal
                            ? gt("On", { $context: "option state" })
                            : gt("Off", { $context: "option state" })}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          ) : null}
        </View>
      ) : (
        <Text className="mt-2 text-xs text-foreground-muted">
          {gt("No enabled models available on this computer.")}
        </Text>
      )}

      <View className="mt-3.5 flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          disabled={props.submitting}
          onPress={handleCancel}
          className="h-10 flex-1 items-center justify-center rounded-full border border-border bg-card active:opacity-70"
        >
          <Text className="text-sm font-t3-semibold text-foreground">{gt("Cancel")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!effectiveSelection || props.submitting}
          onPress={handleStart}
          className="h-10 flex-1 flex-row items-center justify-center gap-1.5 rounded-full bg-prominent-action active:opacity-80"
          style={{ opacity: !effectiveSelection || props.submitting ? 0.45 : 1 }}
        >
          <SymbolView
            name="play"
            size={12}
            tintColorClassName="accent-prominent-action-foreground"
          />
          <Text className="text-sm font-t3-semibold text-prominent-action-foreground">
            {gt("Start")}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
