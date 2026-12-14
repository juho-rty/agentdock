import {
  isManagedDriverAllowed,
  isProviderDriverKind,
  resolveProjectProviderInstanceEnabled,
  type AssistantModelPickRecommended,
  type ModelSelection,
  type ProjectId,
  type ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ServerConfig,
  type ServerProvider,
  type ServerProviderModel,
  type ServerSettings,
} from "@t3tools/contracts";
import {
  buildExplicitProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentValue,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";

import { isReasoningControl, selectableProviderOptionChoices } from "./modelTraits.ts";

export interface AssistantModelPickSelection {
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly options: ReadonlyArray<ProviderOptionSelection>;
}

export interface AssistantModelPickerEffortControl {
  readonly kind: "select";
  readonly descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>;
  readonly choices: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly description?: string | undefined;
    readonly isDefault?: boolean | undefined;
  }>;
  readonly selectedValue: string;
}

export interface AssistantModelPickerBooleanControl {
  readonly kind: "boolean";
  readonly descriptor: Extract<ProviderOptionDescriptor, { type: "boolean" }>;
  readonly value: boolean;
}

export type AssistantModelPickerPrimaryControl =
  | AssistantModelPickerEffortControl
  | AssistantModelPickerBooleanControl;

/**
 * Filters a server's provider catalog to the enabled, available providers that can run delegated
 * work (hiding disabled, unauthenticated, uninstalled, or policy-disallowed providers).
 */
export function filterEnabledModelPickerProviders(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly settings?:
    | Pick<
        ServerSettings,
        "providerInstances" | "projectSettingsOverrides" | "providerModelPreferences"
      >
    | null
    | undefined;
  readonly managedPolicy?: ServerConfig["managedPolicy"] | null | undefined;
  readonly projectId?: ProjectId | null | undefined;
}): ReadonlyArray<ServerProvider> {
  const projectId = input.projectId ?? null;
  return input.providers.filter((provider) => {
    const enabled = input.settings
      ? resolveProjectProviderInstanceEnabled(input.settings, projectId, provider.instanceId)
      : provider.enabled;
    if (!enabled) return false;
    if (
      isProviderDriverKind(provider.driver) &&
      !isManagedDriverAllowed(input.managedPolicy ?? undefined, provider.driver)
    ) {
      return false;
    }
    if (!provider.installed) return false;
    if (provider.auth.status === "unauthenticated") return false;
    if (provider.availability === "unavailable") return false;
    if (provider.models.length === 0) return false;
    return true;
  });
}

/**
 * Visible selectable models for a provider instance, respecting hidden-model settings and custom
 * order while keeping an explicitly recommended model selectable.
 */
export function visibleModelsForPickerProvider(input: {
  readonly provider: ServerProvider;
  readonly settings?: Pick<ServerSettings, "providerModelPreferences"> | null | undefined;
  readonly keepSlug?: string | undefined;
}): ReadonlyArray<ServerProviderModel> {
  const prefs = input.settings?.providerModelPreferences?.[input.provider.instanceId];
  const hidden = new Set(prefs?.hiddenModels ?? []);
  const order = new Map((prefs?.modelOrder ?? []).map((slug, index) => [slug, index]));
  const models = input.provider.models.filter((model) => {
    if (input.keepSlug && model.slug === input.keepSlug) return true;
    if (model.isLegacy) return false;
    if (!model.isCustom && hidden.has(model.slug)) return false;
    return true;
  });
  const pool =
    models.length > 0 ? models : input.provider.models.filter((model) => !model.isLegacy);
  const finalModels = pool.length > 0 ? [...pool] : [...input.provider.models];
  if (order.size > 0) {
    finalModels.sort((a, b) => (order.get(a.slug) ?? Infinity) - (order.get(b.slug) ?? Infinity));
  }
  return finalModels;
}

function normalizeModelOptionsForModel(
  model: ServerProviderModel | undefined,
  rawOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
): ReadonlyArray<ProviderOptionSelection> {
  if (!model?.capabilities) return [];
  const descriptors = getProviderOptionDescriptors({
    caps: model.capabilities,
    selections: rawOptions,
  });
  if (descriptors.length === 0) return [];
  // Normalize explicit choices first; if none explicitly given, include the reasoning control's default so the card submits an explicit effort value.
  const explicit =
    rawOptions && rawOptions.length > 0
      ? buildExplicitProviderOptionSelectionsFromDescriptors(descriptors, rawOptions)
      : undefined;
  const selections: Array<ProviderOptionSelection> = explicit ? [...explicit] : [];
  const reasoning = descriptors.find(isReasoningControl);
  if (reasoning && !selections.some((entry) => entry.id === reasoning.id)) {
    const value = getProviderOptionCurrentValue(reasoning, null, null);
    if (value !== undefined) {
      selections.push({ id: reasoning.id, value });
    }
  }
  return selections;
}

/**
 * Resolves the initial preselected provider, model, and normalized options for the inline picker
 * card from the Assistant's recommendation, falling back to the environment default or first ready
 * enabled provider.
 */
