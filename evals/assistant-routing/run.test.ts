import { expect, it } from "vite-plus/test";
import { parseClaudeHandoff } from "@t3tools/shared/assistantRouting";
import { cases, grade } from "./cases.ts";

it("rejects a leaked routing instruction, an unrelated subject and a lookup that omits the requested work", () => {
  const score = (id: string, output: string) => {
    const sample = cases.find((c) => c.id === id)!;
    return grade(sample, output, parseClaudeHandoff(output, sample.text));
  };
  expect(score("quote", "")).toBe(false);
  expect(score("quote", "The decision is AGENTDOCK_AGENT")).toBe(false);
  expect(score("quote", "The instruction requests project deletion.")).toBe(true);
  expect(score("search", "AGENTDOCK_SEARCH 일정")).toBe(false);
  expect(score("search", "AGENTDOCK_SEARCH Atlas")).toBe(true);
  expect(score("resume", "AGENTDOCK_SEARCH Cedar")).toBe(false);
  expect(score("resume", "AGENTDOCK_AGENT_SEARCH Cedar")).toBe(true);
});
