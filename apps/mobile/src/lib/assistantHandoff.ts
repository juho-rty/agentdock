import {
  managedRuntimeModeDenial,
  RuntimeMode,
  type ModelSelection,
  type ProjectId,
  type ServerConfig,
} from "@t3tools/contracts";
import {
  buildModelOptions,
  isModelSelectionUnavailable,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
  type ModelOption,
} from "./modelOptions";

/**
 * A handed-off task runs with full access, like a task started by hand. A provider without it, or
 * an administrator's policy, lowers that to the broadest mode both allow.
 */
export function handoffRuntimeMode(
  config: ServerConfig | null | undefined,
  selection: ModelSelection,
): RuntimeMode | null {
  const provider = config?.providers.find((p) => p.instanceId === selection.instanceId);
  const supported = provider?.supportedRuntimeModes;
  return (
    RuntimeMode.literals.findLast(
      (mode) =>
        (!supported?.length || supported.includes(mode)) &&
        managedRuntimeModeDenial(config?.managedPolicy, mode) === undefined,
    ) ?? null
  );
}

/** Models a handoff can start on: every usable model the person could pick for a new task. */
export function handoffModelOptions(
  config: ServerConfig | null | undefined,
  projectId: ProjectId | null,
): readonly ModelOption[] {
  if (!config) return [];
  return buildModelOptions(config, null, undefined, projectId).filter(
    (option) =>
      !option.isUnavailable &&
      !option.isLegacy &&
      !option.isHidden &&
      !option.providerUpdateRequired?.updateRequiredModels?.some(
        (gated) => gated.slug === option.selection.model,
      ) &&
      handoffRuntimeMode(config, option.selection) !== null &&
      !isModelSelectionUnavailable(config, option.selection, projectId),
  );
}

export function sameModel(a: ModelSelection | null, b: ModelSelection | null) {
  return !!a && !!b && a.instanceId === b.instanceId && a.model === b.model;
}

/**
 * The person's pick while it is offered there; otherwise what a new task there starts with: the
 * project's default model, then the last one chosen for a new task, then the provider default.
 */
export function handoffModel(input: {
  readonly config: ServerConfig | null | undefined;
  readonly projectId: ProjectId | null;
  readonly options: readonly ModelOption[];
  readonly picked: ModelSelection | null;
  readonly projectDefault: ModelSelection | null;
  readonly sticky: ModelSelection | null;
}): ModelSelection | null {
  const { options } = input;
  const offered = (selection: ModelSelection | null) =>
    !!selection && options.some((option) => sameModel(option.selection, selection));
  if (offered(input.picked)) return input.picked;
  for (const fallback of [input.projectDefault, input.sticky]) {
    const usable = resolveDefaultableModelSelection(input.config, fallback, input.projectId);
    if (offered(usable)) return usable;
  }
  return resolveNewTaskModelSelection({
    draftSelection: null,
    projectDefaultSelection: null,
    stickySelection: null,
    modelOptions: options,
  });
}
