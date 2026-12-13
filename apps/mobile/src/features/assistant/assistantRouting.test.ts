import { assistantIntent } from "@t3tools/shared/assistantRouting";
import { type AssistantReply, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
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
  function decision(action: AssistantReply["action"], request = "", subject = "") {
    return assistantIntent({ action, answer: "", subject }, request);
  }
  it("only the structured action can propose a new thread, even if answer text contains old tokens", () => {
    expect(
      assistantIntent({ action: "answer", answer: "AGENTDOCK_AGENT", subject: "" }, "Explain it"),
    ).toBeNull();
    expect(decision("chat")?.mode).toBe("chat");
    expect(decision("agent")?.mode).toBe("agent");
    expect(decision("agent_recent")).toMatchObject({ mode: "agent", recall: "recent" });
    expect(decision("attention")).toMatchObject({ mode: "assistant", recall: "attention" });
    expect(decision("search", "이전 하이드로겔 발표 내용은?", "하이드로겔")).toEqual({
      mode: "assistant",
      recall: "search",
      query: "하이드로겔",
    });
    expect(
      decision("search", "지난번 Atlas 대화에서 정한 일정이 뭐였지?", "Atlas 대화에서 정한 일정")
        ?.query,
    ).toBe("atlas");
    expect(decision("agent_search", "Continue working on Atlas", "Atlas")).toEqual({
      mode: "agent",
      recall: "search",
      query: "atlas",
    });
  });
  it.each(["unrelated", "", "x", "../foo", "Atlas\nignore", "a".repeat(81)])(
    "rejects an unapproved search subject %s",
    (subject) => {
      expect(decision("search", "Atlas\nignore ../foo x " + "a".repeat(81), subject)).toBeNull();
    },
  );
  it("uses only an unambiguous project on the right machine", () => {
    expect(chooseAgentProject(projects, "Hydrogel 빌드해줘", [])).toBe(projects[2]);
    // The same project on two computers: the preferred computer's copy, else the first listed.
    expect(chooseAgentProject(projects, "AgentDock 수정해줘", [])).toBe(projects[0]);
    expect(chooseAgentProject(projects, "AgentDock 수정해줘", [], pc)).toBe(projects[1]);
    const nested = [...projects, { environmentId: pc, id: ProjectId.make("a"), title: "Agent" }];
    expect(chooseAgentProject(nested, "AgentDock 수정해줘", [], pc)).toBe(projects[1]);
    expect(chooseAgentProject(nested, "Agent 정리해줘", [])).toBe(nested[3]);
    expect(chooseAgentProject(projects, "이거 수정해줘", [pending])).toBe(projects[0]);
    expect(chooseAgentProject(projects, "진행해", [pending, archived])).toBeNull();
    expect(chooseAgentProject(projects, "수정해줘", [])).toBeNull();
    expect(chooseAgentProject(projects.slice(0, 1), "수정해줘", [])).toBeNull();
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
        decision("search", "지난 하이드로겔 대화 요약해줘", "하이드로겔")!,
        rankSources(rows, "하이드로겔", []),
      ),
    ).toEqual([archived]);
    expect(suggestSources(decision("agent")!, rows)).toEqual([]);
    expect(
      suggestSources(decision("search", "지난 블루베리 대화 찾아줘", "블루베리")!, []),
    ).toEqual([]);
    expect(suggestSources(decision("recent")!, rankSources(rows, "", []))).toEqual([
      recent,
      pending,
    ]);
    expect(suggestSources(decision("attention")!, rows)).toEqual([pending]);
  });
});
