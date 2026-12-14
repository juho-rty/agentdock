import * as Application from "expo-application";
import Constants from "expo-constants";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";

import {
  DEFAULT_IOS_OTA_MANIFEST_URL,
  isNewerBuildVersion,
  parseOtaInstallResponse,
  parseOtaStatusJson,
  resolveOtaBaseUrl,
  resolveOtaStatusUrl,
  resolveSigningExpiryInfo,
  type SigningExpiryInfo,
} from "./iosOtaModel";

const FOREGROUND_RECHECK_INTERVAL_MS = 10 * 60 * 1_000;
const STATUS_FETCH_TIMEOUT_MS = 5_000;
const TRIGGER_INSTALL_TIMEOUT_MS = 8_000;
const INSTALL_STATUS_TIMEOUT_MS = 5_000;
const INSTALL_POLL_INTERVAL_MS = 2_000;
const INSTALL_MAX_POLL_DURATION_MS = 60_000;

interface StoreState {
  readonly checking: boolean;
  readonly installing: boolean;
  readonly installMessage: string | null;
  readonly remoteVersion: string | null;
  readonly remoteBuild: string | null;
  readonly lastCheckedAt: number | null;
  readonly error: string | null;
  readonly dismissedBannerKey: string | null;
}

export interface IosOtaSnapshot {
  readonly supported: boolean;
  readonly installedBuild: string | null;
  readonly remoteVersion: string | null;
  readonly remoteBuild: string | null;
  readonly hasNewerBuild: boolean;
  readonly checking: boolean;
  readonly installing: boolean;
  readonly installMessage: string | null;
  readonly lastCheckedAt: number | null;
  readonly error: string | null;
  readonly expiry: SigningExpiryInfo | null;
  readonly bannerKey: string | null;
  readonly shouldShowBanner: boolean;
}

let state: StoreState = {
  checking: false,
  installing: false,
  installMessage: null,
  remoteVersion: null,
  remoteBuild: null,
  lastCheckedAt: null,
  error: null,
  dismissedBannerKey: null,
};

let cachedSnapshot: IosOtaSnapshot | null = null;
let cachedDayBucket = -1;
const listeners = new Set<() => void>();
let appStateSubscriptionInstalled = false;
let inFlightCheck: Promise<{
  readonly ok: boolean;
  readonly hasNewerBuild: boolean;
  readonly remoteBuild: string | null;
  readonly error: string | null;
}> | null = null;
let inFlightInstall: Promise<{
  readonly message: string | null;
}> | null = null;

function notify() {
  cachedSnapshot = null;
  for (const listener of listeners) listener();
}

function getManifestUrl(): string {
  const configured = Constants.expoConfig?.extra?.otaManifestUrl;
  return typeof configured === "string" && configured.trim().length > 0
    ? configured.trim()
    : DEFAULT_IOS_OTA_MANIFEST_URL;
}

export function isIosPersonalTeamOtaSupported(): boolean {
  const extra = Constants.expoConfig?.extra;
  return (
    Platform.OS === "ios" &&
    extra?.iosPersonalTeamBuild === true &&
    extra.iosTestFlightBuild !== true
  );
}

function computeSnapshot(): IosOtaSnapshot {
  const supported = isIosPersonalTeamOtaSupported();
  const installedBuild = Application.nativeBuildVersion ?? null;
  const provisioningExpiresAt =
    typeof Constants.expoConfig?.extra?.provisioningExpiresAt === "string"
      ? Constants.expoConfig.extra.provisioningExpiresAt
      : null;
  // Always compute expiry from the installed binary's embedded provisioningExpiresAt / build timestamp.
  const expiry = supported
    ? resolveSigningExpiryInfo({
        provisioningExpiresAt,
        nativeBuildVersion: installedBuild,
      })
    : null;
  const hasNewerBuild = supported && isNewerBuildVersion(installedBuild, state.remoteBuild);
  const bannerKey = hasNewerBuild
    ? `build:${state.remoteBuild}`
    : expiry?.expiringSoon
      ? `expiry:${expiry.formattedDate}:${String(expiry.daysRemaining)}`
      : null;
  const shouldShowBanner =
    supported &&
    (state.installing || (bannerKey !== null && state.dismissedBannerKey !== bannerKey));

  return {
    supported,
    installedBuild,
    remoteVersion: state.remoteVersion,
    remoteBuild: state.remoteBuild,
    hasNewerBuild,
    checking: state.checking,
    installing: state.installing,
    installMessage: state.installMessage,
    lastCheckedAt: state.lastCheckedAt,
    error: state.error,
    expiry,
    bannerKey,
    shouldShowBanner,
  };
}

function getSnapshot(): IosOtaSnapshot {
  const dayBucket = Math.floor(Date.now() / (60 * 60 * 1_000));
  if (cachedSnapshot !== null && cachedDayBucket === dayBucket) {
    return cachedSnapshot;
  }
  cachedDayBucket = dayBucket;
  cachedSnapshot = computeSnapshot();
  return cachedSnapshot;
}

function ensureLifecycleInstalled() {
  if (appStateSubscriptionInstalled || !isIosPersonalTeamOtaSupported()) return;
  appStateSubscriptionInstalled = true;
  void checkIosOtaUpdate();
  AppState.addEventListener("change", (nextState) => {
    if (nextState !== "active") return;
    if (
      state.lastCheckedAt === null ||
      Date.now() - state.lastCheckedAt >= FOREGROUND_RECHECK_INTERVAL_MS
    ) {
      void checkIosOtaUpdate();
    } else {
      notify();
    }
  });
}

