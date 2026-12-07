import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  refreshAssetUrl: vi.fn(),
  downloadAndShareAttachment: vi.fn(),
  shareGeneratedAttachment: vi.fn(),
  executeAtomQuery: vi.fn(),
}));

vi.mock("../../state/assets", () => ({
  refreshAssetUrl: mocks.refreshAssetUrl,
}));
vi.mock("../../lib/attachmentDownload", () => ({
  downloadAndShareAttachment: mocks.downloadAndShareAttachment,
  shareGeneratedAttachment: mocks.shareGeneratedAttachment,
}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  executeAtomQuery: mocks.executeAtomQuery,
  squashAtomCommandFailure: (failure: unknown) => failure,
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {},
}));
vi.mock("../../state/projects", () => ({
  projectEnvironment: {
    readFile: (key: unknown) => ({ key, label: ["project.readFile"] }),
  },
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
}));

import { shareWorkspaceFile } from "./shareWorkspaceFile";
import { workspaceFileDownloadResource, workspaceFileShareMimeType } from "./workspaceFileMimeType";

describe("workspaceFileShareMimeType", () => {
  it.each([
    ["docs/보고서.pdf", "application/pdf"],
    ["docs/회의록.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["sheets/예산.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    [
      "slides/발표.pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
    ["docs/공문.hwp", "application/x-hwp"],
    ["docs/공문.hwpx", "application/hwp+zip"],
    ["README.md", "text/markdown"],
    ["data/report.csv", "text/csv"],
    ["src/index.ts", "text/plain"],
    ["config/settings.json", "application/json"],
    ["assets/photo.png", "image/png"],
    ["clips/demo.mp4", "video/mp4"],
    ["audio/voice.m4a", "audio/mp4"],
    ["bundle.zip", "application/zip"],
    ["unknown.custombin", "application/octet-stream"],
  ])("infers %s -> %s", (path, expected) => {
    expect(workspaceFileShareMimeType(path)).toBe(expected);
  });
});

describe("workspaceFileDownloadResource", () => {
  const threadId = ThreadId.make("thread-1");

  it("uses media-file with attachment disposition for any thread workspace file", () => {
    expect(
      workspaceFileDownloadResource({
        cwd: "/repo",
        relativePath: "docs/보고서.docx",
        threadId,
      }),
    ).toEqual({
      _tag: "media-file",
      threadId,
      path: "/repo/docs/보고서.docx",
      disposition: "attachment",
      hostOnly: true,
    });

    expect(
      workspaceFileDownloadResource({
        cwd: "C:\\Work\\AgentDock",
        relativePath: "src/main.py",
        threadId,
      }),
    ).toEqual({
      _tag: "media-file",
      threadId,
      path: "C:\\Work\\AgentDock\\src\\main.py",
      disposition: "attachment",
      hostOnly: true,
    });
  });

  it("uses draft-workspace-file for previewable draft files and null for draft text files", () => {
    expect(
      workspaceFileDownloadResource({
        cwd: "/repo",
        relativePath: "docs/보고서.pdf",
        threadId: null,
      }),
    ).toEqual({
      _tag: "draft-workspace-file",
      cwd: "/repo",
      path: "docs/보고서.pdf",
    });

    expect(
      workspaceFileDownloadResource({
        cwd: "/repo",
        relativePath: "src/app.ts",
        threadId: null,
      }),
    ).toBeNull();
  });
});

describe("shareWorkspaceFile", () => {
  const environmentId = EnvironmentId.make("env-1");
  const threadId = ThreadId.make("thread-1");

  beforeEach(() => {
    mocks.refreshAssetUrl.mockReset();
    mocks.downloadAndShareAttachment.mockReset();
    mocks.shareGeneratedAttachment.mockReset();
    mocks.executeAtomQuery.mockReset();
  });

  it("downloads and shares the exact host file when a threadId is available", async () => {
    mocks.refreshAssetUrl.mockResolvedValueOnce("https://host.test/api/assets/tok/report.docx");
    mocks.downloadAndShareAttachment.mockResolvedValueOnce(undefined);
    const controller = new AbortController();

    await shareWorkspaceFile({
      environmentId,
      cwd: "/repo",
      relativePath: "docs/report.docx",
      threadId,
      signal: controller.signal,
    });

    expect(mocks.refreshAssetUrl).toHaveBeenCalledWith(
      environmentId,
      {
        _tag: "media-file",
        threadId,
        path: "/repo/docs/report.docx",
        disposition: "attachment",
        hostOnly: true,
      },
      controller.signal,
    );
    expect(mocks.downloadAndShareAttachment).toHaveBeenCalledWith({
      url: "https://host.test/api/assets/tok/report.docx",
      attachment: {
        name: "report.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
      signal: controller.signal,
    });
  });

  it("falls back to sharing UTF-8 bytes for non-preview text files in draft mode", async () => {
    mocks.shareGeneratedAttachment.mockResolvedValueOnce(true);
    const controller = new AbortController();

    await shareWorkspaceFile({
      environmentId,
      cwd: "/repo",
      relativePath: "notes/summary.md",
      threadId: null,
      textContents: "# 안녕하세요\n카카오톡 공유 테스트",
      textTruncated: false,
      signal: controller.signal,
    });

    expect(mocks.refreshAssetUrl).not.toHaveBeenCalled();
    expect(mocks.shareGeneratedAttachment).toHaveBeenCalledTimes(1);
    const call = mocks.shareGeneratedAttachment.mock.calls[0]?.[0];
    expect(call.attachment).toEqual({
      name: "summary.md",
      mimeType: "text/markdown",
    });
    expect(new TextDecoder().decode(call.bytes)).toBe("# 안녕하세요\n카카오톡 공유 테스트");
  });
});
