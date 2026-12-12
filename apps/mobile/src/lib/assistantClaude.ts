import type { ModelSelection, ProjectId, ServerConfig } from "@t3tools/contracts";
import { buildModelOptions } from "./modelOptions";

// The ordinary composer may switch providers at a usage limit. Assistant
// requests stay on Claude, even after a disconnect or a project change.
export function assistantClaude(
  config: ServerConfig | null | undefined,
  projectId: ProjectId | null,
  preferred?: ModelSelection | null,
  locked?: ModelSelection | null,
): ModelSelection | null {
  if (!config) return null;
  const options = buildModelOptions(config, null, undefined, projectId).filter((option) => {
    if (option.providerDriver !== "claudeAgent" || option.isLegacy || option.isUnavailable)
      return false;
    const provider = config.providers.find((p) => p.instanceId === option.selection.instanceId);
    return (
      !!provider &&
      provider.availability !== "unavailable" &&
      !provider.updateRequiredModels?.some((m) => m.slug === option.selection.model) &&
      (!provider.supportedRuntimeModes?.length ||
        provider.supportedRuntimeModes.includes("approval-required"))
    );
  });
  const known = (model: ModelSelection) =>
    options.some(
      ({ selection }) =>
        selection.instanceId === model.instanceId && selection.model === model.model,
    );
  if (locked) return known(locked) ? locked : null;
  if (
    preferred &&
    (config.providers.some(
      (p) => p.instanceId === preferred.instanceId && p.driver === "claudeAgent",
    ) ||
      config.settings?.providerInstances[preferred.instanceId]?.driver === "claudeAgent")
  ) {
    return known(preferred) ? preferred : null;
  }
  const selected =
    options.find((o) => o.isDefault && o.providerKey === "claudeAgent") ??
    options.find((o) => o.isDefault) ??
    options.find((o) => o.selection.model.includes("sonnet")) ??
    options[0];
  return selected?.selection ?? null;
}
