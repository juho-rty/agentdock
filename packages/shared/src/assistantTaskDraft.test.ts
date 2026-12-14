import { describe, expect, it } from "vite-plus/test";

import {
  buildAssistantTaskDraftFromMessage,
  extractAssistantTaskCandidates,
} from "./assistantTaskDraft.ts";

describe("assistantTaskDraft", () => {
  it("extracts multiple bolded action items and their sub-bullets from a Korean briefing message", () => {
    const message = [
      "지금은 18시 38분이에요. 오늘 정해 주셔야 할 건 노출도 평가 명단 하나예요.",
      "",
      "**확인하거나 결정하실 것**",
      "1. **노출도 평가 측정인원 6명 명단**: 학부사무실 마감이 오늘 14시였는데 이미 지났어요.",
      "   - 메일함에서는 사무실로 보낸 회신을 찾지 못했어요.",
      "   - 아직이면 명단만 알려 주세요.",
      "2. **GitHub 2단계 인증**: juho-rty 계정에 곧 2FA가 필수가 돼요.",
      "",
      "**진행 중이거나 끝난 작업**",
      "- **AgentDock 리디자인**: [Assistant UI redesign](t3-thread://v2/env/t1)",
    ].join("\n");

    const candidates = extractAssistantTaskCandidates(message);
    expect(candidates.map((item) => item.title)).toEqual([
      "노출도 평가 측정인원 6명 명단",
      "GitHub 2단계 인증",
      "AgentDock 리디자인",
    ]);
    expect(candidates[0]!.steps).toEqual([
      "메일함에서는 사무실로 보낸 회신을 찾지 못했어요.",
      "아직이면 명단만 알려 주세요.",
    ]);
    expect(candidates[0]!.summary).toBe("학부사무실 마감이 오늘 14시였는데 이미 지났어요.");
    expect(candidates[2]!.description).toBe("Assistant UI redesign");

    const draft = buildAssistantTaskDraftFromMessage(message);
    expect(draft.candidates).toHaveLength(3);
    expect(draft.defaultDraft.title).toBe("지금은 18시 38분이에요.");
  });

  it("extracts numbered steps from a single-topic recommendation message", () => {
    const message = [
      "좋은 선택이에요. 황산 처리를 하면 전도도가 크게 올라가요.",
      "",
      "**순서 제안**",
      "1. 황산 처리",
      "2. 증류수로 충분히 헹굼",
      "3. PBS에서 CV와 EIS로 기준값 측정",
      "4. 금 전착",
    ].join("\n");

    const draft = buildAssistantTaskDraftFromMessage(message);
    expect(draft.candidates).toEqual([]);
    expect(draft.defaultDraft.title).toBe("좋은 선택이에요.");
    expect(draft.defaultDraft.steps).toEqual([
      "황산 처리",
      "증류수로 충분히 헹굼",
      "PBS에서 CV와 EIS로 기준값 측정",
      "금 전착",
    ]);
  });

  it("ignores fenced code blocks such as agentdock-briefing JSON", () => {
    const message = [
      "Morning check done.",
      "",
      "```agentdock-briefing",
      '{"summary":"raw json"}',
      "```",
    ].join("\n");

    const draft = buildAssistantTaskDraftFromMessage(message);
    expect(draft.defaultDraft.title).toBe("Morning check done.");
    expect(draft.defaultDraft.description).toBe("Morning check done.");
  });
});
