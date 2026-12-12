import { assert, describe, it } from "vite-plus/test";

import { getProjectFilePickerMatches, groupMatchRanges } from "./ProjectFilePicker.logic";

function pathsForQuery(entries: Parameters<typeof getProjectFilePickerMatches>[0], query: string) {
  return getProjectFilePickerMatches(entries, query).map(({ name, path }) => ({ name, path }));
}

describe("getProjectFilePickerMatches", () => {
  it("matches ordered characters while allowing skipped characters", () => {
    const fuzzyEntries = [
      { kind: "file", path: "src/TestFlags.tsx" },
      { kind: "file", path: "src/SubtestFlow.tsx" },
      { kind: "file", path: "src/useSubtestFlags.ts" },
      {
        kind: "file",
        path: "src/useSubtestFlags/useTabActivity.ts",
      },
    ] as const;

    assert.deepEqual(
      pathsForQuery(fuzzyEntries, "testf").map(({ name }) => name),
      ["TestFlags.tsx", "SubtestFlow.tsx", "useSubtestFlags.ts", "useTabActivity.ts"],
    );
    assert.deepEqual(getProjectFilePickerMatches(fuzzyEntries, "tsfl")[0], {
      name: "TestFlags.tsx",
      nameMatchIndices: [0, 2, 4, 5],
      path: "src/TestFlags.tsx",
      pathMatchIndices: [4, 6, 8, 9],
    });
  });

  it("normalizes path prefixes consistently with server search", () => {
    assert.deepEqual(
      getProjectFilePickerMatches([{ kind: "file", path: "src/index.ts" }], "@/src")[0]
        ?.pathMatchIndices,
      [0, 1, 2],
    );
  });

  it("highlights each whole Korean syllable across both macOS and composed spellings", () => {
    for (const [file, query] of [
      ["NFD", "NFC"],
      ["NFC", "NFD"],
    ] as const) {
      const name = "시안".normalize(file);
      const path = "연구/".normalize(file) + name + ".pdf";
      const result = getProjectFilePickerMatches(
        [{ kind: "file", path }],
        "시안".normalize(query),
      )[0];
      const indices = Array.from({ length: name.length }, (_, index) => index);
      assert.deepEqual(groupMatchRanges(result?.nameMatchIndices ?? []), [[0, name.length]]);
      assert.deepEqual(result, {
        path,
        name: name + ".pdf",
        nameMatchIndices: indices,
        pathMatchIndices: indices.map((index) => index + path.indexOf(name)),
      });
    }
  });

  it("highlights one complete emoji after a lowercase expansion and another emoji", () => {
    const result = getProjectFilePickerMatches([{ kind: "file", path: "a/İ-📁-🔥.txt" }], "🔥")[0];
    assert.deepEqual(result?.nameMatchIndices, [5, 6]);
  });
});
