// @effect-diagnostics globalDate:off -- A fixed local calendar date keeps due-date extraction assertions deterministic.
import { describe, expect, it } from "vite-plus/test";

import {
  assistantTaskTitleCacheKey,
  buildAssistantTaskDraftFromMessage,
  extractAssistantTaskCandidates,
  extractAssistantTaskDueDate,
  parseAssistantTaskInputsFromText,
  planAssistantMessageTaskActions,
  sanitizeGeneratedAssistantTaskTitle,
  shortenAssistantTaskTitle,
  shouldRefineAssistantTaskTitle,
} from "./assistantTaskDraft.ts";

// Monday, 2026-12-14 local calendar date for deterministic due-date assertions.
const REF_DATE = new Date(2026, 11, 14, 10, 0, 0);

describe("assistantTaskDraft", () => {
  it("shortens wordy Korean and English task inputs into core action titles and extracts dueAt", () => {
    expect(
      shortenAssistantTaskTitle("월요일까지 학부사무실에 노출도 평가 대상 명단 제출하기"),
    ).toBe("노출도 평가 명단 제출");
    expect(
      extractAssistantTaskDueDate(
        "월요일까지 학부사무실에 노출도 평가 대상 명단 제출하기",
        REF_DATE,
      ),
    ).toBe("2026-12-14");

    expect(
      shortenAssistantTaskTitle(
        "김진 교수님(순천향대) 12/17(목) 10시 공동 연구 실험 방문 확정해 주셨어요",
      ),
    ).toBe("김진 교수님 공동 연구 방문 확정");
    expect(
      extractAssistantTaskDueDate(
        "김진 교수님(순천향대) 12/17(목) 10시 공동 연구 실험 방문 확정해 주셨어요",
        REF_DATE,
      ),
    ).toBe("2026-12-17");

    expect(shortenAssistantTaskTitle("다음 주까지 선행문헌 내용 조사하기")).toBe(
      "선행문헌 내용 조사",
    );
    expect(
      shortenAssistantTaskTitle("Get the exposure test list to the department office by Monday"),
    ).toBe("Get exposure test list");
    expect(
      extractAssistantTaskDueDate(
        "Get the exposure test list to the department office by Monday",
        REF_DATE,
      ),
    ).toBe("2026-12-14");

    expect(
      shortenAssistantTaskTitle("Plan the Nano-Micro Letters revision toward your Dec 31 target"),
    ).toBe("Plan Nano-Micro Letters revision");
    expect(
      extractAssistantTaskDueDate(
        "Plan the Nano-Micro Letters revision toward your Dec 31 target",
        REF_DATE,
      ),
    ).toBe("2026-12-31");

    expect(
      shortenAssistantTaskTitle("Please remember to send the revised draft before Friday 5pm."),
    ).toBe("Send revised draft");
    expect(
      extractAssistantTaskDueDate(
        "Please remember to send the revised draft before Friday 5pm.",
        REF_DATE,
      ),
    ).toBe("2026-12-18");

    // Already-short titles stay untouched and skip model refinement.
    expect(shortenAssistantTaskTitle("노출도 명단 제출")).toBe("노출도 명단 제출");
    expect(shouldRefineAssistantTaskTitle("노출도 명단 제출", "노출도 명단 제출")).toBe(false);
    expect(shortenAssistantTaskTitle("NML 리비전 계획")).toBe("NML 리비전 계획");
    expect(shouldRefineAssistantTaskTitle("NML 리비전 계획", "NML 리비전 계획")).toBe(false);
    expect(shortenAssistantTaskTitle("Renew passport")).toBe("Renew passport");
    expect(shouldRefineAssistantTaskTitle("Renew passport", "Renew passport")).toBe(false);

    // Wordy or dated inputs opt into lightweight model refinement.
    expect(
      shouldRefineAssistantTaskTitle(
        "Plan the Nano-Micro Letters revision toward your Dec 31 target",
        "Plan Nano-Micro Letters revision",
      ),
    ).toBe(true);

    // Sanitizer cleans model output and rejects placeholders.
    expect(sanitizeGeneratedAssistantTaskTitle('"NML 리비전 계획."', "fallback")).toBe(
      "NML 리비전 계획",
    );
    expect(sanitizeGeneratedAssistantTaskTitle("New thread", "노출도 명단 제출")).toBe(
      "노출도 명단 제출",
    );
  });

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

    const candidates = extractAssistantTaskCandidates(message, REF_DATE);
    expect(candidates.map((item) => item.title)).toEqual([
      "노출도 평가 6명 명단",
      "GitHub 2단계 인증",
      "AgentDock 리디자인",
    ]);
    expect(candidates[0]!.dueAt).toBe("2026-12-14");
    expect(candidates[0]!.steps).toEqual([
      "메일함에서는 사무실로 보낸 회신을 찾지 못했어요.",
      "아직이면 명단만 알려 주세요.",
    ]);
    expect(candidates[0]!.summary).toBe("학부사무실 마감이 오늘 14시였는데 이미 지났어요.");
    expect(candidates[2]!.description).toBe("Assistant UI redesign");

    const draft = buildAssistantTaskDraftFromMessage(message, REF_DATE);
    expect(draft.candidates).toHaveLength(3);
    expect(draft.defaultDraft.title).toBe("노출도 평가 명단");
    expect(draft.defaultDraft.dueAt).toBe("2026-12-14");
  });

  it("extracts distinct jobs from non-bold Title: detail, checkbox, and heading-broken replies", () => {
    const plainColon = [
      "오늘 챙기면 좋은 3가지입니다.",
      "1. ECoG 파이프라인 검토: 이상치 채널을 확인하고 그래프를 저장해요.",
      "   - 이상치 채널 목록 정리",
      "2. 세미나 슬라이드 수정: 3장 비교 표 수치를 최신 값으로 업데이트해요.",
      "3. 백업 디스크 정리: 오래된 빌드 아카이브를 삭제해요.",
    ].join("\n");

    const colonCandidates = extractAssistantTaskCandidates(plainColon, REF_DATE);
    expect(colonCandidates.map((item) => item.title)).toEqual([
      "ECoG 파이프라인 검토",
      "세미나 슬라이드 수정",
      "백업 디스크 정리",
    ]);
    expect(colonCandidates[0]!.steps).toEqual(["이상치 채널 목록 정리"]);

    const checkboxes = [
      "- [ ] Reply to Prof. Lee",
      "- [ ] Verify TestFlight build",
      "- [ ] Clean LAB_SSD archives",
    ].join("\n");
    expect(extractAssistantTaskCandidates(checkboxes, REF_DATE).map((item) => item.title)).toEqual([
      "Reply to Prof. Lee",
      "Verify TestFlight build",
      "Clean LAB_SSD archives",
    ]);

    const headings = [
      "### 1. Review ECoG pipeline",
      "Check outlier channels in the latest preprocessing log.",
      "- Export tomorrow's meeting plots",
      "",
      "### 2. Update seminar slides",
      "Refresh table 3 numbers and export PDF.",
    ].join("\n");
    const headingCandidates = extractAssistantTaskCandidates(headings, REF_DATE);
    expect(headingCandidates.map((item) => item.title)).toEqual([
      "Review ECoG pipeline",
      "Update seminar slides",
    ]);
    expect(headingCandidates[0]!.steps).toEqual(["Export tomorrow's meeting plots"]);
  });

  it("keeps plain sequential steps under one topic as a single task and skips polite opener", () => {
    const message = [
      "좋은 선택이에요. 황산 처리를 하면 전도도가 크게 올라가요.",
      "",
      "**순서 제안**",
      "1. 황산 처리",
      "2. 증류수로 충분히 헹굼",
      "3. PBS에서 CV와 EIS로 기준값 측정",
      "4. 금 전착",
    ].join("\n");

    const draft = buildAssistantTaskDraftFromMessage(message, REF_DATE);
    expect(draft.candidates).toEqual([]);
    expect(draft.defaultDraft.title).not.toContain("좋은 선택");
    expect(draft.defaultDraft.title.length).toBeLessThanOrEqual(20);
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

    const draft = buildAssistantTaskDraftFromMessage(message, REF_DATE);
    expect(draft.defaultDraft.title).toBe("Morning check done");
    expect(draft.defaultDraft.description).toBe("Morning check done.");
  });

  it("plans per-job add chips, applies suggested short titles, and replaces saved ones without duplicating", () => {
    const message = [
      "1. **ECoG 파이프라인 관련 내용 검토**: 전처리 로그에서 이상치 채널 확인",
      "2. **12/31 목표 Nano-Micro Letters 리비전 계획 세우기**: 리뷰어 코멘트 정리",
      "3. **맥미니 백업 디스크 여유 공간 정리**: 오래된 아카이브 정리",
    ].join("\n");

    const extracted = extractAssistantTaskCandidates(message, REF_DATE);
    const nmlKey = assistantTaskTitleCacheKey(extracted[1]!);

    const plan = planAssistantMessageTaskActions({
      messageId: "msg-1",
      text: message,
      referenceDate: REF_DATE,
      suggestedTitles: {
        [nmlKey]: "NML 리비전 계획",
      },
      savedTasks: [
        {
          id: "task-1",
          title: "ECoG 파이프라인 검토",
          status: "suggested",
          sourceMessageId: "msg-1",
        },
        {
          id: "task-2",
          title: "맥미니 백업 디스크 정리",
          status: "started",
        },
        {
          id: "task-dismissed",
          title: "NML 리비전 계획",
          status: "dismissed",
          sourceMessageId: "msg-1",
        },
        {
          id: "task-custom",
          title: "추가로 메모한 할 일",
          status: "done",
          sourceMessageId: "msg-1",
        },
      ],
    });

    expect(plan.mode).toBe("per-candidate");
    if (plan.mode !== "per-candidate") return;
    expect(
      plan.slots.map((slot) =>
        slot.kind === "saved" ? `saved:${slot.task.id}` : `add:${slot.candidate.title}`,
      ),
    ).toEqual(["saved:task-1", "add:NML 리비전 계획", "saved:task-2", "saved:task-custom"]);
    expect(plan.unaddedCandidates).toHaveLength(1);
    expect(plan.unaddedCandidates[0]).toMatchObject({
      title: "NML 리비전 계획",
      dueAt: "2026-12-31",
    });
  });

  it("splits multi-item quick-add text into separate short-titled tasks and preserves details + dueAt", () => {
    const bulletJobs = parseAssistantTaskInputsFromText(
      [
        "- ECoG 결과 검토",
        "  - 이상치 채널 확인",
        "  - 그래프 저장",
        "- 연세대 세미나 슬라이드 수정",
        "- 맥미니 백업 디스크 여유 공간 정리",
      ].join("\n"),
      REF_DATE,
    );
    expect(bulletJobs.map((item) => item.title)).toEqual([
      "ECoG 결과 검토",
      "연세대 세미나 슬라이드 수정",
      "맥미니 백업 디스크 정리",
    ]);
    expect(bulletJobs[0]!.steps).toEqual(["이상치 채널 확인", "그래프 저장"]);
    expect(bulletJobs[1]!.steps).toEqual([]);

    const singleWithSteps = parseAssistantTaskInputsFromText(
      ["연세대 세미나 슬라이드 수정", "- 3장 비교 표 업데이트", "- PDF 내보내기"].join("\n"),
      REF_DATE,
    );
    expect(singleWithSteps).toHaveLength(1);
    expect(singleWithSteps[0]).toMatchObject({
      title: "연세대 세미나 슬라이드 수정",
      steps: ["3장 비교 표 업데이트", "PDF 내보내기"],
    });

    const singleLine = parseAssistantTaskInputsFromText("Call dentist tomorrow", REF_DATE);
    expect(singleLine).toEqual([
      {
        title: "Call dentist",
        rawTitle: "Call dentist tomorrow",
        summary: "Call dentist tomorrow",
        description: "Call dentist tomorrow",
        dueAt: "2026-12-15",
        steps: [],
      },
    ]);
  });
});
