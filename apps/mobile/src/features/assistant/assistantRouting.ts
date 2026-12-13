import { ASSISTANT_MAX_SOURCES } from "@t3tools/contracts";
import type { AssistantIntent } from "@t3tools/shared/assistantRouting";
import type { EnvironmentThreadSearchMatch } from "@t3tools/client-runtime/state/thread-search";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { scopedThreadKey } from "../../lib/scopedEntities";

export interface AssistantSource {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly archived: boolean;
  readonly attention: "approval" | "user_input" | null;
  readonly match?: EnvironmentThreadSearchMatch;
}

export const MAX_SOURCES = ASSISTANT_MAX_SOURCES;
export function sourceKey(row: Pick<AssistantSource, "environmentId" | "id">) {
  return scopedThreadKey(row.environmentId, row.id);
}

function normalize(text: string) {
  return text.normalize("NFKC").trim().toLowerCase();
}

type Project = {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly title: string;
};

/**
 * The project a request names, or the one its sources come from. A title found on several
 * computers resolves to the copy on `preferred`, or else the first listed.
 */
export function chooseAgentProject<T extends Project>(
  projects: readonly T[],
  text: string,
  sources: readonly AssistantSource[],
  preferred?: EnvironmentId,
): T | null {
  const normalized = normalize(text);
  const matches = projects.filter(
    (project) =>
      normalize(project.title).length >= 2 && normalized.includes(normalize(project.title)),
  );
  // "AgentDock" names AgentDock, not also a project called "Agent".
  const longest = Math.max(0, ...matches.map((p) => normalize(p.title).length));
  const named = matches.filter((p) => normalize(p.title).length === longest);
  const available = named.length > 0 ? named : projects;
  if (named.length === 1) return named[0]!;
  const referenced = available.filter((p) =>
    sources.some((s) => s.environmentId === p.environmentId && s.projectId === p.id),
  );
  if (referenced.length === 1) return referenced[0]!;
  if (new Set(named.map((p) => normalize(p.title))).size !== 1) return null;
  return named.find((p) => p.environmentId === preferred) ?? named[0]!;
}

/** Search mounts older matches into the visible catalog. Do not synthesize
 * rows from hits alone, which could reintroduce a hidden or deleted thread. */
export function rankSources(
  rows: readonly AssistantSource[],
  query: string,
  matches: readonly EnvironmentThreadSearchMatch[],
) {
  const hits = new Map(
    matches.map((match) => [scopedThreadKey(match.environmentId, match.threadId), match]),
  );
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  return rows
    .flatMap((row) => {
      const title = normalize(row.title);
      const subject = title + " " + normalize(row.projectTitle);
      const match = hits.get(sourceKey(row));
      const score = words.every((w) => title.includes(w))
        ? 3
        : match
          ? 2
          : words.every((w) => subject.includes(w))
            ? 1
            : -1;
      return score < 0 ? [] : [{ row: match ? { ...row, match } : row, score }];
    })
    .sort((a, b) => b.score - a.score || b.row.updatedAt.localeCompare(a.row.updatedAt))
    .map((hit) => hit.row);
}

export function suggestSources(intent: AssistantIntent, ranked: readonly AssistantSource[]) {
  switch (intent.recall) {
    case "attention":
      return ranked.filter((row) => row.attention && !row.archived).slice(0, MAX_SOURCES);
    case "recent":
      return ranked.filter((row) => !row.archived).slice(0, MAX_SOURCES);
    case "search":
      return ranked.slice(0, 3);
    case null:
      return [];
  }
}
