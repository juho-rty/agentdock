// @effect-diagnostics globalDate:off -- A fixed local calendar date keeps due-date extraction assertions deterministic.
import { describe, expect, it } from "vite-plus/test";

import {
  buildAssistantTaskDraftFromMessage,
  extractAssistantTaskDueDate,
  isCompleteAssistantTaskTitle,
  parseAssistantTaskInputsFromText,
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

  it("rejects truncated Korean/mixed fragments and accepts natural Korean to-do titles", () => {
    for (const broken of [
      "이름에는 핵심 행동만 남기고, 날짜는",
      "채팅의 작업별 추가 버튼, Add",
      "저장하기 전에 이름을 직접 고칠 수",
      "이미 저장된 작업과 미리알림 항목의",
      "테스트 결과를 확인하고",
      "이메일 내용을 수정할",
      "학부사무실로",
      "Review tasks for",
    ]) {
      expect(isCompleteAssistantTaskTitle(broken), broken).toBe(false);
      expect(sanitizeGeneratedAssistantTaskTitle(broken, "노출도 명단 제출")).toBe(
        "노출도 명단 제출",
      );
    }

    for (const natural of [
      "노출도 명단 제출",
      "김진 교수님 방문 확정",
      "NML 리비전 계획",
      "연구실 주간 회의",
      "학부사무실 문의",
      "택배 수령 공지",
      "ECoG 결과 정리",
      "Submit exposure list",
    ]) {
      expect(isCompleteAssistantTaskTitle(natural), natural).toBe(true);
    }

    // Long Korean sentences preserve trailing action predicates rather than mid-sentence cuts.
    expect(
      shortenAssistantTaskTitle("이름에는 핵심 행동만 남기고, 날짜는 마감일에 입력하기"),
    ).not.toMatch(/날짜는$/);
    expect(
      shortenAssistantTaskTitle("보낸 메일을 확인하고, 학부사무실에 노출도 명단 제출하기"),
    ).toBe("학부사무실에 노출도 명단 제출");
  });

  it("builds one pre-filled draft from a whole message and skips polite openers", () => {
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
    expect(draft.title).not.toContain("좋은 선택");
    expect(draft.title.length).toBeLessThanOrEqual(20);
    expect(isCompleteAssistantTaskTitle(draft.title)).toBe(true);
    expect(draft.steps).toEqual([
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
    expect(draft.title).toBe("Morning check done");
    expect(draft.description).toBe("Morning check done.");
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
