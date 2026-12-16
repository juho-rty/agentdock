import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  filterEnabledModelPickerProviders,
  resolveAssistantModelPickerEffortControl,
  resolveInitialAssistantModelPick,
  selectAssistantModel,
  setAssistantModelPickOption,
  switchAssistantModelPickModel,
} from "./assistantModelPicker.ts";

function makeProvider(
  instanceId: string,
  driver: string,
  overrides: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-14T00:00:00.000Z",
    slashCommands: [],
    skills: [],
    models: [],
    ...overrides,
  } as ServerProvider;
}

const CLAUDE_PROVIDER = makeProvider("claudeAgent", "claudeAgent", {
  displayName: "Claude",
  models: [
    {
      slug: "claude-opus-5-5",
      name: "Opus 5.5",
      isCustom: false,
      isDefault: true,
      capabilities: {
        optionDescriptors: [
          {
            id: "effort",
            label: "Effort",
            type: "select",
            role: "reasoning",
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium" },
              { id: "high", label: "High", isDefault: true },
              { id: "max", label: "Max" },
            ],
          },
        ],
      },
    },
  ],
});

const CODEX_PROVIDER = makeProvider("codex", "codex", {
  displayName: "Codex",
  models: [
    {
      slug: "gpt-6-codex",
      name: "GPT-6 Codex",
      isCustom: false,
      isDefault: true,
      capabilities: {
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning effort",
            type: "select",
            role: "reasoning",
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium", isDefault: true },
              { id: "high", label: "High" },
              { id: "xhigh", label: "Extra High" },
            ],
          },
        ],
      },
    },
  ],
});

const ANTIGRAVITY_PROVIDER = makeProvider("antigravity", "antigravity", {
  displayName: "Antigravity",
  models: [
    {
      slug: "gemini-4-neon",
      name: "Gemini 4 Neon",
      isCustom: false,
      isDefault: true,
      capabilities: {
        optionDescriptors: [
          {
            id: "thought_level",
            label: "Thought level",
            type: "select",
            role: "reasoning",
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium" },
              { id: "high", label: "High", isDefault: true },
              { id: "xhigh", label: "Extra High" },
            ],
          },
        ],
      },
    },
  ],
});

const DISABLED_CURSOR = makeProvider("cursor", "cursor", {
  enabled: false,
  models: [{ slug: "cursor-fast", name: "Cursor Fast", isCustom: false, capabilities: null }],
});

describe("selectAssistantModel", () => {
  const astra = "gpt-6.3-astra";
  const edu = {
    ...CODEX_PROVIDER,
    displayName: "GPT_Edu",
    models: [{ slug: astra, name: "Astra", isCustom: false, capabilities: null }],
  };
  const pro = {
    ...edu,
    instanceId: ProviderInstanceId.make("codex-pro"),
    displayName: "GPT_Pro_Lite",
  };
  const settings = {
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: {
      ...DEFAULT_SERVER_SETTINGS.providerInstances,
      [pro.instanceId]: { driver: pro.driver, enabled: true, config: {} },
    },
  };
  const catalog = (...providers: ServerProvider[]) => ({
    providers,
    settings,
    assistantOpus: true,
  });

  it("uses Astra on the non-Edu Codex account even when the built-in instance is Edu", () => {
    const selection = { instanceId: pro.instanceId, model: astra };
    const project = { id: ProjectId.make("assistant"), defaultModelSelection: selection };
    const config = catalog(CLAUDE_PROVIDER, edu, pro);
    expect(selectAssistantModel(config)).toEqual(selection);
    expect(
      selectAssistantModel(config, config.providers, {
        ...project,
        defaultModelSelection: { ...selection, instanceId: edu.instanceId },
      }),
    ).toEqual(selection);
    expect(selectAssistantModel(config, [pro], project)).toEqual(selection);
    expect(selectAssistantModel(config, [CLAUDE_PROVIDER], project)).toBeNull();
    expect(selectAssistantModel(catalog(edu))).toBeNull();
    expect(selectAssistantModel(catalog({ ...pro, displayName: "ChatGPT Edu" }))).toBeNull();
    for (const change of [
      { installed: false },
      { enabled: false },
      { availability: "unavailable" as const },
      { auth: { status: "unauthenticated" as const } },
      { status: "error" as const },
      { models: [] },
      { updateRequiredModels: [{ slug: astra, name: "Astra", minVersion: "2.0.0" }] },
    ]) {
      expect(
        selectAssistantModel(catalog(edu, { ...pro, ...change })),
        JSON.stringify(change),
      ).toBeNull();
    }
  });

  it("preserves Opus and Sonnet on older Claude-only hosts", () => {
    const opus = CLAUDE_PROVIDER.models[0]!;
    const sonnet = { ...opus, slug: "claude-sonnet-5-5" };
    const config = catalog({ ...CLAUDE_PROVIDER, models: [sonnet, opus] });
    expect(selectAssistantModel(config)?.model).toBe(opus.slug);
    expect(selectAssistantModel({ ...config, assistantOpus: false })?.model).toBe(sonnet.slug);
    expect(selectAssistantModel(catalog({ ...CLAUDE_PROVIDER, models: [sonnet] }))?.model).toBe(
      sonnet.slug,
    );
    expect(
      selectAssistantModel(catalog({ ...CLAUDE_PROVIDER, models: [{ ...opus, isCustom: true }] })),
    ).toBeNull();
    expect(
      selectAssistantModel(
        catalog({ ...CLAUDE_PROVIDER, driver: ProviderDriverKind.make("opencode") }),
      ),
    ).toBeNull();
    expect(selectAssistantModel(catalog(CODEX_PROVIDER))).toBeNull();
  });
});

