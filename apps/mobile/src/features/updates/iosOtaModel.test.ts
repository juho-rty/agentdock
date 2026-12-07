import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_IOS_OTA_MANIFEST_URL,
  DEFAULT_IOS_OTA_STATUS_URL,
  isNewerBuildVersion,
  parseManifestBundleVersion,
  parseOtaInstallResponse,
  parseOtaStatusJson,
  resolveOtaBaseUrl,
  resolveOtaStatusUrl,
  resolveSigningExpiryInfo,
} from "./iosOtaModel";

describe("iosOtaModel", () => {
  it("parses version, build, and expiresAt from status.json", () => {
    expect(
      parseOtaStatusJson(
        '{"version":"0.1.61","build":"202612062242","expiresAt":"2026-12-11T02:12:58Z"}',
      ),
    ).toEqual({
      version: "0.1.61",
      build: "202612062242",
      expiresAt: "2026-12-11T02:12:58Z",
    });
    expect(parseOtaStatusJson('{"build":"202612062242"}')).toEqual({
      version: null,
      build: "202612062242",
      expiresAt: null,
    });
    expect(parseOtaStatusJson("{}")).toBeNull();
    expect(parseOtaStatusJson("not-json")).toBeNull();
  });

  it("derives status.json and Mac Wi-Fi push base URLs from otaManifestUrl", () => {
    expect(resolveOtaStatusUrl(DEFAULT_IOS_OTA_MANIFEST_URL)).toBe(DEFAULT_IOS_OTA_STATUS_URL);
    expect(resolveOtaStatusUrl("https://example.com/ios/manifest.plist?a=1&b=2")).toBe(
      "https://example.com/ios/status.json?a=1&b=2",
    );
    expect(resolveOtaBaseUrl(DEFAULT_IOS_OTA_MANIFEST_URL)).toBe(
      "https://s-mac-mini.tail029af8.ts.net/ios",
    );
    expect(resolveOtaBaseUrl("https://example.com/ios/status.json?x=1")).toBe(
      "https://example.com/ios",
    );
  });

  it("parses Mac Wi-Fi push trigger-install and install-status responses", () => {
    expect(
      parseOtaInstallResponse(
        '{"ok":true,"status":"started","message":"Keep iPhone unlocked on Wi-Fi"}',
      ),
    ).toEqual({
      ok: true,
      status: "started",
      message: "Keep iPhone unlocked on Wi-Fi",
    });
    expect(parseOtaInstallResponse('{"ok":true,"status":"installed"}')).toEqual({
      ok: true,
      status: "installed",
      message: null,
    });
    expect(
      parseOtaInstallResponse(
        '{"ok":false,"status":"failed","error":"No unlocked iPhone on Wi-Fi"}',
      ),
    ).toEqual({
      ok: false,
      status: "failed",
      message: "No unlocked iPhone on Wi-Fi",
    });
  });

  it("parses bundle-version from an Apple OTA manifest plist for backwards compatibility", () => {
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>items</key><array><dict>
<key>metadata</key><dict><key>bundle-identifier</key><string>kr.ac.snu.jeongjuho.agentdock</string><key>bundle-version</key><string>202611261530</string></dict>
</dict></array></dict></plist>`;
    expect(parseManifestBundleVersion(plist)).toBe("202611261530");
    expect(parseManifestBundleVersion("<plist></plist>")).toBeNull();
  });

  it("compares timestamp build versions numerically", () => {
    expect(isNewerBuildVersion("202611261345", "202611261530")).toBe(true);
    expect(isNewerBuildVersion("202611261530", "202611261530")).toBe(false);
    expect(isNewerBuildVersion("202611261530", "202611261345")).toBe(false);
  });

  it("computes remaining signing days and warns at 2 days or less", () => {
    const nowMs = Date.parse("2026-11-26T06:00:00Z");
    const healthy = resolveSigningExpiryInfo({
      provisioningExpiresAt: "2026-12-03T06:00:00Z",
      nativeBuildVersion: "202611261500",
      nowMs,
    });
    expect(healthy?.daysRemaining).toBe(7);
    expect(healthy?.expiringSoon).toBe(false);

    const warning = resolveSigningExpiryInfo({
      provisioningExpiresAt: "2026-11-28T01:00:00Z",
      nativeBuildVersion: "202611211000",
      nowMs,
    });
    expect(warning?.daysRemaining).toBe(2);
    expect(warning?.expiringSoon).toBe(true);
  });
});
