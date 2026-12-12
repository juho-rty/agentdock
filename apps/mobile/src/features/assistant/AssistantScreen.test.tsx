import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import { expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ThreadId,
  ProviderInstanceId,
  RunId,
} from "@t3tools/contracts";
import { makeThreadShellFixture } from "../../test-fixtures";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import type { AssistantSession } from "../../persistence/mobile-preferences";

const ports = vi.hoisted(() => ({
  project: { id: "app", title: "Acme", workspaceRoot: "/home/user/app", environmentId: "mac" },
  chat: {
    id: "chats",
    title: "Chats",
    workspaceRoot: "/home/user/chats",
    environmentId: "mac",
    isChat: true,
  },
  envs: [
    {
      environmentId: "mac",
      environmentLabel: "Laptop",
      isEnabled: true,
      connectionState: "connected",
    },
    { environmentId: "pc", environmentLabel: "PC", isEnabled: true, connectionState: "connected" },
  ],
  model: { instanceId: "claudeAgent", model: "claude-fixture" },
  claudeSignedIn: true,
  reply: "Fixture answer",
  permission: true,
  permissionForSource: true,
  searchPending: false,
  needsApproval: false,
  focused: true,
  messages: [] as QueuedThreadMessage[],
  sessions: [] as AssistantSession[],
  terms: [] as string[],
  preview: vi.fn(),
  open: vi.fn(),
  getShell: (threadId: string): ReturnType<typeof makeThreadShellFixture> | null => {
    void threadId;
    return null;
  },
}));

type ButtonProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  label?: string;
  disabled?: boolean;
  onPress: () => void;
};
function Action(props: ButtonProps) {
  return (
    <button aria-label={props.accessibilityLabel} disabled={props.disabled} onClick={props.onPress}>
      {props.label ?? props.children}
    </button>
  );
}
function Box({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}
vi.mock("react-native", () => ({
  Pressable: Action,
  ScrollView: Box,
  View: Box,
  Keyboard: { dismiss: () => {} },
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: ({
    data,
    renderItem,
    keyExtractor,
  }: {
    data: unknown[];
    renderItem: (input: { item: unknown }) => ReactNode;
    keyExtractor: (item: unknown) => string;
  }) => (
    <>
      {data.map((item) => (
        <div key={keyExtractor(item)}>{renderItem({ item })}</div>
      ))}
    </>
  ),
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: Box }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  AppTextInput: ({
    value,
    onChangeText,
    testID,
  }: {
    value: string;
    onChangeText: (value: string) => void;
    testID: string;
  }) => (
    <input
      data-testid={testID}
      value={value}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: Action }));
vi.mock("../../components/ui/KeyboardSheetBody", () => ({ KeyboardSheetBody: Box }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: Box }));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    onSelect,
  }: {
    options: { label: string; value: string }[];
    onSelect: (value: string) => void;
  }) => (
    <>
      {options.map((option) => (
        <Action key={option.value} label={option.label} onPress={() => onSelect(option.value)} />
      ))}
    </>
  ),
}));
vi.mock("../../components/ui/SheetHeader", () => ({
  SheetHeader: ({
    title,
    actions,
    confirm,
  }: {
    title: string;
    actions: ButtonProps[];
    confirm?: ButtonProps;
  }) => (
    <header>
      {title}
      {actions.map((action) => (
        <Action key={action.accessibilityLabel} {...action} />
      ))}
      {confirm ? <Action {...confirm} /> : null}
    </header>
  ),
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: { markdown: string }) => <p>{markdown}</p>,
}));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: () => true }));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: {} }),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ isFocused: () => ports.focused }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => ports.open,
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (value: () => unknown, select?: (v: unknown) => unknown) =>
    select ? select(value()) : value(),
  useAtomSet:
    () =>
    (update: {
      transform: (v: { assistantHistory: AssistantSession[] }) => {
        assistantHistory: AssistantSession[];
      };
    }) => {
      ports.sessions = update.transform({ assistantHistory: ports.sessions }).assistantHistory;
    },
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: () => AsyncResult.success({ assistantHistory: ports.sessions }),
  updateMobilePreferencesAtom: {},
}));
vi.mock("../../persistence/mobile-preferences", () => ({ ASSISTANT_HISTORY_LIMIT: 20 }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    configValueAtom: () => () => ({
      settings: DEFAULT_SERVER_SETTINGS,
      providers: [
        {
          instanceId: "codex",
          driver: "codex",
          enabled: true,
          installed: true,
          auth: { status: "authenticated" },
          models: [
            {
              slug: "fixture",
              name: "Fixture",
              isDefault: true,
              isCustom: false,
              capabilities: null,
            },
          ],
        },
        {
          instanceId: "claudeAgent",
          driver: "claudeAgent",
          enabled: true,
          installed: true,
          auth: { status: ports.claudeSignedIn ? "authenticated" : "unauthenticated" },
          models: [
            {
              slug: "claude-fixture",
              name: "Claude Fixture",
              isDefault: true,
              isCustom: false,
              capabilities: null,
            },
          ],
        },
      ],
    }),
  },
}));
vi.mock("../../lib/commandMetadata", () => ({
  makeTurnCommandMetadata: () => ({
    threadId: "assistant-" + ports.messages.length,
    messageId: "message-" + ports.messages.length,
    commandId: "command-" + ports.messages.length,
    createdAt: "2026-12-01T12:00:00.000Z",
  }),
}));
vi.mock("../../state/workspace", () => ({
  useWorkspaceEnvironments: () => ports.envs,
  workspaceConnections: { environmentsAtom: () => ports.envs },
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: { get: (atom: () => unknown) => atom() },
}));
vi.mock("../../state/projects", () => ({
  environmentProjects: {
    projectAtom:
      ({ projectId }: { projectId: string }) =>
      () =>
        projectId === "app" ? ports.project : ports.chat,
  },
  projectEnvironment: { openChat: {}, openScratch: {} },
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: () => new Set(["mac", "pc"]),
  readEnvironmentScope: (id: string) =>
    ports.permission && (id !== "pc" || ports.permissionForSource),
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [ports.project, ports.chat],
  useServerConfigs: () => new Map(),
  useThreadShell: ({ threadId }: { threadId: string }) => ports.getShell(threadId),
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: {
    quietThreadShellsAtom: () => [
      ports.getShell("other"),
      ...ports.sessions.map((session) => ports.getShell(session.threadId)),
    ],
    hiddenThreadKeysAtom: () => new Set(),
    threadShellAtom:
      ({ threadId }: { threadId: string }) =>
      () =>
        ports.getShell(threadId),
  },
  useEnvironmentThread: (_environmentId: string, threadId: string) => {
    const rows = ports.messages
      .filter((m) => m.threadId === threadId)
      .flatMap((m) => {
        const runId = "run-" + m.messageId;
        const base = { sourceThreadId: m.threadId, visibility: "local" };
        return [
          {
            ...base,
            item: {
              type: "user_message",
              text: m.text,
              createdBy: "user",
              messageId: m.messageId,
              runId,
            },
          },
          {
            ...base,
            item: {
              type: "assistant_message",
              messageId: "reply-" + m.messageId,
              status: "completed",
              runId,
              text:
                m.messageId === ports.messages.at(-1)?.messageId ? ports.reply : "Fixture answer",
              phase: "final_answer",
              streaming: false,
            },
          },
        ];
      });
    return { status: "live", error: Option.none(), data: Option.some({ visibleTurnItems: rows }) };
  },
}));
vi.mock("../../state/queries", () => ({
  useThreadSearch: (_: unknown, query: string) => {
    if (query) ports.terms.push(query);
    return { isPending: ports.searchPending && !!query, failed: false, query, matches: [] };
  },
}));
vi.mock("../archive/useArchivedThreadSnapshots", () => ({
  useArchivedThreadSnapshots: () => ({ snapshots: [], isLoading: false }),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ isPending: false, data: { isRepo: true, refName: "main" } }),
}));
vi.mock("../../state/vcs", () => ({ vcsEnvironment: { status: () => null } }));
vi.mock("../../state/orchestration", () => ({
  orchestrationEnvironment: { threadPreview: ports.preview },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: (value: unknown) => value }));
