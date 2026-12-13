import { describe, expect, it } from "vite-plus/test";

import {
  assistantProjectKeys,
  chatProjectKeys,
  filterThreadsForMode,
  withoutAssistantProjects,
  withoutChatProjects,
} from "./sidebarThreadMode";

const projects = [
  { environmentId: "env", id: "app" },
  { environmentId: "env", id: "chats", isChat: true as const },
  { environmentId: "env", id: "assistant", isAssistant: true as const },
];
const threads = [
  { id: "t1", environmentId: "env", projectId: "app" },
  { id: "t2", environmentId: "env", projectId: "chats" },
  { id: "t3", environmentId: "other", projectId: "chats" },
  { id: "t4", environmentId: "env", projectId: "assistant" },
];

describe("sidebarThreadMode", () => {
  it("lists project threads in Agent and chat threads in Chat while excluding Assistant threads", () => {
    const chatKeys = chatProjectKeys(projects);
    const assistantKeys = assistantProjectKeys(projects);
    expect(
      filterThreadsForMode(threads, "agent", chatKeys, assistantKeys).map((t) => t.id),
    ).toEqual(["t1", "t3"]);
    expect(filterThreadsForMode(threads, "chat", chatKeys, assistantKeys).map((t) => t.id)).toEqual(
      ["t2"],
    );
  });

  it("shows nothing in Chat without a chat project", () => {
    expect(filterThreadsForMode(threads, "chat", new Set())).toEqual([]);
    expect(filterThreadsForMode(threads, "agent", new Set())).toBe(threads);
  });

  it("drops chat and assistant projects from project lists", () => {
    expect(withoutAssistantProjects(withoutChatProjects(projects)).map((p) => p.id)).toEqual([
      "app",
    ]);
  });
});
