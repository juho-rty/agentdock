// @effect-diagnostics globalDate:off
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  scheduleNotificationAsync: vi.fn(async (_request: unknown) => "notif-1"),
  getPermissionsAsync: vi.fn(async () => ({ granted: true, canAskAgain: false })),
  requestPermissionsAsync: vi.fn(async () => ({ granted: true })),
  runAtomCommand: vi.fn(),
  isAlertedThroughApns: vi.fn(() => false),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
}));

vi.mock("expo-notifications", () => ({
  scheduleNotificationAsync: mocks.scheduleNotificationAsync,
  getPermissionsAsync: mocks.getPermissionsAsync,
  requestPermissionsAsync: mocks.requestPermissionsAsync,
}));

vi.mock("gt-react-native", () => ({
  msg: (text: string) => text,
}));

vi.mock("../../i18n/messages", () => ({
  m: (value: string) => value,
}));

vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  runAtomCommand: mocks.runAtomCommand,
}));

vi.mock("../../state/orchestration", () => ({
  orchestrationEnvironment: {
    threadPreview: { label: "threadPreview" },
  },
}));

vi.mock("./apnsRegistration", () => ({
  isAlertedThroughApns: mocks.isAlertedThroughApns,
}));

vi.mock("../../state/preferences", () => ({
  get mobilePreferencesAtom() {
    return prefsAtom;
  },
}));

vi.mock("../../state/projects", () => ({
  environmentProjects: {
    get projectsAtom() {
      return projectsAtom;
    },
  },
}));

vi.mock("../../state/shell", () => ({
  environmentShell: {
    stateValueAtom: (id: EnvironmentId) => shellAtoms(id),
  },
}));

vi.mock("../../state/threads", () => ({
  environmentThreadShells: {
    pendingSubagentRequestsAtom: () => subagentRequestsAtom,
    get delegatedUnderParentAtom() {
      return delegatedAtom;
    },
    get hiddenThreadKeysAtom() {
      return hiddenAtom;
    },
  },
}));

vi.mock("../../state/workspace", () => ({
  workspaceConnections: {
    get environmentsAtom() {
      return envIdsAtom;
    },
  },
}));

import { installLocalThreadNotifications } from "./localThreadNotifications";

const shellAtoms = Atom.family((_id: EnvironmentId) =>
  Atom.make<{
    status: string;
    snapshot: Option.Option<{ readonly threads: ReadonlyArray<OrchestrationV2ThreadShell> }>;
  }>({
    status: "live",
    snapshot: Option.none(),
  }),
);
const envIdsAtom = Atom.make<ReadonlyArray<{ readonly environmentId: EnvironmentId }>>([]);
const projectsAtom = Atom.make<ReadonlyArray<unknown>>([]);
const subagentRequestsAtom = Atom.make(new Map());
const delegatedAtom = Atom.make<ReadonlySet<string>>(new Set<string>());
const hiddenAtom = Atom.make<ReadonlySet<string>>(new Set<string>());
const prefsAtom = Atom.make(AsyncResult.success({ threadNotificationsEnabled: true }));

const ENV_ID = "mac" as EnvironmentId;
const THREAD_ID = "thread-1" as ThreadId;
const NOW = DateTime.makeUnsafe("2026-12-14T10:00:00.000Z");

function makeThread(
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id: THREAD_ID,
    projectId: "proj-1" as ProjectId,
    title: "Deploy release",
    providerInstanceId: "codex" as never,
    modelSelection: { instanceId: "codex" as never, model: "gpt-6-luna" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: THREAD_ID,
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "mobile",
    latestRunId: "run-1" as never,
    activeRunId: null,
    status: "running",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    lastError: null,
    lastErrorClass: null,
    lastErrorCode: null,
    usageLimitResetAt: null,
    latestRunCompletedAt: null,
    latestRunStopRequested: false,
    pendingBackgroundTasks: [],
    pendingGuestMessageCount: 0,
    ...overrides,
  } as OrchestrationV2ThreadShell;
}

