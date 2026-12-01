import { describe, expect, it } from "vite-plus/test";

import { adHocSealArgs, rewriteExecutableUuid, sealArgs, uuidOffsets } from "./mac-after-pack.ts";

function thinMachO(uuid: Buffer): Buffer {
  const buffer = Buffer.alloc(32 + 16 + 24);
  buffer.writeUInt32LE(0xfeedfacf, 0);
  buffer.writeUInt32LE(2, 16);
  buffer.writeUInt32LE(40, 20);
  buffer.writeUInt32LE(0x19, 32);
  buffer.writeUInt32LE(16, 36);
  buffer.writeUInt32LE(0x1b, 48);
  buffer.writeUInt32LE(24, 52);
  uuid.copy(buffer, 56);
  return buffer;
}

describe("rewriteExecutableUuid", () => {
  const electronUuid = Buffer.from("4C4C448B55553144A137BC5609565491", "hex");

  it("finds the LC_UUID payload after other load commands", () => {
    expect(uuidOffsets(thinMachO(electronUuid))).toEqual([56]);
  });

  it("replaces the shared Electron UUID with one derived from the app id and version", () => {
    const first = thinMachO(electronUuid);
    const second = thinMachO(electronUuid);
    expect(rewriteExecutableUuid(first, "com.agentdock.desktop", "0.1.58")).toBe(1);
    rewriteExecutableUuid(second, "com.agentdock.desktop", "0.1.58");
    const uuid = first.subarray(56, 72);
    expect(uuid.equals(electronUuid)).toBe(false);
    expect(uuid.equals(second.subarray(56, 72))).toBe(true);
    expect(uuid[6]! >> 4).toBe(5);

    const other = thinMachO(electronUuid);
    rewriteExecutableUuid(other, "com.t3tools.t3code", "0.1.58");
    expect(other.subarray(56, 72).equals(uuid)).toBe(false);

    const nextRelease = thinMachO(electronUuid);
    rewriteExecutableUuid(nextRelease, "com.agentdock.desktop", "0.1.59");
    expect(nextRelease.subarray(56, 72).equals(uuid)).toBe(false);
  });

  it("ignores files that are not 64-bit Mach-O", () => {
    expect(rewriteExecutableUuid(Buffer.alloc(64), "com.agentdock.desktop", "0.1.58")).toBe(0);
  });
});

describe("adHocSealArgs", () => {
  it("re-signs the whole bundle ad-hoc so macOS binds Info.plist and resources", () => {
    expect(adHocSealArgs("/out/AgentDock.app")).toEqual([
      "--force",
      "--deep",
      "--sign",
      "-",
      "/out/AgentDock.app",
    ]);
  });
});

describe("sealArgs", () => {
  it("seals ad-hoc when no signing identity is configured", () => {
    expect(sealArgs("/out/AgentDock.app", {})).toEqual(adHocSealArgs("/out/AgentDock.app"));
  });

  it("seals with the release certificate from its keychain so updates keep macOS grants", () => {
    expect(
      sealArgs("/out/AgentDock.app", {
        AGENTDOCK_MAC_SIGN_IDENTITY: "AgentDock Code Signing",
        AGENTDOCK_MAC_SIGN_KEYCHAIN: "/tmp/ci.keychain-db",
      }),
    ).toEqual([
      "--force",
      "--deep",
      "--sign",
      "AgentDock Code Signing",
      "--keychain",
      "/tmp/ci.keychain-db",
      "/out/AgentDock.app",
    ]);
  });
});
