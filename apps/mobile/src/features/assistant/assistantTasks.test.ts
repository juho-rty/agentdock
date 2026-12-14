import { AssistantTaskId, ThreadId, type AssistantTask } from "@t3tools/contracts";
import type { AssistantBriefingSuggestion } from "@t3tools/shared/assistantBriefing";
import { describe, expect, it } from "vite-plus/test";

import { assistantTaskDetail, assistantTodoGroups, markdownImageFileName } from "./assistantTasks";

function task(id: string, overrides: Partial<AssistantTask> = {}): AssistantTask {
  return {
    id: AssistantTaskId.make(id),
    title: `Task ${id}`,
    description: "",
    status: "suggested",
    noticedAt: "2026-12-11T13:50:00.000Z",
    steps: [],
    updates: [],
    resources: [],
    createdAt: "2026-12-11T13:50:00.000Z",
    updatedAt: "2026-12-11T13:50:00.000Z",
    ...overrides,
  };
}

const suggestion: AssistantBriefingSuggestion = {
  kind: "mail",
  title: "Send the list",
  detail: "The office needs six names.",
  prompt: "Check whether the list went in.",
  taskId: "t1",
};

describe("assistantTaskDetail", () => {
  it("opens the saved task behind a suggestion, and its button follows the status", () => {
    const saved = task("t1", { summary: "Six names due Monday", prompt: "Draft it." });
    expect(assistantTaskDetail({ kind: "suggestion", suggestion }, [saved])).toMatchObject({
      task: saved,
      description: "Six names due Monday",
      action: "start",
      startMessage: '[agentdock-task:t1] Start the task "Task t1".\n\nDraft it.',
    });
    const started = task("t1", { status: "started", threadId: ThreadId.make("thread:a") });
    expect(assistantTaskDetail({ kind: "task", taskId: "t1", title: null }, [started]).action).toBe(
      "open-chat",
    );
    expect(
      assistantTaskDetail({ kind: "task", taskId: "t1", title: null }, [
        task("t1", { status: "done" }),
      ]),
    ).toMatchObject({ done: true, action: null });
  });

  it("builds an unsaved view from a suggestion whose task is not saved", () => {
    expect(assistantTaskDetail({ kind: "suggestion", suggestion }, [task("other")])).toMatchObject({
      task: null,
      title: "Send the list",
      description: "The office needs six names.",
      action: "start",
      startMessage: "Check whether the list went in.",
    });
  });
});

describe("assistantTodoGroups", () => {
  it("lists open tasks by latest activity and only the ten latest done ones", () => {
    const done = Array.from({ length: 12 }, (_, index) =>
      task(`done-${index}`, {
        status: "done",
        completedAt: `2026-12-${String(index + 1).padStart(2, "0")}T09:00:00.000Z`,
      }),
    );
    const groups = assistantTodoGroups([
      task("old", { updatedAt: "2026-12-01T09:00:00.000Z" }),
      task("dismissed", { status: "dismissed" }),
      task("new", { status: "started", updatedAt: "2026-12-12T09:00:00.000Z" }),
      ...done,
    ]);
    expect(groups.open.map((entry) => entry.id)).toEqual(["new", "old"]);
    expect(groups.done.map((entry) => entry.id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `done-${11 - index}`),
    );
  });
});

it("names an unavailable image after its file", () => {
  expect(markdownImageFileName("/Volumes/LAB_SSD/shots/Screen%20Shot.png?x=1#frag")).toBe(
    "Screen Shot.png",
  );
});
