import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { planSidebarFolderMove, type SidebarFolderMoveThread } from "./Sidebar.folderMove";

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
