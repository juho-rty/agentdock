/**
 * Folders a sync client keeps the same on every machine. Dropbox puts its folder somewhere
 * different on each machine (`/Volumes/SSD/Dropbox`, `~/Library/CloudStorage/Dropbox`,
 * `C:\Users\me\Dropbox`), so a synced folder is named by its path below that root instead.
 */
export interface SyncedFolderLocation {
  readonly provider: "dropbox";
  /** The account's folder suffix, lowercased: "" for a personal account, "acme" for "Dropbox (Acme)". */
  readonly account: string;
  /** The sync root on this machine, written as the path writes it. */
  readonly rootPath: string;
  /** The path below the root with "/" separators, or "" for the root itself. */
  readonly relativePath: string;
}

// Dropbox names its folder "Dropbox", or "Dropbox (Team)" when a business account is linked.
// macOS File Provider folders under ~/Library/CloudStorage use "Dropbox-Team" instead.
const DROPBOX_FOLDER_NAME = /^dropbox(?:\s*\(([^)]+)\))?$/i;
const DROPBOX_CLOUD_STORAGE_NAME = /^dropbox-(.+)$/i;

function usesWindowsSeparators(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || path.startsWith("\\\\");
}

function isUnixHomePrefix(prefix: ReadonlyArray<string>): boolean {
  if (prefix[0] !== "") return false;
  // /Users/<user> or /home/<user>
  if (prefix.length === 3 && /^(?:users|home)$/i.test(prefix[1]!) && prefix[2]!.length > 0) {
    return true;
  }
  // /root
  if (prefix.length === 2 && /^root$/i.test(prefix[1]!)) {
    return true;
  }
  // /var/root or /private/var/root
  if (
    (prefix.length === 3 && /^var$/i.test(prefix[1]!) && /^root$/i.test(prefix[2]!)) ||
    (prefix.length === 4 &&
      /^private$/i.test(prefix[1]!) &&
      /^var$/i.test(prefix[2]!) &&
      /^root$/i.test(prefix[3]!))
  ) {
    return true;
  }
  // /Volumes/<vol>/Users/<user> or WSL /mnt/<drive>/Users/<user>
  if (
    prefix.length === 5 &&
    /^(?:volumes|mnt)$/i.test(prefix[1]!) &&
    prefix[2]!.length > 0 &&
    /^users$/i.test(prefix[3]!) &&
    prefix[4]!.length > 0
  ) {
    return true;
  }
  return false;
}

function isUnixCloudStoragePrefix(prefix: ReadonlyArray<string>): boolean {
  return (
    prefix.length >= 4 &&
    /^library$/i.test(prefix.at(-2)!) &&
    /^cloudstorage$/i.test(prefix.at(-1)!) &&
    isUnixHomePrefix(prefix.slice(0, -2))
  );
}

function isUnixVolumePrefix(prefix: ReadonlyArray<string>): boolean {
  if (prefix[0] !== "") return false;
  // /Volumes/<vol>, /mnt/<vol>, /media/<vol>
  if (prefix.length === 3 && /^(?:volumes|mnt|media)$/i.test(prefix[1]!) && prefix[2]!.length > 0) {
    return true;
  }
  // /media/<user>/<vol>
  if (
    prefix.length === 4 &&
    /^media$/i.test(prefix[1]!) &&
    prefix[2]!.length > 0 &&
    prefix[3]!.length > 0
  ) {
    return true;
  }
  // /run/media/<user>/<vol>
  if (
    prefix.length === 5 &&
    /^run$/i.test(prefix[1]!) &&
    /^media$/i.test(prefix[2]!) &&
    prefix[3]!.length > 0 &&
    prefix[4]!.length > 0
  ) {
    return true;
  }
  return false;
}

