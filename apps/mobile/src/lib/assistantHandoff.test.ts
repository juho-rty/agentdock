import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  type ServerConfig,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { handoffModel, handoffModelOptions, handoffRuntimeMode } from "./assistantHandoff";

const project = ProjectId.make("app");
const opus = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" };
const sonnet = { ...opus, model: "claude-sonnet-5-5" };
const codex = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-astra" };

function model(slug: string, extra: Record<string, unknown> = {}) {
  return { name: slug, slug, isCustom: false, capabilities: null, ...extra };
}

function provider(instanceId: string, driver: string, models: unknown[], extra = {}) {
  return {
    instanceId,
    driver,
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    models,
    ...extra,
  };
}

function config(extra: Partial<Record<keyof ServerConfig, unknown>> = {}, providers?: unknown[]) {
  return {
    providers: providers ?? [
      provider("claudeAgent", "claudeAgent", [
        model(opus.model, { isDefault: true }),
        model(sonnet.model),
        model("claude-opus-4-8", { isLegacy: true }),
      ]),
      provider("codex", "codex", [model(codex.model)]),
    ],
    settings: DEFAULT_SERVER_SETTINGS,
    ...extra,
  } as unknown as ServerConfig;
}

it("hands work off with full access unless the provider or a policy allows less", () => {
  expect(handoffRuntimeMode(config(), codex)).toBe("full-access");
  const limited = config({
    managedPolicy: { organization: "Acme", limits: { maxRuntimeMode: "auto-accept-edits" } },
  });
  expect(handoffRuntimeMode(limited, codex)).toBe("auto-accept-edits");
  const supervised = config({}, [
    provider("codex", "codex", [model(codex.model)], {
      supportedRuntimeModes: ["approval-required"],
    }),
  ]);
  expect(handoffRuntimeMode(supervised, codex)).toBe("approval-required");
});

it("offers every current model, not only the Assistant's", () => {
  const keys = handoffModelOptions(config(), project).map((o) => o.selection.model);
  expect(keys).toEqual([opus.model, sonnet.model, codex.model]);
  expect(handoffModelOptions(null, project)).toEqual([]);
});

it("keeps the person's pick, else starts where a new task there would", () => {
  const current = config();
  const options = handoffModelOptions(current, project);
  const pick = (input: Partial<Parameters<typeof handoffModel>[0]>) =>
    handoffModel({
      config: current,
      projectId: project,
      options,
      picked: null,
      projectDefault: null,
      sticky: null,
      ...input,
    });
  expect(pick({})).toEqual(opus);
  expect(pick({ sticky: codex })).toEqual(codex);
  expect(pick({ projectDefault: sonnet, sticky: codex })).toEqual(sonnet);
  expect(pick({ picked: codex, projectDefault: sonnet })).toEqual(codex);
  // A pick or default that is no longer offered gives way to the next.
  const gone = { ...codex, model: "retired" };
  expect(pick({ picked: gone, projectDefault: sonnet })).toEqual(sonnet);
  const eduOptions = options.map((option) => ({ ...option, providerLabel: "GPT_Edu" }));
  expect(pick({ options: eduOptions })).toBeNull();
  expect(pick({ options: eduOptions, picked: codex })).toEqual(codex);
});
