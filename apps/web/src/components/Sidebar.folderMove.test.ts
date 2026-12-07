import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  planSidebarFolderMove,
  sidebarFolderKeyAtPoint,
  type SidebarFolderMoveThread,
} from "./Sidebar.folderMove";

const project = (environmentId: string, id: string) => ({
  environmentId,
  id: ProjectId.make(id),
});

const thread = (
  overrides: Partial<SidebarFolderMoveThread> & Pick<SidebarFolderMoveThread, "key">,
): SidebarFolderMoveThread => ({
  environmentId: "mac",
  projectId: ProjectId.make("notes"),
  running: false,
  targets: [project("mac", "hydrogel"), project("mac", "thesis")],
  ...overrides,
});

// One folder for a Dropbox folder that two computers both have as a project.
const hydrogel = {
  environmentId: "mac",
  id: "hydrogel",
  memberProjectRefs: [
    { environmentId: "mac", projectId: "hydrogel" },
    { environmentId: "pc", projectId: "hydrogel-pc" },
  ],
};

describe("planSidebarFolderMove", () => {
  it("moves a thread into the folder's project on its computer", () => {
    expect(planSidebarFolderMove([thread({ key: "a" })], hydrogel)).toEqual([
      { key: "a", fromProjectId: "notes", projectId: "hydrogel" },
    ]);
  });

  it("moves each thread into the folder's project on its own computer", () => {
    const fromPc = thread({
      key: "b",
      environmentId: "pc",
      projectId: ProjectId.make("notes-pc"),
      targets: [project("pc", "hydrogel-pc")],
    });
    expect(planSidebarFolderMove([thread({ key: "a" }), fromPc], hydrogel)).toEqual([
      { key: "a", fromProjectId: "notes", projectId: "hydrogel" },
      { key: "b", fromProjectId: "notes-pc", projectId: "hydrogel-pc" },
    ]);
  });

  it("leaves threads that are already in the folder", () => {
    const inFolder = thread({
      key: "a",
      projectId: ProjectId.make("hydrogel"),
      targets: [project("mac", "notes")],
    });
    expect(planSidebarFolderMove([inFolder], hydrogel)).toEqual([]);
  });

  it("leaves threads that are still working", () => {
    expect(planSidebarFolderMove([thread({ key: "a", running: true })], hydrogel)).toEqual([]);
  });

  it("leaves threads on a computer the folder has no project on", () => {
    const fromLaptop = thread({
      key: "a",
      environmentId: "laptop",
      targets: [project("laptop", "thesis")],
    });
    expect(planSidebarFolderMove([fromLaptop], hydrogel)).toEqual([]);
  });

  it("only uses projects the thread may move to", () => {
    // A worktree thread, say, can only go to a project rooted at its worktree.
    const restricted = thread({ key: "a", targets: [project("mac", "thesis")] });
    expect(planSidebarFolderMove([restricted], hydrogel)).toEqual([]);
  });

  it("prefers the folder's own project when it groups several on one computer", () => {
    const grouped = {
      environmentId: "mac",
      id: "repo-main",
      memberProjectRefs: [
        { environmentId: "mac", projectId: "repo-clone" },
        { environmentId: "mac", projectId: "repo-main" },
      ],
    };
    const movable = thread({
      key: "a",
      targets: [project("mac", "repo-clone"), project("mac", "repo-main")],
    });
    expect(planSidebarFolderMove([movable], grouped)).toEqual([
      { key: "a", fromProjectId: "notes", projectId: "repo-main" },
    ]);
  });
});

