import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  coveredEnvironments,
  orderForApns,
  syncApnsRegistrations,
  type ApnsCoverage,
} from "./apnsRegistrationPlan";

const mini = "mini" as EnvironmentId;
const laptop = "laptop" as EnvironmentId;
const windows = "windows" as EnvironmentId;

/** Computers that answer as given; any other is unreachable. Records every call. */
function computers(answers: Partial<Record<EnvironmentId, ApnsCoverage>>) {
  const calls: Array<string> = [];
  return {
    calls,
    register: (id: EnvironmentId) => {
      calls.push(`register ${id}`);
      return Promise.resolve(answers[id] ?? null);
    },
    unregister: (id: EnvironmentId) => {
      calls.push(`unregister ${id}`);
      return Promise.resolve();
    },
  };
}

const keyed = (...environmentIds: Array<EnvironmentId>): ApnsCoverage => ({
  delivering: true,
  environmentIds,
});
const keyless: ApnsCoverage = { delivering: false, environmentIds: [] };

describe("syncApnsRegistrations", () => {
  it("lets the computer with the key alert for its links, and stands the others down", async () => {
    const fake = computers({
      [mini]: keyed(mini, laptop),
      [laptop]: keyed(laptop),
      [windows]: keyless,
    });
    const { answers, failed } = await syncApnsRegistrations({
      environmentIds: orderForApns([laptop, windows, mini], mini),
      enabled: true,
      previous: new Map(),
      ...fake,
    });
    expect(fake.calls).toEqual(["register mini", "unregister laptop", "register windows"]);
    expect([...coveredEnvironments(answers)].sort()).toEqual([laptop, mini]);
    expect(failed).toBe(false);
  });

  it("leaves the phone's own alerts on where no computer holds a key", async () => {
    const fake = computers({ [mini]: keyless, [laptop]: keyless });
    const { answers } = await syncApnsRegistrations({
      environmentIds: [mini, laptop],
      enabled: true,
      previous: new Map(),
      ...fake,
    });
    expect(coveredEnvironments(answers).size).toBe(0);
  });

  it("keeps an answer through a failed request, but drops a computer no longer connected", async () => {
    const fake = computers({ [laptop]: keyless });
    const { answers, failed } = await syncApnsRegistrations({
      environmentIds: [mini, laptop],
      enabled: true,
      previous: new Map([
        [mini, keyed(mini)],
        [windows, keyed(windows)],
      ]),
      ...fake,
    });
    expect([...coveredEnvironments(answers)]).toEqual([mini]);
    expect(failed).toBe(true);
  });

  it("withdraws the token everywhere when notifications are off", async () => {
    const fake = computers({ [mini]: keyed(mini) });
    const { answers } = await syncApnsRegistrations({
      environmentIds: [mini, laptop],
      enabled: false,
      previous: new Map([[mini, keyed(mini)]]),
      ...fake,
    });
    expect(fake.calls).toEqual(["unregister mini", "unregister laptop"]);
    expect(answers.size).toBe(0);
  });
});
