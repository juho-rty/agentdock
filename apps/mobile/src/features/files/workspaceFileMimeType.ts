import type { AssetResource, ThreadId } from "@t3tools/contracts";
import {
  filePreviewKind,
  hostPreviewMimeTypeFromExtension,
  isWorkspacePreviewEntryPath,
} from "@t3tools/shared/filePreview";

import {
  basename,
  isAudioPreviewFile,
  isVideoPreviewFile,
  resolveWorkspaceFilePath,
} from "./filePath";

const EXTRA_MIME_TYPES_BY_EXTENSION = new Map<string, string>([
  [".md", "text/markdown"],
  [".markdown", "text/markdown"],
  [".mdown", "text/markdown"],
  [".mkd", "text/markdown"],
  [".mdx", "text/markdown"],
  [".csv", "text/csv"],
  [".tsv", "text/tab-separated-values"],
  [".json", "application/json"],
  [".jsonc", "application/json"],
  [".jsonl", "application/x-ndjson"],
  [".ndjson", "application/x-ndjson"],
  [".xml", "application/xml"],
  [".plist", "application/xml"],
  [".yaml", "application/yaml"],
  [".yml", "application/yaml"],
  [".hwp", "application/x-hwp"],
  [".hwpx", "application/hwp+zip"],
  [".7z", "application/x-7z-compressed"],
  [".rar", "application/vnd.rar"],
  [".dmg", "application/x-apple-diskimage"],
  [".apk", "application/vnd.android.package-archive"],
]);

export function workspaceFileShareMimeType(path: string): string {
  const name = basename(path);
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex > 0) {
    const extension = name.slice(dotIndex).toLowerCase();
    const previewMime = hostPreviewMimeTypeFromExtension(extension);
    if (previewMime !== null) {
      return previewMime;
    }
    const extraMime = EXTRA_MIME_TYPES_BY_EXTENSION.get(extension);
    if (extraMime !== undefined) {
      return extraMime;
    }
  }
  if (filePreviewKind({ name }) === "text") {
    return "text/plain";
  }
  return "application/octet-stream";
}

export function workspaceFileDownloadResource(input: {
  readonly cwd: string;
  readonly relativePath: string;
  readonly threadId: ThreadId | null;
}): AssetResource | null {
  const trimmedPath = input.relativePath.trim();
  const trimmedCwd = input.cwd.trim();
  if (trimmedPath.length === 0 || trimmedCwd.length === 0) {
    return null;
  }
  if (input.threadId !== null) {
    const absolutePath = resolveWorkspaceFilePath(trimmedCwd, trimmedPath);
    return {
      _tag: "media-file",
      threadId: input.threadId,
      path: absolutePath,
      disposition: "attachment",
      hostOnly: true,
    };
  }
  if (
    isWorkspacePreviewEntryPath(trimmedPath) ||
    isVideoPreviewFile(trimmedPath) ||
    isAudioPreviewFile(trimmedPath)
  ) {
    return {
      _tag: "draft-workspace-file",
      cwd: trimmedCwd,
      path: trimmedPath,
    };
  }
  return null;
}