function subscribe(listener: () => void): () => void {
  ensureLifecycleInstalled();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useIosOtaUpdate(): IosOtaSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot);
}

export async function checkIosOtaUpdate(): Promise<{
  readonly ok: boolean;
  readonly hasNewerBuild: boolean;
  readonly remoteBuild: string | null;
  readonly error: string | null;
}> {
  if (!isIosPersonalTeamOtaSupported()) {
    return { ok: false, hasNewerBuild: false, remoteBuild: null, error: null };
  }
  if (inFlightCheck) return inFlightCheck;

  state = { ...state, checking: true, error: null };
  notify();

  inFlightCheck = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), STATUS_FETCH_TIMEOUT_MS);
    try {
      const statusUrl = resolveOtaStatusUrl(getManifestUrl());
      const separator = statusUrl.includes("?") ? "&" : "?";
      const response = await fetch(`${statusUrl}${separator}_t=${String(Date.now())}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${String(response.status)}`);
      }
      const status = parseOtaStatusJson(await response.text());
      if (!status) {
        throw new Error("OTA status build missing");
      }
      const hasNewerBuild = isNewerBuildVersion(Application.nativeBuildVersion, status.build);
      state = {
        ...state,
        checking: false,
        remoteVersion: status.version,
        remoteBuild: status.build,
        lastCheckedAt: Date.now(),
        error: null,
      };
      notify();
      return { ok: true, hasNewerBuild, remoteBuild: status.build, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not reach OTA server";
      state = {
        ...state,
        checking: false,
        lastCheckedAt: Date.now(),
        error: message,
      };
      notify();
      return { ok: false, hasNewerBuild: false, remoteBuild: state.remoteBuild, error: message };
    } finally {
      clearTimeout(timer);
      inFlightCheck = null;
    }
  })();

  return inFlightCheck;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Timed out reaching Mac OTA server. Keep iPhone unlocked on Wi-Fi.", {
        cause: error,
      });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function installIosOtaUpdate(): Promise<{
  readonly message: string | null;
}> {
  if (inFlightInstall) return inFlightInstall;

  const baseUrl = resolveOtaBaseUrl(getManifestUrl());
  state = {
    ...state,
    installing: true,
    installMessage: null,
    error: null,
  };
  notify();

  inFlightInstall = (async () => {
    try {
      const response = await fetchWithTimeout(
        `${baseUrl}/trigger-install`,
        { method: "POST" },
        TRIGGER_INSTALL_TIMEOUT_MS,
      );
      const data = parseOtaInstallResponse(await response.text());
      if (!response.ok || !data?.ok) {
        const reason =
          data?.message ??
          (!response.ok
            ? `HTTP ${String(response.status)}. Keep iPhone unlocked on Wi-Fi.`
            : "Keep iPhone unlocked on Wi-Fi.");
        throw new Error(reason);
      }

      if (data.status === "installed") {
        state = {
          ...state,
          installing: false,
          installMessage: data.message,
          error: null,
        };
        notify();
        void checkIosOtaUpdate();
        return { message: data.message };
      }

      state = {
        ...state,
        installing: true,
        installMessage: data.message,
      };
      notify();

      const deadline = Date.now() + INSTALL_MAX_POLL_DURATION_MS;
      while (Date.now() < deadline && state.installing) {
        await delay(INSTALL_POLL_INTERVAL_MS);
        if (!state.installing) break;

        let pollResponse: Response;
        try {
          pollResponse = await fetchWithTimeout(
            `${baseUrl}/install-status?_t=${String(Date.now())}`,
            { method: "GET" },
            INSTALL_STATUS_TIMEOUT_MS,
          );
        } catch {
          // Transient Wi-Fi or Tailscale hiccup during push: retry until deadline.
          continue;
        }

        const pollData = parseOtaInstallResponse(await pollResponse.text());
        if (!pollResponse.ok) {
          if (pollData && !pollData.ok && pollData.message) {
            throw new Error(pollData.message);
          }
          continue;
        }
        if (!pollData) continue;

        if (pollData.message && pollData.message !== state.installMessage) {
          state = { ...state, installMessage: pollData.message };
          notify();
        }
        if (!pollData.ok || pollData.status === "failed") {
          throw new Error(pollData.message ?? "Keep iPhone unlocked on Wi-Fi and try again.");
        }
        if (pollData.status === "installed") {
          state = {
            ...state,
            installing: false,
            installMessage: pollData.message,
            error: null,
          };
          notify();
          void checkIosOtaUpdate();
          return { message: pollData.message };
        }
      }

      throw new Error(
        state.installMessage ??
          "Timed out waiting for wireless install. Keep iPhone unlocked on Wi-Fi.",
      );
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : "Keep iPhone unlocked on Wi-Fi and try again.";
      state = {
        ...state,
        installing: false,
        installMessage: null,
        error: message,
      };
      notify();
      throw new Error(message, { cause: error });
    } finally {
      inFlightInstall = null;
    }
  })();

  return inFlightInstall;
}

export function dismissIosOtaBanner(): void {
  const currentKey = getSnapshot().bannerKey;
  if (!currentKey) return;
  state = { ...state, dismissedBannerKey: currentKey };
  notify();
}
