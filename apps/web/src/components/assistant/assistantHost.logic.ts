import type { EnvironmentId } from "@t3tools/contracts";

interface HostCandidate {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

interface KnownEnvironment extends HostCandidate {
  readonly enabled: boolean;
  readonly phase: string;
}

export type AssistantHostResolution<Host extends HostCandidate> =
  | { readonly kind: "ready"; readonly host: Host }
  | { readonly kind: "none" }
  | {
      readonly kind: "unreachable";
      readonly environmentId: EnvironmentId;
      readonly label: string | null;
      /**
       * missing: not an environment this client knows; connecting: on its way; offline: not
       * connected; unavailable: connected but cannot host one.
       */
      readonly reason: "missing" | "connecting" | "offline" | "unavailable";
    };

/**
 * A chosen Assistant host is used only while it can host the Assistant. When it cannot, the
 * Assistant is unreachable rather than quietly moving to another computer, whose Assistant is a
 * different conversation with different memory.
 */
export function resolveAssistantHost<Host extends HostCandidate>(input: {
  readonly preferredHostId: EnvironmentId | null;
  readonly hosts: ReadonlyArray<Host>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly environments: ReadonlyArray<KnownEnvironment>;
}): AssistantHostResolution<Host> {
  const { preferredHostId, hosts, primaryEnvironmentId } = input;
  if (preferredHostId === null || preferredHostId === primaryEnvironmentId) {
    const host =
      (primaryEnvironmentId
        ? hosts.find((candidate) => candidate.environmentId === primaryEnvironmentId)
        : undefined) ?? hosts[0];
    return host ? { kind: "ready", host } : { kind: "none" };
  }
  const host = hosts.find((candidate) => candidate.environmentId === preferredHostId);
  if (host) return { kind: "ready", host };
  const known = input.environments.find(
    (environment) => environment.environmentId === preferredHostId,
  );
  return {
    kind: "unreachable",
    environmentId: preferredHostId,
    label: known?.label ?? null,
    reason:
      known === undefined
        ? "missing"
        : !known.enabled
          ? "offline"
          : known.phase === "connected"
            ? "unavailable"
            : known.phase === "connecting" || known.phase === "reconnecting"
              ? "connecting"
              : "offline",
  };
}