describe("assistantModelPicker", () => {
  it("hides disabled, unauthenticated, and unavailable providers", () => {
    const unauth = makeProvider("grok", "grok", {
      auth: { status: "unauthenticated" },
      models: [{ slug: "grok-4", name: "Grok 4", isCustom: false, capabilities: null }],
    });
    const enabled = filterEnabledModelPickerProviders({
      providers: [CLAUDE_PROVIDER, CODEX_PROVIDER, ANTIGRAVITY_PROVIDER, DISABLED_CURSOR, unauth],
    });
    expect(enabled.map((p) => p.instanceId)).toEqual(["claudeAgent", "codex", "antigravity"]);
  });

  it("keeps Edu available for manual use but never preselects it", () => {
    const edu = { ...CODEX_PROVIDER, displayName: "GPT_Edu" };
    const pro = { ...CODEX_PROVIDER, instanceId: ProviderInstanceId.make("codex-pro") };
    const providers = filterEnabledModelPickerProviders({ providers: [edu, pro] });
    expect(providers).toEqual([edu, pro]);
    const model = "gpt-6-codex";
    for (const recommended of [null, { model }, { model, providerInstanceId: edu.instanceId }]) {
      const pick = resolveInitialAssistantModelPick({
        providers,
        recommended,
        defaultModelSelection: { instanceId: edu.instanceId, model },
      });
      expect(pick?.providerInstanceId).toBe(pro.instanceId);
    }
    expect(resolveInitialAssistantModelPick({ providers: [edu] })).toBeNull();
  });

  it("preselects the recommended provider, model, and real effort option, and swaps cleanly across providers", () => {
    const enabled = [CLAUDE_PROVIDER, CODEX_PROVIDER, ANTIGRAVITY_PROVIDER];

    const initial = resolveInitialAssistantModelPick({
      providers: enabled,
      recommended: {
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
        options: [{ id: "thought_level", value: "xhigh" }],
      },
    });
    expect(initial).toEqual({
      providerInstanceId: "antigravity",
      model: "gemini-4-neon",
      options: [{ id: "thought_level", value: "xhigh" }],
    });

    const agEffort = resolveAssistantModelPickerEffortControl({
      model: ANTIGRAVITY_PROVIDER.models[0],
      options: initial!.options,
    });
    expect(agEffort).toMatchObject({
      kind: "select",
      descriptor: { id: "thought_level" },
      selectedValue: "xhigh",
    });

    // Switching to Codex replaces Antigravity's `thought_level` with Codex's default `reasoningEffort`.
    const switchedToCodex = switchAssistantModelPickModel({
      providers: enabled,
      providerInstanceId: ProviderInstanceId.make("codex"),
      model: "gpt-6-codex",
      previousOptions: initial!.options,
    });
    expect(switchedToCodex).toEqual({
      providerInstanceId: "codex",
      model: "gpt-6-codex",
      options: [{ id: "reasoningEffort", value: "medium" }],
    });

    // Updating effort updates only the target descriptor id.
    const bumped = setAssistantModelPickOption(switchedToCodex.options, "reasoningEffort", "xhigh");
    expect(bumped).toEqual([{ id: "reasoningEffort", value: "xhigh" }]);

    // Switching to Claude picks up Claude's real `effort` default.
    const switchedToClaude = switchAssistantModelPickModel({
      providers: enabled,
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-5-5",
      previousOptions: bumped,
    });
    expect(switchedToClaude).toEqual({
      providerInstanceId: "claudeAgent",
      model: "claude-opus-5-5",
      options: [{ id: "effort", value: "high" }],
    });
  });

  it("falls back to defaultModelSelection when the recommended provider is disabled", () => {
    const enabled = filterEnabledModelPickerProviders({
      providers: [CLAUDE_PROVIDER, DISABLED_CURSOR],
    });
    const initial = resolveInitialAssistantModelPick({
      providers: enabled,
      recommended: {
        providerInstanceId: ProviderInstanceId.make("cursor"),
        model: "cursor-fast",
      },
      defaultModelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-opus-5-5",
      },
    });
    expect(initial).toEqual({
      providerInstanceId: "claudeAgent",
      model: "claude-opus-5-5",
      options: [{ id: "effort", value: "high" }],
    });
  });
});
