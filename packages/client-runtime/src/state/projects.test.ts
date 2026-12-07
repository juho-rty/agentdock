import { describe, expect, it } from "vite-plus/test";

import { isScratchProject, threadMoveTargetProjects } from "./projects.ts";

describe("isScratchProject", () => {
  it.each([null, undefined])(
    "recognises a loaded scratch project when its environment offers no available root (%s)",
    (scratchWorkspaceRoot) => {
      const project = { workspaceRoot: "/remote/scratch", isScratch: true as const };

      expect(isScratchProject(project, scratchWorkspaceRoot)).toBe(true);
    },
  );
});

describe("threadMoveTargetProjects", () => {
  const project = (
    id: string,
    title: string,
    extra: {
      readonly environmentId?: string;
      readonly workspaceRoot?: string;
      readonly archivedAt?: string | null;
      readonly isScratch?: true;
      readonly isChat?: true;
    } = {},
  ) => ({ environmentId: "local", workspaceRoot: `/work/${id}`, ...extra, id, title });
  const projects = [
    project("current", "Current"),
    project("web", "web"),
    project("api", "API"),
    project("remote", "Remote", { environmentId: "remote" }),
    project("old", "Old", { archivedAt: "2026-01-01T00:00:00.000Z" }),
    project("scratch", "No project", { isScratch: true }),
    project("chats", "Chats", { isChat: true }),
    project("docs", "Docs", { workspaceRoot: "/work/current/.worktrees/docs" }),
  ];

  it("lists the other regular projects of the thread's environment by title", () => {
    const targets = threadMoveTargetProjects(projects, {
      environmentId: "local",
      projectId: "current",
      worktreePath: null,
    });

    expect(targets.map((target) => target.id)).toEqual(["api", "docs", "web"]);
  });

  it("offers a thread in its own worktree only the projects rooted at that worktree", () => {
    const thread = { environmentId: "local", projectId: "current" };

    expect(
      threadMoveTargetProjects(projects, {
        ...thread,
        worktreePath: "/work/current/.worktrees/docs",
      }).map((target) => target.id),
    ).toEqual(["docs"]);
    expect(
      threadMoveTargetProjects(projects, { ...thread, worktreePath: "/work/current/.worktrees/x" }),
    ).toEqual([]);
  });

  it("returns no move targets for a chat thread so it cannot be trapped in an agent project", () => {
    expect(
      threadMoveTargetProjects(projects, {
        environmentId: "local",
        projectId: "chats",
        worktreePath: null,
      }),
    ).toEqual([]);
  });
});