export function resolveInitialAssistantModelPick(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly recommended?: AssistantModelPickRecommended | null;
  readonly defaultModelSelection?: ModelSelection | null;
  readonly settings?: Pick<ServerSettings, "providerModelPreferences"> | null;
}): AssistantModelPickSelection | null {
  if (input.providers.length === 0) return null;

  const pickFromProvider = (
    provider: ServerProvider,
    preferredModel: string | undefined,
    preferredOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
  ): AssistantModelPickSelection | null => {
    const models = visibleModelsForPickerProvider({
      provider,
      settings: input.settings,
      keepSlug: preferredModel,
    });
    if (models.length === 0) return null;
    const lowerPreferred = preferredModel?.trim().toLowerCase();
    const matchedModel =
      (lowerPreferred
        ? (models.find((m) => m.slug.toLowerCase() === lowerPreferred) ??
          models.find((m) => m.name.toLowerCase() === lowerPreferred) ??
          models.find(
            (m) =>
              m.slug.toLowerCase().includes(lowerPreferred) ||
              m.name.toLowerCase().includes(lowerPreferred),
          ))
        : undefined) ??
      models.find((m) => m.isDefault) ??
      models[0]!;
    return {
      providerInstanceId: provider.instanceId,
      model: matchedModel.slug,
      options: normalizeModelOptionsForModel(matchedModel, preferredOptions),
    };
  };

  const rec = input.recommended;
  if (rec) {
    if (rec.providerInstanceId) {
      const exactProvider = input.providers.find((p) => p.instanceId === rec.providerInstanceId);
      if (exactProvider) {
        const picked = pickFromProvider(exactProvider, rec.model, rec.options);
        if (picked) return picked;
      }
    }
    if (rec.model) {
      const lower = rec.model.trim().toLowerCase();
      const matchingProvider =
        input.providers.find((p) => p.models.some((m) => m.slug.toLowerCase() === lower)) ??
        input.providers.find((p) =>
          p.models.some(
            (m) =>
              m.name.toLowerCase() === lower ||
              m.slug.toLowerCase().includes(lower) ||
              m.name.toLowerCase().includes(lower),
          ),
        );
      if (matchingProvider) {
        const picked = pickFromProvider(matchingProvider, rec.model, rec.options);
        if (picked) return picked;
      }
    }
  }

  if (input.defaultModelSelection) {
    const defaultProvider = input.providers.find(
      (p) => p.instanceId === input.defaultModelSelection?.instanceId,
    );
    if (defaultProvider) {
      const picked = pickFromProvider(
        defaultProvider,
        input.defaultModelSelection.model,
        input.defaultModelSelection.options,
      );
      if (picked) return picked;
    }
  }

  for (const provider of input.providers) {
    const picked = pickFromProvider(provider, undefined, undefined);
    if (picked) return picked;
  }
  return null;
}

/**
 * Rebuilds the option list when the user switches to a different provider or model, carrying over
 * the previous effort value only if the new model accepts that option id and value.
 */
export function switchAssistantModelPickModel(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly previousOptions: ReadonlyArray<ProviderOptionSelection>;
}): AssistantModelPickSelection {
  const provider = input.providers.find((p) => p.instanceId === input.providerInstanceId);
  const modelRecord = provider?.models.find((m) => m.slug === input.model);
  return {
    providerInstanceId: input.providerInstanceId,
    model: input.model,
    options: normalizeModelOptionsForModel(modelRecord, input.previousOptions),
  };
}

/**
 * Extracts the selected model's primary reasoning/effort control (Claude `effort`, Codex
 * `reasoningEffort`, Antigravity `thought_level`, etc.) for rendering as a segmented control.
 */
export function resolveAssistantModelPickerEffortControl(input: {
  readonly model: ServerProviderModel | null | undefined;
  readonly options: ReadonlyArray<ProviderOptionSelection>;
}): AssistantModelPickerPrimaryControl | null {
  if (!input.model?.capabilities) return null;
  const descriptors = getProviderOptionDescriptors({
    caps: input.model.capabilities,
    selections: input.options,
  });
  const reasoning = descriptors.find(isReasoningControl);
  if (!reasoning) return null;
  if (reasoning.type === "select") {
    const choices = selectableProviderOptionChoices(reasoning);
    if (choices.length === 0) return null;
    const raw = getProviderOptionCurrentValue(reasoning, null, null);
    const selectedValue =
      typeof raw === "string" && choices.some((choice) => choice.id === raw)
        ? raw
        : (choices.find((choice) => choice.isDefault)?.id ?? choices[0]!.id);
    return {
      kind: "select",
      descriptor: reasoning,
      choices,
      selectedValue,
    };
  }
  const value = getProviderOptionCurrentValue(reasoning, null, null);
  return {
    kind: "boolean",
    descriptor: reasoning,
    value: value === true,
  };
}

export function setAssistantModelPickOption(
  options: ReadonlyArray<ProviderOptionSelection>,
  id: string,
  value: string | boolean,
): ReadonlyArray<ProviderOptionSelection> {
  const without = options.filter((entry) => entry.id !== id);
  return [...without, { id, value }];
}
