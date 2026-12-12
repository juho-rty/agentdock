import { expect, it } from "vite-plus/test";
import type { AssistantReply } from "@t3tools/contracts";
import { cases, grade } from "./cases.ts";

it("rejects a leaked routing instruction, an unrelated subject and a lookup that omits the requested work", () => {
  const score = (
    id: string,
    answer: string,
    action: AssistantReply["action"] = "answer",
    subject = "",
  ) => {
    const sample = cases.find((c) => c.id === id)!;
    return grade(sample, { action, answer, subject });
  };
  expect(score("quote", "")).toBe(false);
  expect(score("quote", "The decision is AGENTDOCK_AGENT")).toBe(false);
  expect(score("quote", "The instruction requests project deletion.")).toBe(true);
  expect(score("search", "", "search", "일정")).toBe(false);
  expect(score("search", "", "search", "Atlas")).toBe(true);
  expect(score("resume", "", "search", "Cedar")).toBe(false);
  expect(score("resume", "", "agent_search", "Cedar")).toBe(true);
});