describe("installLocalThreadNotifications", () => {
  let registry: AtomRegistry.AtomRegistry;
  let uninstall: (() => void) | null = null;

  beforeEach(() => {
    registry = AtomRegistry.make();
    mocks.scheduleNotificationAsync.mockClear();
    mocks.runAtomCommand.mockReset();
    mocks.isAlertedThroughApns.mockReturnValue(false);
    registry.set(envIdsAtom, [{ environmentId: ENV_ID }]);
    registry.set(subagentRequestsAtom, new Map());
    registry.set(delegatedAtom, new Set<string>());
    registry.set(hiddenAtom, new Set<string>());
    registry.set(shellAtoms(ENV_ID), {
      status: "live",
      snapshot: Option.some({ threads: [makeThread()] }),
    });
  });

  afterEach(() => {
    uninstall?.();
    uninstall = null;
  });

  it.each([false, true])(
    "presents the right iOS completion for an Assistant project (%s)",
    async (isAssistant) => {
      if (isAssistant)
        registry.set(projectsAtom, [{ environmentId: ENV_ID, id: "proj-1", isAssistant }]);
      mocks.runAtomCommand.mockResolvedValue({
        _tag: "Success",
        value: {
          threadId: THREAD_ID,
          projectId: "proj-1",
          items: [
            {
              item: {
                type: "assistant_message",
                phase: "final_answer",
                text: "Built macOS and Windows installers cleanly.",
              },
            },
          ],
        },
      });
      uninstall = installLocalThreadNotifications(registry);

      registry.set(shellAtoms(ENV_ID), {
        status: "live",
        snapshot: Option.some({
          threads: [
            makeThread({
              status: "completed",
              latestRunCompletedAt: NOW,
            }),
          ],
        }),
      });

      await vi.waitFor(() => {
        expect(mocks.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
      });
      const notification = mocks.scheduleNotificationAsync.mock.calls[0]?.[0];
      if (isAssistant) expect(notification).not.toHaveProperty("content.subtitle");
      expect(notification).toMatchObject({
        content: {
          ...(isAssistant
            ? { title: "Assistant" }
            : { title: "Thread completed", subtitle: "Deploy release" }),
          body: "Built macOS and Windows installers cleanly.",
        },
      });
    },
  );

  it("enriches subagent approval alerts from the child thread's preview", async () => {
    const CHILD_ID = "child-1" as ThreadId;
    mocks.runAtomCommand.mockResolvedValue({
      _tag: "Success",
      value: {
        threadId: CHILD_ID,
        projectId: "proj-1",
        items: [
          {
            item: {
              type: "approval_request",
              prompt: "Upload build 104 to App Store Connect?",
            },
          },
        ],
      },
    });
    const parent = makeThread({ status: "waiting" });
    const child = makeThread({
      id: CHILD_ID,
      title: "Subagent",
      lineage: {
        rootThreadId: THREAD_ID,
        parentThreadId: THREAD_ID,
        relationshipToParent: "subagent",
      },
      pendingRuntimeRequest: {
        id: "req-9" as never,
        kind: "command",
        createdAt: NOW,
      } as never,
    });
    registry.set(shellAtoms(ENV_ID), {
      status: "live",
      snapshot: Option.some({ threads: [makeThread()] }),
    });
    uninstall = installLocalThreadNotifications(registry);

    registry.set(shellAtoms(ENV_ID), {
      status: "live",
      snapshot: Option.some({ threads: [parent, child] }),
    });
    registry.set(subagentRequestsAtom, new Map([[THREAD_ID, "approval"]]));

    await vi.waitFor(() => {
      expect(mocks.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    });
    expect(mocks.runAtomCommand).toHaveBeenCalledWith(
      registry,
      { label: "threadPreview" },
      { environmentId: ENV_ID, input: { threadId: CHILD_ID } },
      { reportFailure: false },
    );
    expect(mocks.scheduleNotificationAsync.mock.calls[0]?.[0]).toMatchObject({
      content: {
        title: "Approval needed",
        subtitle: "Deploy release",
        body: "Upload build 104 to App Store Connect?",
      },
    });
  });

  it("uses raw.lastError immediately on failure without waiting on preview RPC", async () => {
    uninstall = installLocalThreadNotifications(registry);
    registry.set(shellAtoms(ENV_ID), {
      status: "live",
      snapshot: Option.some({
        threads: [
          makeThread({
            status: "failed",
            lastError: "Signing certificate expired on remote Mac",
          }),
        ],
      }),
    });

    await vi.waitFor(() => {
      expect(mocks.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    });
    expect(mocks.runAtomCommand).not.toHaveBeenCalled();
    expect(mocks.scheduleNotificationAsync.mock.calls[0]?.[0]).toMatchObject({
      content: {
        title: "Thread failed",
        subtitle: "Deploy release",
        body: "Signing certificate expired on remote Mac",
      },
    });
  });
});
