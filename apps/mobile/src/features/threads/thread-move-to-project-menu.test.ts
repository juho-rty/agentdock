import { describe, expect, it } from "vite-plus/test";

import {
  buildThreadMoveToProjectMenuItems,
  threadMoveToProjectMenuTarget,
} from "./thread-move-to-project-menu";

const targets = [
  { id: "api", title: "API" },
  { id: "web", title: "web" },
];

describe("buildThreadMoveToProjectMenuItems", () => {
  it("offers each target project under Move to project, in the given order", () => {
    const [move, ...rest] = buildThreadMoveToProjectMenuItems({ targets, disabled: false });

    expect(rest).toEqual([]);
    expect(move?.title).toBe("Move to project");
    expect(move?.attributes).toBeUndefined();
    expect(move?.subactions?.map((action) => [action.id, action.title])).toEqual([
      ["move-to-project:api", "API"],
      ["move-to-project:web", "web"],
    ]);
  });

  it("disables every choice while the thread is working", () => {
    const [move] = buildThreadMoveToProjectMenuItems({ targets, disabled: true });

    expect(move?.attributes?.disabled).toBe(true);
    expect(move?.subactions?.every((action) => action.attributes?.disabled === true)).toBe(true);
  });

  it("leaves the action out when no project can take the thread", () => {
    expect(buildThreadMoveToProjectMenuItems({ targets: [], disabled: false })).toEqual([]);
  });
});

describe("threadMoveToProjectMenuTarget", () => {
  it("resolves the chosen project and ignores other menu events", () => {
    expect(threadMoveToProjectMenuTarget("move-to-project:web", targets)).toBe(targets[1]);
    expect(threadMoveToProjectMenuTarget("move-to-project:gone", targets)).toBeUndefined();
    expect(threadMoveToProjectMenuTarget("move-to-project", targets)).toBeUndefined();
    expect(threadMoveToProjectMenuTarget("rename", targets)).toBeUndefined();
  });
});
