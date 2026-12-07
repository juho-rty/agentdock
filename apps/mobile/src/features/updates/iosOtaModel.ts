export const DEFAULT_IOS_OTA_MANIFEST_URL =
  "https://s-mac-mini.tail029af8.ts.net/ios/manifest.plist";

export const DEFAULT_IOS_OTA_STATUS_URL = "https://s-mac-mini.tail029af8.ts.net/ios/status.json";

export const PERSONAL_TEAM_SIGNING_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
export const SIGNING_EXPIRY_WARNING_DAYS = 2;
const DAY_MS = 24 * 60 * 60 * 1_000;

export interface SigningExpiryInfo {
  readonly expiresAtMs: number;
  readonly daysRemaining: number;
  readonly formattedDate: string;
  readonly expiringSoon: boolean;
  readonly expired: boolean;
}

export interface OtaStatusInfo {
  readonly version: string | null;
  readonly build: string;
  readonly expiresAt: string | null;
}

export type OtaInstallStatus = "idle" | "started" | "running" | "installed" | "failed";

export interface OtaInstallResponse {
  readonly ok: boolean;
  readonly status?: OtaInstallStatus;
  readonly message: string | null;
}

export function parseManifestBundleVersion(plistXml: string): string | null {
  const match = /<key>\s*bundle-version\s*<\/key>\s*<string>\s*([^<\s]+)\s*<\/string>/i.exec(
    plistXml,
  );
  return match?.[1]?.trim() || null;
}

export function parseOtaStatusJson(text: string): OtaStatusInfo | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    const rawBuild =
      typeof record.build === "string"
        ? record.build.trim()
        : typeof record.build === "number" && Number.isFinite(record.build)
          ? String(Math.trunc(record.build))
          : "";
    if (!rawBuild) return null;
    const version =
      typeof record.version === "string" && record.version.trim().length > 0
        ? record.version.trim()
        : null;
    const expiresAt =
      typeof record.expiresAt === "string" && record.expiresAt.trim().length > 0
        ? record.expiresAt.trim()
        : null;
    return {
      version,
      build: rawBuild,
      expiresAt,
    };
  } catch {
    return null;
  }
}

export function parseOtaInstallResponse(text: string): OtaInstallResponse | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    const rawStatus = typeof record.status === "string" ? record.status.trim().toLowerCase() : "";
    let status: OtaInstallStatus | undefined;
    if (rawStatus === "idle") status = "idle";
    else if (rawStatus === "started") status = "started";
    else if (rawStatus === "running" || rawStatus === "installing") status = "running";
    else if (
      rawStatus === "installed" ||
      rawStatus === "completed" ||
      rawStatus === "succeeded" ||
      rawStatus === "done"
    ) {
      status = "installed";
    } else if (rawStatus === "failed" || rawStatus === "error") {
      status = "failed";
    }
    const ok =
      typeof record.ok === "boolean"
        ? record.ok
        : status !== undefined
          ? status !== "failed"
          : false;
    const rawMessage =
      typeof record.message === "string" && record.message.trim().length > 0
        ? record.message.trim()
        : typeof record.error === "string" && record.error.trim().length > 0
          ? record.error.trim()
          : null;
    return {
      ok,
      ...(status !== undefined ? { status } : {}),
      message: rawMessage,
    };
  } catch {
    return null;
  }
}

export function resolveOtaBaseUrl(manifestOrBaseUrl: string): string {
  const withoutQuery = manifestOrBaseUrl.trim().split(/[?#]/)[0] ?? "";
  return withoutQuery.replace(/\/(?:manifest\.plist|status\.json)\/?$/i, "").replace(/\/+$/, "");
}

export function resolveOtaStatusUrl(manifestOrBaseUrl: string): string {
  const trimmed = manifestOrBaseUrl.trim();
  if (/\/manifest\.plist(?=$|[?#])/i.test(trimmed)) {
    return trimmed.replace(/\/manifest\.plist(?=$|[?#])/i, "/status.json");
  }
  if (/\/status\.json(?=$|[?#])/i.test(trimmed)) {
    return trimmed;
  }
  return `${resolveOtaBaseUrl(trimmed)}/status.json`;
}

export function isNewerBuildVersion(
  installedBuild: string | null | undefined,
  remoteBuild: string | null | undefined,
): boolean {
  const installed = installedBuild?.trim() ?? "";
  const remote = remoteBuild?.trim() ?? "";
  if (!installed || !remote || installed === remote) return false;
  if (/^\d+$/.test(installed) && /^\d+$/.test(remote)) {
    try {
      return BigInt(remote) > BigInt(installed);
    } catch {
      return remote > installed;
    }
  }
  return remote.localeCompare(installed, undefined, { numeric: true }) > 0;
}

export function parseBuildVersionTimestampMs(
  buildVersion: string | null | undefined,
): number | null {
  const trimmed = buildVersion?.trim() ?? "";
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const date = new Date(year, month - 1, day, hour, minute, 0, 0);
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function resolveSigningExpiryInfo(input: {
  readonly provisioningExpiresAt: string | null | undefined;
  readonly nativeBuildVersion: string | null | undefined;
  readonly nowMs?: number;
}): SigningExpiryInfo | null {
  const nowMs = input.nowMs ?? Date.now();
  const buildTimestampMs = parseBuildVersionTimestampMs(input.nativeBuildVersion);
  const parsedExplicitMs = input.provisioningExpiresAt
    ? Date.parse(input.provisioningExpiresAt)
    : Number.NaN;

  let expiresAtMs: number | null = null;
  if (Number.isFinite(parsedExplicitMs)) {
    // If Xcode renewed an expired profile mid-build after app.config evaluated, fall back to build + 7d.
    if (buildTimestampMs !== null && parsedExplicitMs <= buildTimestampMs) {
      expiresAtMs = buildTimestampMs + PERSONAL_TEAM_SIGNING_TTL_MS;
    } else {
      expiresAtMs = parsedExplicitMs;
    }
  } else if (buildTimestampMs !== null) {
    expiresAtMs = buildTimestampMs + PERSONAL_TEAM_SIGNING_TTL_MS;
  }

  if (expiresAtMs === null) return null;

  const remainingMs = expiresAtMs - nowMs;
  const daysRemaining = remainingMs <= 0 ? 0 : Math.ceil(remainingMs / DAY_MS);
  const expiryDate = new Date(expiresAtMs);
  const formattedDate = `${String(expiryDate.getFullYear())}-${String(expiryDate.getMonth() + 1).padStart(2, "0")}-${String(expiryDate.getDate()).padStart(2, "0")}`;

  return {
    expiresAtMs,
    daysRemaining,
    formattedDate,
    expiringSoon: daysRemaining <= SIGNING_EXPIRY_WARNING_DAYS,
    expired: remainingMs <= 0,
  };
}
