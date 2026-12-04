import { describe, expect, it } from "vite-plus/test";

import { buildThreadActionMenuItems, type ThreadActionMenuState } from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive and moving the thread to a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      moveTargets: [{ id: "api", title: "API" }],
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "move-to-project")?.disabled).toBe(true);
  });

  it("lists the projects a thread can move to in the given order", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      moveTargets: [
        { id: "api", title: "API" },
        { id: "web", title: "web" },
      ],
    });
    const move = items.find((item) => item.id === "move-to-project");
    expect(move?.label).toBe("Move to project");
    expect(move?.disabled).toBeFalsy();
    expect(move?.children?.map((child) => [child.id, child.label])).toEqual([
      ["move-to-project:api", "API"],
      ["move-to-project:web", "web"],
    ]);
  });

  it.each([undefined, []])("hides Move to project without a target (%j)", (moveTargets) => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      ...(moveTargets === undefined ? {} : { moveTargets }),
    });
    expect(items.some((item) => item.id === "move-to-project")).toBe(false);
  });

  it("disables every move target without permission", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      canOperate: false,
      moveTargets: [{ id: "api", title: "API" }],
    });
    const move = items.find((item) => item.id === "move-to-project");
    expect(move?.disabled).toBe(true);
    expect(move?.children?.every((child) => child.disabled)).toBe(true);
  });
});
