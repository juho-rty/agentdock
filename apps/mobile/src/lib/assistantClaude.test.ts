import { DEFAULT_SERVER_SETTINGS, ProviderInstanceId, type ServerConfig } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { assistantClaude } from "./assistantClaude";

const work = { instanceId: ProviderInstanceId.make("work"), model: "claude-sonnet-5" };
const main = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-sonnet-5-5" };
const opus = { ...main, model: "claude-opus-5-5" };
const other = { instanceId: ProviderInstanceId.make("codex"), model: "standard" };

function model(slug: string, isDefault = true) {
  return { name: "Fixture", slug, isDefault, isCustom: false, capabilities: null };
}

function provider(selection: typeof main, driver = "claudeAgent", extra: string[] = []) {
  return {
    driver,
    instanceId: selection.instanceId,
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    models: [model(selection.model), ...extra.map((slug) => model(slug, false))],
  };
}

function catalog(...providers: unknown[]) {
  return {
    assistantOpus: true,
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

it("answers with Opus, and with Sonnet only on a server that predates Opus", () => {
  const config = catalog(provider(main, "claudeAgent", [opus.model]));
  expect(assistantClaude(config)).toEqual(opus);
  expect(assistantClaude({ ...config, assistantOpus: undefined })).toEqual(main);
  // An account without Opus still answers, with its Sonnet.
  expect(assistantClaude(catalog(provider(main)))).toEqual(main);
  expect(assistantClaude(catalog(provider({ ...main, model: "claude-haiku-5-5" })))).toBeNull();
  expect(
    assistantClaude(
      catalog({ ...provider(opus), models: [{ ...model(opus.model), isCustom: true }] }),
    ),
  ).toBeNull();
});

it("selects only the Claude driver and keeps a conversation on its own account", () => {
  const config = catalog(provider(other, "codex"), provider(work), provider(main));
  expect(assistantClaude(config)).toEqual(main);
  expect(assistantClaude(config, work.instanceId)).toEqual(work);
  expect(assistantClaude(config, other.instanceId)).toBeNull();
  expect(assistantClaude(catalog(provider(other, "codex")))).toBeNull();
  expect(assistantClaude(catalog(provider(main, "opencode")))).toBeNull();
});

it("does not move a conversation when its Claude account becomes unavailable", () => {
  for (const change of [
    { installed: false },
    { availability: "unavailable" },
    { auth: { status: "unauthenticated" } },
    { status: "error" },
    { models: [] },
    { updateRequiredModels: [{ slug: work.model }] },
  ]) {
    const config = catalog(provider(main), { ...provider(work), ...change });
    expect(assistantClaude(config, work.instanceId), JSON.stringify(change)).toBeNull();
    expect(assistantClaude(config), JSON.stringify(change)).toEqual(main);
  }
});
