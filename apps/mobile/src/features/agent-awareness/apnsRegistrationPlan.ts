import type { EnvironmentId } from "@t3tools/contracts";

/** What a computer answered when the phone handed it its APNs token. */
export interface ApnsCoverage {
  /** Whether it holds an APNs key and so alerts the closed app. */
  readonly delivering: boolean;
  /** The environments whose alerts it sends: itself and the computers it links to. */
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
}

/** The computer the Assistant runs on goes first, so it is the one that alerts the phone. */
export function orderForApns(
  environmentIds: ReadonlyArray<EnvironmentId>,
  preferred: string | undefined,
): ReadonlyArray<EnvironmentId> {
  const first = environmentIds.filter((id) => id === preferred);
  return [...first, ...environmentIds.filter((id) => id !== preferred)];
}

/**
 * Hands the phone's token to each connected computer; one another computer already alerts for
 * stands down, so no alert arrives twice. A failed request keeps the last answer, but a computer
 * no longer connected is dropped, so one that went down cannot silence the phone's own alerts.
 */
export async function syncApnsRegistrations(input: {
  /** The connected computers, preferred first. */
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly enabled: boolean;
  readonly previous: ReadonlyMap<EnvironmentId, ApnsCoverage>;
  /** Null when the request failed, or the computer predates APNs alerts. */
  readonly register: (environmentId: EnvironmentId) => Promise<ApnsCoverage | null>;
  readonly unregister: (environmentId: EnvironmentId) => Promise<void>;
}): Promise<{
  readonly answers: ReadonlyMap<EnvironmentId, ApnsCoverage>;
  readonly failed: boolean;
}> {
  const answers = new Map<EnvironmentId, ApnsCoverage>();
  const covered = new Set<EnvironmentId>();
  let failed = false;
  for (const environmentId of input.environmentIds) {
    if (!input.enabled || covered.has(environmentId)) {
      await input.unregister(environmentId);
      continue;
    }
    const answer = await input.register(environmentId);
    if (answer === null) failed = true;
    const coverage = answer ?? input.previous.get(environmentId);
    if (coverage === undefined) continue;
    answers.set(environmentId, coverage);
    if (!coverage.delivering) continue;
    covered.add(environmentId);
    for (const id of coverage.environmentIds) covered.add(id);
  }
  return { answers, failed };
}

/** The environments whose alerts reach the closed app; the phone raises none of its own for them. */
export function coveredEnvironments(
  answers: ReadonlyMap<EnvironmentId, ApnsCoverage>,
): ReadonlySet<EnvironmentId> {
  const covered = new Set<EnvironmentId>();
  for (const [environmentId, coverage] of answers) {
    if (!coverage.delivering) continue;
    covered.add(environmentId);
    for (const id of coverage.environmentIds) covered.add(id);
  }
  return covered;
}
