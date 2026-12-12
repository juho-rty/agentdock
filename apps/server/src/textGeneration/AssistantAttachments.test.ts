import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS, type ChatFileAttachment } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect } from "vite-plus/test";
import { createPendingAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import { readAssistantBlocks, validAssistantUploads } from "./AssistantAttachments.ts";

function file(name: string, sizeBytes: number, mimeType = "text/plain"): ChatFileAttachment {
  return {
    type: "file",
    id: createPendingAttachmentId(name.split(".").at(-1)),
    name,
    sizeBytes,
    mimeType,
  };
}

it.layer(NodeServices.layer)("Assistant attachments", (it) => {
  it.effect("uses inline image and PDF blocks, UTF-8 text and extracted documents in order", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const attachmentsDir = yield* fs.makeTempDirectoryScoped();
      const image = {
        ...file("photo.png", 3, "image/png"),
        type: "image" as const,
        mimeType: "image/png" as const,
      };
      const pdf = file("paper.pdf", 5, "application/pdf");
      const notes = file("notes.txt", 6);
      const word = file("summary.docx", 2, "application/octet-stream");
      for (const [attachment, content] of [
        [image, "abc"],
        [pdf, "%PDF-"],
        [notes, "안녕"],
        [word, "PK"],
      ] as const) {
        const path = resolveAttachmentPath({ attachmentsDir, attachment })!;
        yield* fs.writeFileString(path, content);
        if (attachment === word) yield* fs.writeFileString(path + ".txt", "Report");
      }
      const blocks = yield* readAssistantBlocks([image, pdf, notes, word], attachmentsDir);
      expect(blocks).toEqual([
        { type: "text", text: '{"filename":"photo.png"}' },
        { type: "image", source: { type: "base64", media_type: "image/png", data: "YWJj" } },
        { type: "text", text: '{"filename":"paper.pdf"}' },
        {
          type: "document",
          source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" },
        },
        { type: "text", text: '{"filename":"notes.txt","content":"안녕"}' },
        { type: "text", text: '{"filename":"summary.docx","content":"Report"}' },
      ]);
    }),
  );

  it.effect(
    "rejects absent uploads, reused IDs, other threads, mismatched metadata and binary files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const attachmentsDir = yield* fs.makeTempDirectoryScoped();
        const valid = file("only.txt", 2);
        expect(validAssistantUploads([valid, valid])).toBe(false);
        expect(
          validAssistantUploads([{ ...valid, id: valid.id.replace("pending", "claimed") }]),
        ).toBe(false);
        const path = resolveAttachmentPath({ attachmentsDir, attachment: valid })!;
        yield* fs.writeFileString(path, "ok");
        for (const attachment of [
          file("absent.txt", 1),
          { ...valid, sizeBytes: 4 },
          { ...valid, name: "wrong.csv" },
        ]) {
          const error = yield* Effect.flip(readAssistantBlocks([attachment], attachmentsDir));
          expect(error.operation).toBe("assistantAttachments");
          expect(error.detail).not.toContain(attachmentsDir);
        }
        for (const [name, data] of [
          ["empty.txt", "  "],
          ["fake.pdf", "plain text"],
          ["binary.bin", "a\0b"],
          ["oversize.txt", "x".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS + 1)],
        ] as const) {
          const attachment = file(name, data.length);
          yield* fs.writeFileString(resolveAttachmentPath({ attachmentsDir, attachment })!, data);
          const error = yield* Effect.flip(
            readAssistantBlocks([valid, attachment], attachmentsDir),
          );
          expect(error.operation).toBe("assistantAttachments");
        }
      }),
  );
});
