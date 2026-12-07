import { describe, expect, it } from "vite-plus/test";

import {
  isSameSyncedFolderRoot,
  syncedFolderKey,
  syncedFolderLocationOf,
  syncedFolderPathOn,
} from "./syncedFolder.ts";

describe("syncedFolderLocationOf", () => {
  it("finds the Dropbox folder wherever each machine keeps it", () => {
    expect(syncedFolderLocationOf("/Volumes/LAB_SSD/Dropbox/Research/[2025]Hydrogel")).toEqual({
      provider: "dropbox",
      account: "",
      rootPath: "/Volumes/LAB_SSD/Dropbox",
      relativePath: "Research/[2025]Hydrogel",
    });
    expect(
      syncedFolderLocationOf("/Users/mac/Library/CloudStorage/Dropbox/Research/[2025]Hydrogel/"),
    ).toEqual({
      provider: "dropbox",
      account: "",
      rootPath: "/Users/mac/Library/CloudStorage/Dropbox",
      relativePath: "Research/[2025]Hydrogel",
    });
    expect(syncedFolderLocationOf("C:\\Users\\me\\Dropbox\\Research\\[2025]Hydrogel")).toEqual({
      provider: "dropbox",
      account: "",
      rootPath: "C:\\Users\\me\\Dropbox",
      relativePath: "Research/[2025]Hydrogel",
    });
  });

  it("keeps UNC, WSL and root paths whole", () => {
    expect(syncedFolderLocationOf("\\\\nas\\home\\Dropbox\\Apps")?.rootPath).toBe(
      "\\\\nas\\home\\Dropbox",
    );
    expect(syncedFolderLocationOf("/mnt/c/Users/me/Dropbox/Apps")).toMatchObject({
      rootPath: "/mnt/c/Users/me/Dropbox",
      relativePath: "Apps",
    });
    expect(syncedFolderLocationOf("/Users/me/Dropbox")).toMatchObject({
      rootPath: "/Users/me/Dropbox",
      relativePath: "",
    });
  });

  it("tells business accounts apart from the personal one", () => {
    expect(syncedFolderLocationOf("/Users/me/Dropbox (Acme)/Plans")?.account).toBe("acme");
    expect(
      syncedFolderLocationOf("/Users/me/Library/CloudStorage/Dropbox-Acme/Plans")?.account,
    ).toBe("acme");
    expect(syncedFolderLocationOf("/Users/me/Dropbox (Personal)/Plans")?.account).toBe("");
    expect(
      syncedFolderLocationOf("/Users/me/Library/CloudStorage/Dropbox-Personal/x")?.account,
    ).toBe("");
  });

  it("uses the outermost Dropbox folder", () => {
    expect(syncedFolderLocationOf("/Volumes/SSD/Dropbox/Apps/Dropbox/notes")).toMatchObject({
      rootPath: "/Volumes/SSD/Dropbox",
      relativePath: "Apps/Dropbox/notes",
    });
  });

  it("ignores folders outside Dropbox and look-alike names", () => {
    expect(syncedFolderLocationOf("/Users/me/Desktop/project")).toBeNull();
    expect(syncedFolderLocationOf("/Users/me/Dropbox stuff/project")).toBeNull();
    expect(syncedFolderLocationOf("/Users/me/MyDropbox/project")).toBeNull();
    expect(syncedFolderLocationOf("/Users/me/dev/dropbox-sdk/examples")).toBeNull();
    expect(syncedFolderLocationOf("/Users/me/dropbox-sdk/examples")).toBeNull();
    expect(syncedFolderLocationOf("/Users/me/code/dropbox/client")).toBeNull();
    expect(syncedFolderLocationOf("/Users/me/app/node_modules/dropbox/lib")).toBeNull();
    expect(syncedFolderLocationOf("C:\\Users\\me\\code\\dropbox\\client")).toBeNull();
    expect(syncedFolderLocationOf("Dropbox/project")).toBeNull();
    expect(syncedFolderLocationOf("Users/me/Dropbox/project")).toBeNull();
    expect(syncedFolderLocationOf("")).toBeNull();
  });

  it("recognizes Windows drive-root Dropbox folders", () => {
    expect(syncedFolderLocationOf("D:\\Dropbox\\Apps\\Agentdock")).toEqual({
      provider: "dropbox",
      account: "",
      rootPath: "D:\\Dropbox",
      relativePath: "Apps/Agentdock",
    });
  });
});

describe("syncedFolderKey", () => {
  it("gives the same folder one key on macOS and Windows", () => {
    const mac = syncedFolderLocationOf(
      "/Volumes/LAB_SSD/Dropbox/연구실 폴더/Plans".normalize("NFD"),
    );
    const windows = syncedFolderLocationOf("C:\\Users\\me\\Dropbox\\연구실 폴더\\plans");
    expect(mac && syncedFolderKey(mac)).toBe("dropbox/연구실 폴더/plans");
    expect(windows && syncedFolderKey(windows)).toBe("dropbox/연구실 폴더/plans");
  });

  it("keeps accounts apart", () => {
    const personal = syncedFolderLocationOf("/Users/me/Dropbox/Plans")!;
    const business = syncedFolderLocationOf("/Users/me/Dropbox (Acme)/Plans")!;
    expect(syncedFolderKey(personal)).not.toBe(syncedFolderKey(business));
    expect(isSameSyncedFolderRoot(personal, business)).toBe(false);
    expect(syncedFolderKey(business)).toBe("dropbox(acme)/plans");
  });

  it("has no colon, so it never reads as a machine-scoped key", () => {
    const location = syncedFolderLocationOf("C:\\Users\\me\\Dropbox\\Apps")!;
    expect(syncedFolderKey(location)).not.toContain(":");
  });
});

describe("syncedFolderPathOn", () => {
  it("writes the folder with the target machine's separators", () => {
    expect(syncedFolderPathOn("C:\\Users\\me\\Dropbox", "Research/[2025]Hydrogel")).toBe(
      "C:\\Users\\me\\Dropbox\\Research\\[2025]Hydrogel",
    );
    expect(syncedFolderPathOn("/Users/mac/Library/CloudStorage/Dropbox/", "Research/x")).toBe(
      "/Users/mac/Library/CloudStorage/Dropbox/Research/x",
    );
    expect(syncedFolderPathOn("/Users/me/Dropbox", "")).toBe("/Users/me/Dropbox");
  });

  it("writes names composed", () => {
    const path = syncedFolderPathOn("C:\\Users\\me\\Dropbox", "연구실 폴더".normalize("NFD"));
    expect(path).toBe("C:\\Users\\me\\Dropbox\\연구실 폴더");
    expect(path).toBe(path.normalize("NFC"));
  });

  it("round-trips through syncedFolderLocationOf", () => {
    const source = syncedFolderLocationOf("/Volumes/LAB_SSD/Dropbox/Research/[2025]Hydrogel")!;
    const target = syncedFolderPathOn("C:\\Users\\me\\Dropbox", source.relativePath);
    expect(syncedFolderKey(syncedFolderLocationOf(target)!)).toBe(syncedFolderKey(source));
  });
});
