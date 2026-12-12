import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  type ServerConfig,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { assistantClaude } from "./assistantClaude";

const project = ProjectId.make("app");
const work = { instanceId: ProviderInstanceId.make("work"), model: "work-model" };
const main = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "standard" };
const other = { instanceId: ProviderInstanceId.make("codex"), model: "standard" };

function provider(selection: typeof main, driver = "claudeAgent") {
  return {
    driver,
    instanceId: selection.instanceId,
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    models: [
      {
        name: "Fixture",
        slug: selection.model,
        isDefault: true,
        isCustom: false,
        capabilities: null,
      },
    ],
  };
}

function catalog(...providers: unknown[]) {
  return {
    providers,
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        ...DEFAULT_SERVER_SETTINGS.providerInstances,
        [work.instanceId]: { driver: "claudeAgent", enabled: true, config: {} },
      },
    },
  } as unknown as ServerConfig;
}

it("selects only the Claude driver, preserving a Claude project choice over the default account", () => {
  const config = catalog(provider(other, "codex"), provider(work), provider(main));
  expect(assistantClaude(config, project, other)).toEqual(main);
  expect(assistantClaude(config, project, work)).toEqual(work);
  expect(assistantClaude(config, project, work, main)).toEqual(main);
  expect(assistantClaude(config, project, main, other)).toBeNull();
  expect(assistantClaude(catalog(provider(other, "codex")), project)).toBeNull();
  expect(assistantClaude(catalog(provider(main, "opencode")), project)).toBeNull();
});

it("does not reassign a resumed or queued request when the original Claude account is unavailable", () => {
  expect(assistantClaude(catalog(provider(main), provider(work)), project, main, work)).toEqual(
    work,
  );
  for (const change of [
    { installed: false },
    { availability: "unavailable" },
    { auth: { status: "unauthenticated" } },
    { supportedRuntimeModes: ["full-access"] },
    { models: [] },
    { updateRequiredModels: [{ slug: work.model }] },
  ]) {
    const config = catalog(provider(main), { ...provider(work), ...change });
    expect(assistantClaude(config, project, main, work), JSON.stringify(change)).toBeNull();
    expect(assistantClaude(config, project, work), JSON.stringify(change)).toBeNull();
  }
  const denied = catalog(provider(main));
  const settings = {
    ...denied.settings,
    projectSettingsOverrides: {
      [project]: { providerInstances: { [main.instanceId]: { enabled: false } } },
    },
  };
  expect(assistantClaude({ ...denied, settings }, project, main)).toBeNull();
});
