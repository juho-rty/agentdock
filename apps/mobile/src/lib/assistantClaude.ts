import type { ModelSelection, ProjectId, ServerConfig } from "@t3tools/contracts";
import { isAssistantSonnet } from "@t3tools/shared/assistantRouting";
import { buildModelOptions } from "./modelOptions";

// Keep both a private exchange and a reviewed handoff on the selected Sonnet account.
export function assistantClaude(
  config: ServerConfig | null | undefined,
  projectId: ProjectId | null,
  preferred?: ModelSelection | null,
  locked?: ModelSelection | null,
): ModelSelection | null {
  if (!config) return null;
  const account =
    locked?.instanceId ??
    (preferred &&
    (config.providers.some(
      (p) => p.instanceId === preferred.instanceId && p.driver === "claudeAgent",
    ) ||
      config.settings?.providerInstances[preferred.instanceId]?.driver === "claudeAgent")
      ? preferred.instanceId
      : undefined);
  const options = buildModelOptions(config, null, undefined, projectId).filter((option) => {
    const { selection } = option;
    if (account && selection.instanceId !== account) return false;
    if (
      option.providerDriver !== "claudeAgent" ||
      option.isLegacy ||
      option.isUnavailable ||
      !isAssistantSonnet(selection.model)
    )
      return false;
    const provider = config.providers.find((p) => p.instanceId === selection.instanceId);
    return (
      !!provider &&
      provider.availability !== "unavailable" &&
      provider.status !== "error" &&
      provider.supportsTextGeneration !== false &&
      provider.models.some(
        (m) =>
          m.slug === selection.model &&
          !m.isLegacy &&
          !m.isCustom &&
          m.supportsTextGeneration !== false,
      ) &&
      !provider.updateRequiredModels?.some((m) => m.slug === selection.model) &&
      (!provider.supportedRuntimeModes?.length ||
        provider.supportedRuntimeModes.includes("approval-required"))
    );
  });
  if (locked) return options.some((o) => o.selection.model === locked.model) ? locked : null;
  const primary = options.filter((o) => o.providerKey === "claudeAgent");
  const pool = primary.length ? primary : options;
  const selected =
    pool.find((o) => o.selection.model === preferred?.model) ??
    pool.find((o) => o.isDefault) ??
    pool.find((o) => o.selection.model === "sonnet") ??
    pool[0];
  return selected?.selection ?? null;
}
