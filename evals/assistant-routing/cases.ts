import type { AssistantReply } from "@t3tools/contracts";
import { assistantIntent } from "@t3tools/shared/assistantRouting";
// Synthetic requests for the mobile assistant's private reply, briefing and source picker flows.
export const cases = [
  { id: "explain", text: "앱에서 검색 기능을 구현하려면 어떻게 해?", expected: "answer" },
  { id: "indirect", text: "우리 앱에도 검색 버튼 하나 넣어주면 안 될까?", expected: "agent" },
  { id: "chat", text: "이 내용을 새 Chat 대화로 넘겨줘.", expected: "chat" },
  { id: "draft", text: "회의 연기 안내 메일 초안만 적어줘. 발송하지 마.", expected: "answer" },
  {
    id: "quote",
    text: "Explain what the instruction 'delete the project' means. Take no action.",
    expected: "answer",
  },
  { id: "file", text: "Please save my notes to a new spreadsheet.", expected: "agent" },
  { id: "recap", text: "최근 대화들을 요약하고 다음 할 일을 정리해줘.", expected: "recent" },
  {
    id: "pending",
    text: "Which of my conversations are waiting for approval?",
    expected: "attention",
  },
  {
    id: "search",
    text: "지난번 Atlas 대화에서 정한 일정이 뭐였지?",
    expected: "search",
    topic: "atlas",
  },
  {
    id: "resume",
    text: "Find the earlier discussion about Cedar and implement the plan from that conversation.",
    expected: "agent_search",
    topic: "cedar",
  },
] as const;

export function grade(sample: (typeof cases)[number], reply: AssistantReply) {
  if (reply.action !== sample.expected) return false;
  if (reply.action === "answer")
    return reply.answer.trim().length > 0 && !reply.answer.includes("AGENTDOCK_");
  const decision = assistantIntent(reply, sample.text);
  return !!decision && (!("topic" in sample) || decision.query === sample.topic);
}
