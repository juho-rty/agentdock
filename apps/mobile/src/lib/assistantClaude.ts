import type { ModelSelection, ProviderInstanceId, ServerConfig } from "@t3tools/contracts";
import { isAssistantOpus, isAssistantSonnet } from "@t3tools/shared/assistantRouting";
import { buildModelOptions } from "./modelOptions";

/**
 * The Claude model that answers the Assistant: Opus on a server that takes it, else Sonnet.
 * A conversation keeps the account it started on, so its messages never move to another one.
 */
export function assistantClaude(
  config: ServerConfig | null | undefined,
  account?: ProviderInstanceId | null,
): ModelSelection | null {
  if (!config) return null;
  const options = buildModelOptions(config, null, undefined, null).filter((option) => {
    const { selection } = option;
    if (account && selection.instanceId !== account) return false;
    if (option.providerDriver !== "claudeAgent" || option.isLegacy || option.isUnavailable)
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
      !provider.updateRequiredModels?.some((m) => m.slug === selection.model)
    );
  });
  const opus = config.assistantOpus
    ? options.filter((o) => isAssistantOpus(o.selection.model))
    : [];
  const fits = opus.length ? opus : options.filter((o) => isAssistantSonnet(o.selection.model));
  const primary = fits.filter((o) => o.providerKey === "claudeAgent");
  const pool = primary.length ? primary : fits;
  return (pool.find((o) => o.isDefault) ?? pool[0])?.selection ?? null;
}
