import {
  filterEnabledModelPickerProviders,
  resolveAssistantModelPickerEffortControl,
  resolveInitialAssistantModelPick,
  setAssistantModelPickOption,
  switchAssistantModelPickModel,
  visibleModelsForPickerProvider,
  type AssistantModelPickSelection,
} from "@t3tools/client-runtime/assistant-model-picker";
import type {
  AssistantModelPickAnswerInput,
  AssistantModelPickRequest,
  EnvironmentId,
  ProviderInstanceId,
  ServerConfig,
  ServerProvider,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlayIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { EffortGlyph, resolveEffortGlyph } from "../chat/EffortGlyph";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { ModelEsque } from "../chat/providerIconUtils";
import { Button } from "../ui/button";

export function WebAssistantModelPickCard(props: {
  readonly request: AssistantModelPickRequest;
  readonly environmentId: EnvironmentId;
  readonly serverConfig: Pick<ServerConfig, "settings" | "managedPolicy"> | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly submitting: boolean;
  readonly onAnswer: (input: AssistantModelPickAnswerInput) => Promise<unknown>;
}) {
  const gt = useGT();
  const projectId = props.request.projectId ?? null;
  const serverSettings = props.serverConfig?.settings;

  const enabledProviders = filterEnabledModelPickerProviders({
    providers: props.providers,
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
  const effectiveSelection = selection ?? initialSelection;

  const enabledIds = new Set(enabledProviders.map((provider) => provider.instanceId));
  const rawEntries = serverSettings
    ? providerInstanceEntriesFor(enabledProviders, serverSettings, projectId)
    : enabledProviders.map((snapshot) => ({
        instanceId: snapshot.instanceId,
        driverKind: snapshot.driver,
        displayName: snapshot.displayName ?? snapshot.instanceId,
        accentColor: snapshot.accentColor,
        continuationGroupKey: snapshot.continuation?.groupKey,
        enabled: true,
        installed: snapshot.installed,
        status: snapshot.status,
        isDefault: false,
        isAvailable: snapshot.availability !== "unavailable",
        snapshot,
        models: snapshot.models,
      }));
  const instanceEntries = rawEntries.filter(
    (entry) => entry.enabled && enabledIds.has(entry.instanceId),
  );

  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<ModelEsque>>();
  for (const provider of enabledProviders) {
    const models = visibleModelsForPickerProvider({
      provider,
      settings: serverSettings ?? null,
      keepSlug:
        effectiveSelection?.providerInstanceId === provider.instanceId
          ? effectiveSelection.model
          : props.request.recommended?.model,
    });
    modelOptionsByInstance.set(provider.instanceId, models);
  }

  const activeProvider = effectiveSelection
    ? enabledProviders.find((p) => p.instanceId === effectiveSelection.providerInstanceId)
    : undefined;
  const activeModel = activeProvider?.models.find((m) => m.slug === effectiveSelection?.model);

  const effortControl = resolveAssistantModelPickerEffortControl({
    model: activeModel,
    options: effectiveSelection?.options ?? [],
  });

  const effortGlyph =
    effortControl?.kind === "select"
      ? resolveEffortGlyph(effortControl.descriptor, effortControl.selectedValue)
      : null;

  const handleModelChange = (instanceId: ProviderInstanceId, model: string) => {
    setSelection((current) =>
      switchAssistantModelPickModel({
        providers: enabledProviders,
        providerInstanceId: instanceId,
        model,
        previousOptions: (current ?? initialSelection)?.options ?? [],
      }),
    );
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

  return (
    <section
      data-assistant-model-pick-card
      className="rounded-2xl border border-border/80 bg-card p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-muted-foreground">
            {gt("Choose model & effort")}
          </div>
          <p className="mt-0.5 text-sm font-semibold text-foreground">{props.request.summary}</p>
        </div>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt("Cancel")}
          disabled={props.submitting}
          onClick={handleCancel}
        >
          <XIcon className="size-3.5" />
        </Button>
      </div>

      {effectiveSelection && instanceEntries.length > 0 ? (
        <div className="mt-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <ProviderModelPicker
              environmentId={props.environmentId}
              activeInstanceId={effectiveSelection.providerInstanceId}
              model={effectiveSelection.model}
              lockedProvider={null}
              instanceEntries={instanceEntries}
              modelOptionsByInstance={modelOptionsByInstance}
              disabled={props.submitting}
              size="sm"
              triggerClassName="h-9 max-w-full rounded-xl border border-border/80 bg-muted/40 px-3 text-sm font-medium text-foreground hover:bg-muted/70"
              triggerSuffix={
                effortGlyph ? (
                  <span className="ms-1 flex shrink-0 items-center gap-1 text-muted-foreground">
                    {effortGlyph.special ? (
                      <span className="text-xs">{effortGlyph.special}</span>
                    ) : (
                      <EffortGlyph
                        count={effortGlyph.count}
                        filled={effortGlyph.filled}
                        size="sm"
                      />
                    )}
                  </span>
                ) : null
              }
              onInstanceModelChange={handleModelChange}
            />
          </div>

          {effortControl ? (
            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">
                {effortControl.descriptor.label}
              </div>
              {effortControl.kind === "select" ? (
                <div
                  role="radiogroup"
                  aria-label={effortControl.descriptor.label}
                  className="inline-flex max-w-full flex-wrap rounded-xl bg-muted/60 p-0.5 ring-1 ring-border/50"
                >
                  {effortControl.choices.map((choice) => {
                    const checked = choice.id === effortControl.selectedValue;
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        disabled={props.submitting}
                        onClick={() =>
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
                          "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                          checked
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {choice.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  role="radiogroup"
                  aria-label={effortControl.descriptor.label}
                  className="inline-flex rounded-xl bg-muted/60 p-0.5 ring-1 ring-border/50"
                >
                  {([false, true] as const).map((boolVal) => {
                    const checked = effortControl.value === boolVal;
                    return (
                      <button
                        key={String(boolVal)}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        disabled={props.submitting}
                        onClick={() =>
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
                          "cursor-pointer rounded-lg px-3 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                          checked
                            ? "bg-background text-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {boolVal
                          ? gt("On", { $context: "option state" })
                          : gt("Off", { $context: "option state" })}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">
          {gt("No enabled models available on this computer.")}
        </p>
      )}

      <div className="mt-3.5 flex items-center justify-end gap-2">
        <Button
          type="button"
          size="sm-pill"
          variant="outline"
          disabled={props.submitting}
          onClick={handleCancel}
        >
          {gt("Cancel")}
        </Button>
        <Button
          type="button"
          size="sm-pill"
          disabled={!effectiveSelection || props.submitting}
          onClick={handleStart}
        >
          <PlayIcon className="size-3.5 fill-current" />
          {gt("Start")}
        </Button>
      </div>
    </section>
  );
}
