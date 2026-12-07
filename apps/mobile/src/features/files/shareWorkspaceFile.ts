import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectReadFileResult, ThreadId } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { downloadAndShareAttachment, shareGeneratedAttachment } from "../../lib/attachmentDownload";
import { refreshAssetUrl } from "../../state/assets";
import { appAtomRegistry } from "../../state/atom-registry";
import { projectEnvironment } from "../../state/projects";
import { basename } from "./filePath";
import { workspaceFileDownloadResource, workspaceFileShareMimeType } from "./workspaceFileMimeType";

interface ShareWorkspaceFileInput {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly threadId: ThreadId | null;
  readonly signal: AbortSignal;
  readonly textContents?: string | null;
  readonly textTruncated?: boolean;
  readonly sourceIdentifier?: string;
}

async function readDraftWorkspaceTextForShare(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly signal: AbortSignal;
  readonly textContents?: string | null;
  readonly textTruncated?: boolean;
}): Promise<string> {
  if (input.textContents != null) {
    if (input.textTruncated) {
      throw new Error(m(msg("Start a thread to share large files from this workspace.")));
    }
    return input.textContents;
  }
  const atom = projectEnvironment.readFile({
    environmentId: input.environmentId,
    input: { cwd: input.cwd, relativePath: input.relativePath },
  });
  const result = await executeAtomQuery(appAtomRegistry, atom, {
    label: atom.label?.[0] ?? "read workspace file",
    refresh: true,
    reportFailure: false,
    signal: input.signal,
  });
  if (result._tag === "Failure") {
    throw squashAtomCommandFailure(result);
  }
  const value = result.value as ProjectReadFileResult;
  if (value.truncated) {
    throw new Error(m(msg("Start a thread to share large files from this workspace.")));
  }
  return value.contents;
}

export async function shareWorkspaceFile(input: ShareWorkspaceFileInput): Promise<void> {
  if (input.signal.aborted) return;
  const name = basename(input.relativePath);
  const mimeType = workspaceFileShareMimeType(name);
  const resource = workspaceFileDownloadResource({
    cwd: input.cwd,
    relativePath: input.relativePath,
    threadId: input.threadId,
  });

  if (resource !== null) {
    const url = await refreshAssetUrl(input.environmentId, resource, input.signal);
    if (input.signal.aborted) return;
    if (url === null) {
      throw new Error(m(msg("The file could not be loaded. Reconnect and try again.")));
    }
    await downloadAndShareAttachment({
      url,
      attachment: { name, mimeType },
      signal: input.signal,
      ...(input.sourceIdentifier ? { sourceIdentifier: input.sourceIdentifier } : {}),
    });
    return;
  }

  const contents = await readDraftWorkspaceTextForShare(input);
  if (input.signal.aborted) return;
  const shared = await shareGeneratedAttachment({
    bytes: new TextEncoder().encode(contents),
    attachment: { name, mimeType },
    signal: input.signal,
  });
  if (!shared && !input.signal.aborted) {
    throw new Error(m(msg("Saving and sharing files is unavailable on this device.")));
  }
}

export function useWorkspaceFileShare(options: {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly threadId: ThreadId | null;
}) {
  const controllerRef = useRef<AbortController | null>(null);
  const [sharingPath, setSharingPath] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any in-flight file share download when the screen unmounts
  useEffect(() => () => controllerRef.current?.abort(), []);

  const shareFile = (
    relativePath: string,
    extra?: {
      readonly textContents?: string | null;
      readonly textTruncated?: boolean;
      readonly sourceIdentifier?: string;
    },
  ) => {
    if (options.environmentId === null || options.cwd === null || controllerRef.current !== null) {
      return;
    }
    const request = new AbortController();
    controllerRef.current = request;
    setSharingPath(relativePath);
    void shareWorkspaceFile({
      environmentId: options.environmentId,
      cwd: options.cwd,
      relativePath,
      threadId: options.threadId,
      signal: request.signal,
      ...(extra?.textContents !== undefined ? { textContents: extra.textContents } : {}),
      ...(extra?.textTruncated !== undefined ? { textTruncated: extra.textTruncated } : {}),
      ...(extra?.sourceIdentifier !== undefined
        ? { sourceIdentifier: extra.sourceIdentifier }
        : {}),
    })
      .catch((error: unknown) => {
        if (!request.signal.aborted) {
          Dialog.alert(
            m(msg("Could not share file")),
            errorDisplayMessage(error, m) ?? m(msg("Try again.")),
          );
        }
      })
      .finally(() => {
        if (controllerRef.current === request) {
          controllerRef.current = null;
          if (!request.signal.aborted) {
            setSharingPath(null);
          }
        }
      });
  };

  return {
    sharingPath,
    isSharing: sharingPath !== null,
    shareFile,
  };
}
