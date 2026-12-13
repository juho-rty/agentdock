import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveAssistantHost } from "./assistantHost.logic";

const local = EnvironmentId.make("env-local");
const hub = EnvironmentId.make("env-hub");
const host = (environmentId: EnvironmentId, label: string) => ({ environmentId, label });

describe("resolveAssistantHost", () => {
  it("uses this computer by default, then any host that can run the Assistant", () => {
    const hosts = [host(hub, "Mac mini"), host(local, "MacBook")];
    expect(
      resolveAssistantHost({
        preferredHostId: null,
        hosts,
        primaryEnvironmentId: local,
        environments: [],
      }),
    ).toEqual({ kind: "ready", host: hosts[1] });
    expect(
      resolveAssistantHost({
        preferredHostId: null,
        hosts: [hosts[0]!],
        primaryEnvironmentId: local,
        environments: [],
      }),
    ).toEqual({ kind: "ready", host: hosts[0] });
    expect(
      resolveAssistantHost({
        preferredHostId: null,
        hosts: [],
        primaryEnvironmentId: local,
        environments: [],
      }),
    ).toEqual({ kind: "none" });
  });

  it("uses the chosen host while it can run the Assistant", () => {
    const hosts = [host(local, "MacBook"), host(hub, "Mac mini")];
    expect(
      resolveAssistantHost({
        preferredHostId: hub,
        hosts,
        primaryEnvironmentId: local,
        environments: [],
      }),
    ).toEqual({ kind: "ready", host: hosts[1] });
  });

  it("reports a chosen host it cannot reach instead of falling back to this computer", () => {
    const hosts = [host(local, "MacBook")];
    const resolve = (environments: Parameters<typeof resolveAssistantHost>[0]["environments"]) =>
      resolveAssistantHost({
        preferredHostId: hub,
        hosts,
        primaryEnvironmentId: local,
        environments,
      });
    const known = { environmentId: hub, label: "Mac mini", enabled: true };

    expect(resolve([{ ...known, phase: "reconnecting" }])).toEqual({
      kind: "unreachable",
      environmentId: hub,
      label: "Mac mini",
      reason: "connecting",
    });
    expect(resolve([{ ...known, phase: "error" }])).toMatchObject({ reason: "offline" });
    expect(resolve([{ ...known, enabled: false, phase: "connected" }])).toMatchObject({
      reason: "offline",
    });
    expect(resolve([{ ...known, phase: "connected" }])).toMatchObject({ reason: "unavailable" });
    expect(resolve([])).toEqual({
      kind: "unreachable",
      environmentId: hub,
      label: null,
      reason: "missing",
    });
  });
});
