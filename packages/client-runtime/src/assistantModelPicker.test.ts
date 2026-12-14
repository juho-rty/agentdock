import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  filterEnabledModelPickerProviders,
  resolveAssistantModelPickerEffortControl,
  resolveInitialAssistantModelPick,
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
