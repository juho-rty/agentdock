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
const DROPBOX_ROOT_NAME = /^dropbox(?:\s*\((.+)\)|-(.+))?$/i;

function usesWindowsSeparators(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || path.startsWith("\\\\");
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
    const match = DROPBOX_ROOT_NAME.exec(segments[index]!.normalize("NFC").trim());
    if (match === null) continue;
    const account = (match[1] ?? match[2] ?? "").trim().toLowerCase();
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