vi.mock("../../state/use-composer-drafts", () => ({ useStickyComposerModelSelection: () => null }));
vi.mock("../../state/use-thread-outbox", () => ({ useThreadOutboxMessages: () => ({}) }));
vi.mock("../../state/thread-composer-error", () => ({ threadComposerErrorsAtom: () => ({}) }));
vi.mock("../../state/pending-thread-creation", () => ({
  pendingThreadCreationOutcomesAtom: () => ({}),
  selectThreadCreationDetail: ({ threadRef }: { threadRef: unknown }) => ({ detailRef: threadRef }),
}));
vi.mock("../../state/thread-outbox", () => ({
  enqueueThreadOutboxMessage: async (message: QueuedThreadMessage) => {
    ports.messages.push(message);
  },
}));
vi.mock("../threads/use-new-task-project-defaults", () => ({
  useNewTaskProjectDefaults: () => ({
    defaultWorkspaceModeSettled: true,
    defaultWorkspaceMode: "local",
    projectSettings: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultModelSelection: { instanceId: "codex", model: "fixture" },
      },
    },
  }),
}));

import { AssistantScreen } from "./AssistantScreen";

function setup() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  ports.messages = [];
  ports.sessions = [];
  ports.terms = [];
  ports.permission = true;
  ports.permissionForSource = true;
  ports.searchPending = false;
  ports.needsApproval = false;
  ports.focused = true;
  ports.open.mockReset();
  ports.reply = "Fixture answer";
  ports.claudeSignedIn = true;
  ports.getShell = (threadId: string) =>
    makeThreadShellFixture({
      environmentId: EnvironmentId.make(threadId === "other" ? "pc" : "mac"),
      id: ThreadId.make(threadId),
      projectId: ProjectId.make(
        ports.sessions.find((s) => s.threadId === threadId)?.projectId ?? "app",
      ),
      title: threadId === "other" ? "Atlas notes" : "Assistant thread",
      hasPendingApprovals: threadId === "other" && ports.needsApproval,
      runtimeMode: "approval-required",
      latestRun: {
        runId: RunId.make("run-" + ports.messages.at(-1)?.messageId),
        status: "completed",
        requestedAt: null,
        startedAt: null,
        completedAt: null,
        assistantMessageId: null,
      },
      modelSelection: {
        ...ports.model,
        instanceId: ProviderInstanceId.make(ports.model.instanceId),
      },
    });
  ports.preview
    .mockReset()
    .mockImplementation(async ({ input }: { input: { threadId: string } }) => ({
      _tag: "Success",
      value: {
        threadId: input.threadId,
        projectId: ports.getShell(input.threadId)?.projectId,
        items: [
          {
            sourceThreadId: input.threadId,
            visibility: "local",
            item: {
              type: "assistant_message",
              text: "Blue plan",
              messageId: "answer",
              streaming: false,
            },
          },
        ],
      },
    }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const refresh = () => act(() => root.render(<AssistantScreen route={{ params: {} }} />));
  refresh();
  function type(value: string) {
    const field = container.querySelector('input[data-testid="assistant-input"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  async function tap(label: string, twice = false) {
    const button = Array.from(container.querySelectorAll("button")).find(
      (el) => el.getAttribute("aria-label") === label || el.textContent === label,
    );
    expect(button, container.textContent ?? "").toBeDefined();
    expect(button!.disabled).toBe(false);
    await act(async () => {
      button!.click();
      if (twice) button!.click();
    });
  }
  return {
    type,
    refresh,
    tap,
    container,
    [Symbol.dispose]() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

it("answers in a live Chat, continues there and moves work to a distinct, reviewed Agent thread", async () => {
  using app = setup();
  app.type("How do I get started?");
  await app.tap("Send");
  expect(ports.messages[0]?.creation?.projectId).toBe("chats");
  expect(app.container.textContent).toContain("Fixture answer");
  app.type("Can you say that again?");
  await app.tap("Send");
  expect(ports.messages[1]?.threadId, app.container.textContent ?? "").toBe(
    ports.messages[0]?.threadId,
  );
  expect(ports.messages[1]?.creation).toBeUndefined();
  ports.reply = "AGENTDOCK_AGENT";
  app.type("Take a look inside Acme for me");
  await app.tap("Send");
  expect(ports.messages).toHaveLength(3);
  expect(ports.messages[2]?.threadId).toBe(ports.messages[0]?.threadId);
  expect(app.container.textContent).toContain("Review and send");
  expect(app.container.textContent).toContain("Blue plan");
  ports.reply = "Done";
  await app.tap("Send", true);
  expect(ports.messages).toHaveLength(4);
  expect(ports.messages[3]?.threadId).not.toBe(ports.messages[0]?.threadId);
  expect(ports.messages[3]?.creation?.projectId).toBe("app");
  expect(ports.sessions.map((s) => s.mode)).toEqual(["agent", "chat"]);
  for (const msg of ports.messages) expect(msg.modelSelection).toEqual(ports.model);
  expect(ports.messages[3]?.text).not.toContain("AGENTDOCK_AGENT");
  await app.tap("Open thread");
  expect(ports.open).toHaveBeenCalledWith({
    name: "Thread",
    params: { threadId: ports.messages[3]?.threadId, environmentId: "mac" },
  });
});

it("only submits to Claude after Send, then requires permission to reference another computer", async () => {
  using app = setup();
  ports.reply = "AGENTDOCK_SEARCH Atlas";
  app.type("지난 Atlas 대화 요약해줘");
  expect(ports.terms).toEqual([]);
  expect(ports.messages).toHaveLength(0);
  await app.tap("Send");
  expect(ports.terms).toContain("atlas");
  expect(ports.messages).toHaveLength(1);
  expect(ports.messages[0]?.text).not.toContain("Blue plan");
  expect(app.container.textContent).toContain("Blue plan");
  ports.permission = false;
  await app.tap("Send");
  expect(ports.messages).toHaveLength(1);
  expect(app.container.textContent).toContain("permissions");
  ports.permission = true;
  ports.reply = "Here is the plan";
  await app.tap("Send");
  expect(ports.messages).toHaveLength(2);
  expect(ports.messages[1]?.text).toContain("t3-thread://v2/pc/other");
  expect(ports.messages[1]?.threadId).toBe(ports.messages[0]?.threadId);
  expect(ports.messages[1]?.threadId).not.toBe("other");
  expect(app.container.textContent).toContain("Here is the plan");
  await app.tap("Atlas notes");
  expect(ports.open).toHaveBeenCalledWith({
    name: "Thread",
    params: { environmentId: "pc", threadId: "other" },
  });
});

it("keeps a manual Chat on Claude and ignores an unsolicited control string", async () => {
  using app = setup();
  ports.reply = "AGENTDOCK_AGENT";
  await app.tap("Chat");
  app.type("Edit the repo");
  await app.tap("Send");
  expect(ports.messages[0]?.creation?.projectId).toBe("chats");
  expect(ports.messages[0]?.text).toBe("Edit the repo");
  expect(ports.messages[0]?.modelSelection).toEqual(ports.model);
  expect(app.container.textContent).not.toContain("Review and send");
});

it("never uses another provider if Claude cannot run", async () => {
  using app = setup();
  ports.claudeSignedIn = false;
  app.type("안녕");
  await app.tap("Send");
  expect(ports.messages).toHaveLength(0);
  expect(app.container.textContent).toContain("Claude is unavailable");
  expect(app.container.querySelector("input")?.value).toBe("안녕");
  ports.claudeSignedIn = true;
  await app.tap("Agent");
  await app.tap("Send");
  expect(app.container.textContent).toContain("Review and send");
  ports.claudeSignedIn = false;
  await app.tap("Send");
  expect(ports.messages).toHaveLength(0);
});

it("lists pending requests locally, then copies their approval state only after review", async () => {
  using app = setup();
  ports.needsApproval = true;
  await app.tap("Needs my attention");
  expect(app.container.textContent).toContain("Atlas notes");
  expect(app.container.textContent).toContain("Needs approval");
  expect(ports.preview).not.toHaveBeenCalled();
  expect(ports.messages).toHaveLength(0);
  await app.tap("Summarize requests");
  await app.tap("Send");
  expect(app.container.textContent).toContain("Needs approval");
  expect(ports.messages).toHaveLength(0);
  await app.tap("Send", true);
  expect(ports.messages).toHaveLength(1);
  expect(ports.messages[0]?.text).toContain('"waitingFor":"approval"');
});

it("lets a user continue without an unmatched reference, without sending or consulting other threads first", async () => {
  using app = setup();
  ports.reply = "AGENTDOCK_SEARCH 호박마차";
  app.type("지난 호박마차 대화 찾아줘");
  await app.tap("Send");
  expect(ports.messages).toHaveLength(1);
  await app.tap("Continue without references");
  await app.tap("Send");
  expect(ports.preview).not.toHaveBeenCalled();
  expect(ports.messages[1]?.text).toBe("지난 호박마차 대화 찾아줘");
});

it("waits for delayed search results and does not share an excerpt when only its source loses access", async () => {
  using app = setup();
  ports.reply = "AGENTDOCK_SEARCH Atlas";
  ports.searchPending = true;
  app.type("지난 Atlas 대화 요약해줘");
  await app.tap("Send", true);
  expect(ports.preview).not.toHaveBeenCalled();
  expect(ports.messages).toHaveLength(1);
  ports.searchPending = false;
  await act(async () => {
    app.refresh();
  });
  expect(ports.preview).toHaveBeenCalledTimes(1);
  expect(app.container.textContent).toContain("Review and send");
  ports.permissionForSource = false;
  await app.tap("Send");
  expect(ports.messages).toHaveLength(1);
  expect(app.container.textContent).toContain("could not be read");
  await app.tap("Edit");
  await app.tap("Remove");
  await app.tap("Send");
  expect(ports.messages[1]?.text).toBe("지난 Atlas 대화 요약해줘");
});

it("does not open a review when Claude replies while the assistant is no longer focused", async () => {
  using app = setup();
  app.type("A summer greeting please");
  await app.tap("Send", true);
  expect(ports.messages).toHaveLength(1);
  ports.focused = false;
  ports.reply = "AGENTDOCK_AGENT";
  await act(async () => {
    app.refresh();
  });
  expect(ports.messages).toHaveLength(1);
  expect(app.container.textContent).not.toContain("Review and send");
});

it("preserves the next draft and lets the user explicitly reopen Claude's proposal after clearing it", async () => {
  using app = setup();
  app.type("Fix the project");
  await app.tap("Send");
  app.type("Different idea");
  ports.reply = "AGENTDOCK_AGENT";
  await act(async () => {
    app.refresh();
  });
  expect(app.container.querySelector("input")?.value).toBe("Different idea");
  expect(app.container.textContent).not.toContain("Review and send");
  app.type("");
  await app.tap("Review Agent task");
  expect(app.container.textContent).toContain("Review and send");
  expect(app.container.textContent).toContain("Fix the project");
  expect(ports.messages).toHaveLength(1);
});

it("lets the user replace an automatic Agent proposal with a Chat follow-up without starting work", async () => {
  using app = setup();
  ports.reply = "AGENTDOCK_AGENT";
  app.type("Add search to Acme");
  await app.tap("Send");
  expect(app.container.textContent).toContain("Review and send");
  expect(ports.preview).not.toHaveBeenCalled();
  expect(ports.messages).toHaveLength(1);
  await app.tap("Edit");
  expect(app.container.querySelector("input")?.value).toBe("Add search to Acme");
  await app.tap("Chat");
  ports.reply = "Here is an explanation";
  await app.tap("Send");
  expect(ports.messages[1]?.threadId).toBe(ports.messages[0]?.threadId);
  expect(ports.messages[1]?.text).toBe("Add search to Acme");
});
