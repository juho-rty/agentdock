import { describe, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import {
  dropboxInfoFilePaths,
  makeReadSyncedFolderRoots,
  parseDropboxInfoRoots,
} from "./SyncedFolderRoots.ts";

const notFound = (path: string) =>
  PlatformError.systemError({
    _tag: "NotFound",
    module: "FileSystem",
    method: "readFileString",
    pathOrDescriptor: path,
  });

describe("dropboxInfoFilePaths", () => {
  const path = { join: (...parts: ReadonlyArray<string>) => parts.join("/") };

  it("reads ~/.dropbox on macOS and Linux", () => {
    expect(
      dropboxInfoFilePaths(
        { platform: "darwin", homeDirectory: "/Users/me", environment: {} },
        path,
      ),
    ).toEqual(["/Users/me/.dropbox/info.json"]);
  });

  it("reads both app data folders on Windows", () => {
    expect(
      dropboxInfoFilePaths(
        {
          platform: "win32",
          homeDirectory: "C:/Users/me",
          environment: { APPDATA: "C:/Roaming", LOCALAPPDATA: "C:/Local" },
        },
        path,
      ),
    ).toEqual(["C:/Roaming/Dropbox/info.json", "C:/Local/Dropbox/info.json"]);
    expect(
      dropboxInfoFilePaths(
        { platform: "win32", homeDirectory: "C:/Users/me", environment: {} },
        path,
      ),
    ).toEqual([]);
  });
});

describe("parseDropboxInfoRoots", () => {
  it("lists every linked account's folder", () => {
    expect(
      parseDropboxInfoRoots(
        JSON.stringify({
          personal: { path: "/Volumes/LAB_SSD/Dropbox", host: 1, is_team: false },
          business: { path: "/Users/me/Dropbox (Acme)", host: 1, is_team: true },
        }),
      ),
    ).toEqual(["/Volumes/LAB_SSD/Dropbox", "/Users/me/Dropbox (Acme)"]);
  });

  it("leaves out folders clients would not recognize and unreadable files", () => {
    expect(parseDropboxInfoRoots(JSON.stringify({ personal: { path: "/Users/me/Sync" } }))).toEqual(
      [],
    );
    expect(parseDropboxInfoRoots(JSON.stringify({ personal: { path: 1 } }))).toEqual([]);
    expect(parseDropboxInfoRoots("not json")).toEqual([]);
    expect(parseDropboxInfoRoots("null")).toEqual([]);
  });
});

describe("makeReadSyncedFolderRoots", () => {
  it.effect("reads the folders, and none when Dropbox is not set up", () =>
    Effect.gen(function* () {
      const files = new Map([
        [
          "/Users/me/.dropbox/info.json",
          JSON.stringify({ personal: { path: "/Users/me/Dropbox" } }),
        ],
      ]);
      const fileSystem = FileSystem.makeNoop({
        readFileString: (file) => {
          const content = files.get(file);
          return content === undefined ? Effect.fail(notFound(file)) : Effect.succeed(content);
        },
      });
      const read = (homeDirectory: string) =>
        makeReadSyncedFolderRoots.pipe(
          Effect.flatten,
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provide(Path.layer),
          Effect.provideService(HostProcess.Platform, "darwin"),
          Effect.provideService(HostProcess.HomeDirectory, homeDirectory),
        );
      expect(yield* read("/Users/me")).toEqual(["/Users/me/Dropbox"]);
      expect(yield* read("/Users/someone-else")).toEqual([]);
    }),
  );
});
