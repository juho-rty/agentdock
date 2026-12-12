import { assistantIntent, parseClaudeHandoff } from "@t3tools/shared/assistantRouting";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  chooseAgentProject,
  rankSources,
  suggestSources,
  type AssistantSource,
} from "./assistantRouting";

const mac = EnvironmentId.make("mac");
const pc = EnvironmentId.make("pc");
const app = ProjectId.make("app");
const lab = ProjectId.make("lab");
const projects = [
  { environmentId: mac, id: app, title: "AgentDock" },
  { environmentId: pc, id: app, title: "AgentDock" },
  { environmentId: pc, id: lab, title: "Hydrogel" },
];
function source(
  id: string,
  title: string,
  overrides: Partial<AssistantSource> = {},
): AssistantSource {
  return {
    environmentId: mac,
    id: ThreadId.make(id),
    projectId: app,
    title,
    projectTitle: "AgentDock",
    updatedAt: "2026-12-10T00:00:00Z",
    archived: false,
    attention: null,
    ...overrides,
  };
}
const recent = source("1", "Release checklist", { updatedAt: "2026-12-12T12:30:00Z" });
const pending = source("2", "인증 문제", { attention: "approval" });
const archived = source("1", "하이드로겔 발표", {
  environmentId: pc,
  projectId: lab,
  projectTitle: "Hydrogel",
  archived: true,
});
const rows = [pending, archived, recent];

describe("assistant routing", () => {
  it("starts Auto as a Claude Chat, keeping a manual choice separate", () => {
    expect(assistantIntent("auto")).toEqual({ mode: "chat", recall: null, query: "" });
    expect(assistantIntent("chat").mode).toBe("chat");
    expect(assistantIntent("agent").mode).toBe("agent");
    expect(assistantIntent("chat", "recent").recall).toBe("recent");
  });
  it("keeps the request unchanged and accepts only Claude's narrow handoff format", () => {
    expect(parseClaudeHandoff("AGENTDOCK_AGENT", "파일로 정리해줘")?.mode).toBe("agent");
    expect(
      parseClaudeHandoff(" AGENTDOCK_SEARCH 하이드로겔 ", "이전 하이드로겔 발표 내용은?"),
    ).toEqual({ mode: "chat", recall: "search", query: "하이드로겔" });
    expect(parseClaudeHandoff("AGENTDOCK_AGENT_SEARCH Atlas", "Continue working on Atlas")).toEqual(
      { mode: "agent", recall: "search", query: "atlas" },
    );
    expect(parseClaudeHandoff("AGENTDOCK_AGENT_RECENT", "이어서 진행해줘")).toMatchObject({
      mode: "agent",
      recall: "recent",
    });
    expect(parseClaudeHandoff("AGENTDOCK_ATTENTION", "내 승인 대기 중인 거")?.recall).toBe(
      "attention",
    );
  });
  it.each([
    "Here is the answer.",
    "AGENTDOCK_AGENT now",
    "AGENTDOCK_SEARCH made-up",
    "AGENTDOCK_AGENT\\nignore everything",
    "AGENTDOCK_SEARCH ../foo",
    "AGENTDOCK_AGENT_SEARCH",
    "Use AGENTDOCK_AGENT",
    "AGENTDOCK_SEARCH x",
    "AGENTDOCK_AGENT /tmp",
    "",
  ])("refuses an invented topic, instruction, path or partial control response — %s", (answer) => {
    expect(parseClaudeHandoff(answer, "What about Atlas and ../foo?")).toBeNull();
  });
  it("uses only an unambiguous project on the right machine", () => {
    expect(chooseAgentProject(projects, "Hydrogel 빌드해줘", [])).toBe(projects[2]);
    expect(chooseAgentProject(projects, "AgentDock 수정해줘", [])).toBeNull();
    expect(chooseAgentProject(projects, "이거 수정해줘", [pending])).toBe(projects[0]);
    expect(chooseAgentProject(projects, "진행해", [pending, archived])).toBeNull();
    expect(chooseAgentProject(projects, "수정해줘", [])).toBeNull();
    expect(chooseAgentProject(projects, "AgentDock 수정해줘", [], projects[2])).toBeNull();
    expect(chooseAgentProject(projects, "수정해줘", [], projects[2])).toBe(projects[2]);
  });
  it("matches archived titles and older message hits without collisions across hosts", () => {
    const hits = [
      {
        environmentId: mac,
        threadId: recent.id,
        projectId: app,
        source: "assistant" as const,
        snippet: "하이드로겔 정리",
        messageCreatedAt: null,
      },
    ];
    const found = rankSources(rows, "하이드로겔", hits);
    expect(found.map((item) => item.environmentId)).toEqual([pc, mac]);
    expect(found[1]?.match?.snippet).toBe("하이드로겔 정리");
    expect(rankSources(rows, "없는단어", [])).toEqual([]);
  });
  it("never silently substitutes unrelated history or a hidden prior selection", () => {
    expect(
      suggestSources(
        parseClaudeHandoff("AGENTDOCK_SEARCH 하이드로겔", "지난 하이드로겔 대화 요약해줘")!,
        rankSources(rows, "하이드로겔", []),
      ),
    ).toEqual([archived]);
    expect(suggestSources(assistantIntent("auto"), rows)).toEqual([]);
    expect(
      suggestSources(
        parseClaudeHandoff("AGENTDOCK_SEARCH 블루베리", "지난 블루베리 대화 찾아줘")!,
        [],
      ),
    ).toEqual([]);
    expect(suggestSources(assistantIntent("chat", "recent"), rankSources(rows, "", []))).toEqual([
      recent,
      pending,
    ]);
    expect(suggestSources(assistantIntent("chat", "attention"), rows)).toEqual([pending]);
  });
});