describe("sidebarFolderKeyAtPoint", () => {
  type FakeNode = {
    readonly dataset: Record<string, string>;
    readonly top: number;
    readonly bottom: number;
    readonly kind: "list" | "header" | "row" | "other";
    readonly parent?: string;
  };

  function buildFakeList(nodes: ReadonlyArray<FakeNode>, hitAt: (y: number) => FakeNode | null) {
    const toElement = (node: FakeNode): Element => {
      const childParent =
        node.parent === undefined
          ? null
          : ({ dataset: { sidebarParent: node.parent } } as unknown as HTMLElement);
      const el = {
        dataset: node.dataset,
        getBoundingClientRect: () => ({
          top: node.top,
          bottom: node.bottom,
          left: 0,
          right: 240,
          width: 240,
          height: node.bottom - node.top,
          x: 0,
          y: node.top,
          toJSON: () => ({}),
        }),
        closest: (selector: string) => {
          if (selector === "[data-project-folder]" && node.kind === "header") return el;
          if (selector === "[data-thread-item]" && node.kind === "row") return el;
          return null;
        },
        querySelector: (selector: string) => {
          if (selector === "[data-sidebar-parent]") return childParent;
          return null;
        },
      } as unknown as Element;
      return el;
    };

    const elementByNode = new Map(nodes.map((node) => [node, toElement(node)] as const));
    const folderHeaders = nodes
      .filter((node) => node.kind === "header")
      .map((node) => elementByNode.get(node)!);
    const folderChildren = nodes
      .filter((node) => node.kind === "row" && node.parent?.startsWith("folder:"))
      .map((node) => {
        const rowEl = elementByNode.get(node)!;
        return {
          dataset: { sidebarParent: node.parent },
          getBoundingClientRect: () => rowEl.getBoundingClientRect(),
          closest: (selector: string) => (selector === "[data-thread-item]" ? rowEl : null),
        } as unknown as HTMLElement;
      });

    const listNode: FakeNode = { dataset: {}, top: 0, bottom: 600, kind: "list" };
    const list = {
      closest: () => null,
      ownerDocument: {
        elementFromPoint: (_x: number, y: number) => {
          const hit = hitAt(y);
          if (hit === null) return null;
          if (hit.kind === "list") return list;
          return elementByNode.get(hit) ?? null;
        },
      },
      contains: (target: Element | null) =>
        target === (list as unknown as Element) ||
        [...elementByNode.values()].includes(target as Element),
      querySelectorAll: (selector: string) => {
        if (selector === "[data-project-folder]") return folderHeaders;
        if (selector === '[data-sidebar-parent^="folder:"]') return folderChildren;
        return [];
      },
    } as unknown as Element;

    return { list, listNode };
  }

  const priorityRow: FakeNode = {
    kind: "row",
    dataset: { threadItem: "mac:working" },
    top: 20,
    bottom: 56,
  };
  const alphaHeader: FakeNode = {
    kind: "header",
    dataset: { projectFolder: "alpha" },
    top: 100,
    bottom: 128,
  };
  const alphaRow: FakeNode = {
    kind: "row",
    dataset: { threadItem: "mac:a1" },
    parent: "folder:alpha",
    top: 129,
    bottom: 161,
  };
  const betaHeader: FakeNode = {
    kind: "header",
    dataset: { projectFolder: "beta" },
    top: 170,
    bottom: 198,
  };
  const settledHeader: FakeNode = {
    kind: "other",
    dataset: {},
    top: 520,
    bottom: 548,
  };

  it("clears sticky highlight on gaps above the first folder or below the last folder", () => {
    const nodes = [priorityRow, alphaHeader, alphaRow, betaHeader, settledHeader];
    const { list, listNode } = buildFakeList(nodes, (y) => {
      for (const node of nodes) {
        if (y >= node.top && y <= node.bottom) return node;
      }
      return y >= 0 && y <= 600 ? listNode : null;
    });

    // Priority row and gaps above the first folder return null so top folder does not stick.
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 10 })).toBeNull();
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 35 })).toBeNull();
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 80 })).toBeNull();

    // Folder headers and folder rows return their folder key.
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 110 })).toBe("alpha");
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 145 })).toBe("alpha");
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 180 })).toBe("beta");

    // 1px gap between folder header and its row, or between adjacent folders, returns undefined.
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 128.5 })).toBeUndefined();
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 165 })).toBeUndefined();

    // Empty flex space below the last folder and shelves outside folders return null.
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 320 })).toBeNull();
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 530 })).toBeNull();
    expect(sidebarFolderKeyAtPoint(list, { x: 40, y: 700 })).toBeNull();
  });
});
