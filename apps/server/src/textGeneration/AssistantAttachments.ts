import {
  getProviderAttachmentLimitError,
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  TextGenerationError,
  type ChatAttachment,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import {
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  parseThreadSegmentFromAttachmentId,
  resolveAttachmentPath,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import { resolveExtractedTextPath } from "../provider/DocumentText.ts";

const encodeLabel = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

type Block =
  | { type: "text"; text: string }
  | { type: "image" | "document"; source: { type: "base64"; media_type: string; data: string } };

export function validAssistantUploads(attachments: readonly ChatAttachment[]) {
  return (
    !getProviderAttachmentLimitError(attachments) &&
    new Set(attachments.map((a) => a.id)).size === attachments.length &&
    attachments.every(
      (a) =>
        a.sizeBytes > 0 &&
        parseThreadSegmentFromAttachmentId(a.id) === PENDING_ATTACHMENT_THREAD_SEGMENT &&
        (a.type === "file" ||
          (a.type === "image" && isProviderSendTurnSupportedImageMimeType(a.mimeType))),
    )
  );
}

// Read only the pending upload. No thread claim, local path in the prompt, or tool access.
export const readAssistantBlocks = Effect.fn("readAssistantBlocks")(function* (
  attachments: readonly ChatAttachment[],
  attachmentsDir: string,
) {
  const failure = new TextGenerationError({
    operation: "assistantAttachments",
    detail: "Could not read the submitted attachments.",
  });
  if (!validAssistantUploads(attachments)) return yield* failure;
  const fs = yield* FileSystem.FileSystem;
  // Use the same framing headroom as the Claude adapter. An incomplete answer is
  // misleading, so fail the whole request if any selected file cannot be sent.
  let remainingBytes = 28 * 1024 * 1024;
  let remainingChars = PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
  const blocks: Block[] = [];
  for (const attachment of attachments) {
    const path = resolveAttachmentPath({ attachmentsDir, attachment });
    if (
      !path ||
      path !== resolveAttachmentPathById({ attachmentsDir, attachmentId: attachment.id })
    )
      return yield* failure;
    const info = yield* fs.stat(path).pipe(Effect.mapError(() => failure));
    if (info.type !== "File" || Number(info.size) !== attachment.sizeBytes) return yield* failure;
    const pdf =
      attachment.type === "file" &&
      (attachment.mimeType === "application/pdf" || /\.pdf$/i.test(attachment.name));
    const binary = attachment.type === "image" || pdf;
    const file = binary ? path : ((yield* resolveExtractedTextPath(path)) ?? path);
    const size =
      file === path
        ? attachment.sizeBytes
        : Number((yield* fs.stat(file).pipe(Effect.mapError(() => failure))).size);
    if (
      binary
        ? 4 * Math.ceil(size / 3) + 256 > remainingBytes || size > 20 * 1024 * 1024
        : size > remainingChars * 4
    )
      return yield* failure;
    const bytes = yield* fs.readFile(file).pipe(Effect.mapError(() => failure));
    if (bytes.length !== size) return yield* failure;
    if (binary) {
      if (pdf && Buffer.from(bytes.subarray(0, 5)).toString() !== "%PDF-") return yield* failure;
      const data = Buffer.from(bytes).toString("base64");
      const label = encodeLabel({ filename: attachment.name });
      remainingBytes -= data.length + Buffer.byteLength(label) + 256;
      blocks.push(
        { type: "text", text: label },
        {
          type: pdf ? "document" : "image",
          source: {
            type: "base64",
            media_type: pdf ? "application/pdf" : attachment.mimeType.toLowerCase(),
            data,
          },
        },
      );
    } else {
      const content = yield* Effect.try({
        try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        catch: () => failure,
      });
      if (!content.trim() || content.includes("\0") || content.length > remainingChars)
        return yield* failure;
      remainingChars -= content.length;
      const text = encodeLabel({ filename: attachment.name, content });
      remainingBytes -= Buffer.byteLength(text) + 64;
      blocks.push({ type: "text", text });
    }
    if (remainingBytes < 0) return yield* failure;
  }
  return blocks;
});
