import * as HostProcess from "@t3tools/shared/HostProcess";
import { syncedFolderLocationOf } from "@t3tools/shared/syncedFolder";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Where the Dropbox app writes info.json, which names its folders. On Windows it sits under one
 * app data folder or the other, depending on how Dropbox was installed.
 */
export function dropboxInfoFilePaths(
  input: {
    readonly platform: NodeJS.Platform;
    readonly homeDirectory: string;
    readonly environment: Readonly<Record<string, string | undefined>>;
  },
  path: Pick<Path.Path, "join">,
): ReadonlyArray<string> {
  if (input.platform !== "win32") return [path.join(input.homeDirectory, ".dropbox", "info.json")];
  return [input.environment.APPDATA, input.environment.LOCALAPPDATA]
    .filter((directory): directory is string => directory !== undefined && directory.length > 0)
    .map((directory) => path.join(directory, "Dropbox", "info.json"));
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The folders in Dropbox's info.json, one per linked account. Clients recognize a synced folder by
 * its Dropbox folder's name, so a folder named otherwise is left out.
 */
export function parseDropboxInfoRoots(text: string): ReadonlyArray<string> {
  const info = parseJson(text);
  if (info === null || typeof info !== "object") return [];
  return Object.values(info).flatMap((account: unknown) => {
    const root =
      account !== null && typeof account === "object"
        ? (account as { readonly path?: unknown }).path
        : undefined;
    return typeof root === "string" && syncedFolderLocationOf(root)?.relativePath === ""
      ? [root.trim()]
      : [];
  });
}

/** Reads this host's Dropbox folders each time, since Dropbox can be linked or moved at any time. */
export const makeReadSyncedFolderRoots = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const files = dropboxInfoFilePaths(
    {
      platform: yield* HostProcess.Platform,
      homeDirectory: yield* HostProcess.HomeDirectory,
      environment: yield* HostProcess.Environment,
    },
    yield* Path.Path,
  );
  return Effect.forEach(files, (file) =>
    fileSystem.readFileString(file).pipe(
      Effect.map(parseDropboxInfoRoots),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    ),
  ).pipe(Effect.map((roots) => [...new Set(roots.flat())]));
});