function isDropboxParentPrefix(
  trimmedPath: string,
  prefix: ReadonlyArray<string>,
  kind: "folder" | "cloud-storage",
): boolean {
  if (trimmedPath.startsWith("\\\\")) {
    if (kind === "cloud-storage") return false;
    // \\<server>\<share>\Dropbox or \\<server>\Users\<user>\Dropbox
    if (prefix.length === 3 && prefix[1]!.length > 0 && prefix[2]!.length > 0) {
      return true;
    }
    return (
      prefix.length === 4 &&
      prefix[1]!.length > 0 &&
      /^(?:users|homes?)$/i.test(prefix[2]!) &&
      prefix[3]!.length > 0
    );
  }

  if (/^[a-z]:[\\/]/i.test(trimmedPath)) {
    if (kind === "cloud-storage") return false;
    // <drive>:\Dropbox or <drive>:\Users\<user>\Dropbox
    if (prefix.length === 1 && /^[a-z]:$/i.test(prefix[0]!)) {
      return true;
    }
    return (
      prefix.length === 3 &&
      /^[a-z]:$/i.test(prefix[0]!) &&
      /^users$/i.test(prefix[1]!) &&
      prefix[2]!.length > 0
    );
  }

  if (!trimmedPath.startsWith("/") || trimmedPath.startsWith("//")) {
    return false;
  }

  if (kind === "cloud-storage") {
    return isUnixCloudStoragePrefix(prefix);
  }

  return isUnixHomePrefix(prefix) || isUnixCloudStoragePrefix(prefix) || isUnixVolumePrefix(prefix);
}

function parseDropboxRootSegment(
  trimmedPath: string,
  segments: ReadonlyArray<string>,
  index: number,
): string | null {
  const segment = segments[index]!.normalize("NFC").trim();
  const prefix = segments.slice(0, index);

  const folderMatch = DROPBOX_FOLDER_NAME.exec(segment);
  if (folderMatch !== null) {
    if (!isDropboxParentPrefix(trimmedPath, prefix, "folder")) return null;
    if (folderMatch[1] !== undefined) {
      const account = folderMatch[1].trim().toLowerCase();
      if (account.length === 0) return null;
      return account;
    }
    return "";
  }

  const cloudStorageMatch = DROPBOX_CLOUD_STORAGE_NAME.exec(segment);
  if (cloudStorageMatch !== null) {
    if (!isDropboxParentPrefix(trimmedPath, prefix, "cloud-storage")) return null;
    const account = cloudStorageMatch[1]!.trim().toLowerCase();
    return account.length === 0 ? null : account;
  }

  return null;
}

/** Where `path` sits below a Dropbox folder, or null when it is not inside one. */
export function syncedFolderLocationOf(path: string): SyncedFolderLocation | null {
  const trimmed = path.trim();
  if (trimmed.length === 0) return null;
  const separator = usesWindowsSeparators(trimmed) ? "\\" : "/";
  const segments = trimmed.split(/[\\/]+/);
  while (segments.length > 1 && segments.at(-1) === "") segments.pop();
  // The first segment is a drive or the empty start of an absolute path, never the root folder.
  for (let index = 1; index < segments.length; index += 1) {
    const account = parseDropboxRootSegment(trimmed, segments, index);
    if (account === null) continue;
    return {
      provider: "dropbox",
      // A personal account linked beside a business one gets the "Personal" suffix.
      account: account === "personal" ? "" : account,
      rootPath: `${trimmed.startsWith("\\\\") ? "\\" : ""}${segments.slice(0, index + 1).join(separator)}`,
      relativePath: segments.slice(index + 1).join("/"),
    };
  }
  return null;
}

/**
 * The same folder gets the same key on every machine. Dropbox matches paths without regard to case,
 * and macOS may write Korean and accented names decomposed, so the key folds both.
 */
export function syncedFolderKey(
  location: Pick<SyncedFolderLocation, "provider" | "account" | "relativePath">,
): string {
  const account = location.account.length > 0 ? `(${location.account})` : "";
  return `${location.provider}${account}/${location.relativePath.normalize("NFC").toLowerCase()}`;
}

/** Whether two locations name the same sync root (the same provider and account). */
export function isSameSyncedFolderRoot(
  left: Pick<SyncedFolderLocation, "provider" | "account">,
  right: Pick<SyncedFolderLocation, "provider" | "account">,
): boolean {
  return left.provider === right.provider && left.account === right.account;
}

/**
 * The folder at `relativePath` below a root on another machine. Windows keeps composed names
 * apart from decomposed ones, so the path is written composed, which macOS also accepts.
 */
export function syncedFolderPathOn(rootPath: string, relativePath: string): string {
  const root = rootPath.replace(/(?<=.)[\\/]+$/, "");
  const segments = relativePath
    .normalize("NFC")
    .split("/")
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) return root;
  const separator = usesWindowsSeparators(root) ? "\\" : "/";
  return `${root}${root.endsWith(separator) ? "" : separator}${segments.join(separator)}`;
}
