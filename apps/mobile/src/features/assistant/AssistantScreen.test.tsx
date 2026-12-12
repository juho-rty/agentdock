import { act, type ReactNode, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ThreadId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { makeThreadShellFixture } from "../../test-fixtures";
import type { ThreadComposerProps } from "../threads/ThreadComposer";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";

type TestAttachment = {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  type: "file" | "image";
  fileUri: string;
};
type TestDraft = {
  text: string;
  attachments: TestAttachment[];
  context?: { version: 1; records: { kind: string; contextId: string; label: string }[] };
};
const ports = vi.hoisted(() => ({
  draft: { text: "", attachments: [] } as TestDraft,
  draftListeners: new Set<() => void>(),
  uploads: vi.fn(),
  uploadEnabled: true,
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
  model: { instanceId: "claudeAgent", model: "claude-sonnet-5-5" },
  claudeSignedIn: true,
  reply: vi.fn(),
  openChat: vi.fn(),
  attachment: vi.fn(),
  enabled: true,
  tabActive: true,
  configListeners: new Set<() => void>(),
  saved: new Map<string, string>(),
  uuid: 0,
  permission: true,
  permissionForSource: true,
  searchPending: false,
  needsApproval: false,
  focused: true,
  messages: [] as QueuedThreadMessage[],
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
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: Box }));
vi.mock("../../components/ui/AppBar", async () => ({
  AppBar: (await import("../../components/ui/SheetHeader")).SheetHeader,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ComposerSurface", () => ({
  COMPOSER_BOTTOM_GUTTER: 6,
  useComposerBottomInset: () => 20,
}));
vi.mock("../../components/ui/useBarInset", () => ({ useBarOverlap: () => 0 }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: Box,
  useKeyboardState: () => false,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "unique-" + ++ports.uuid }));
vi.mock("../../lib/composerImages", () => ({
  createPastedTextComposerAttachment: ports.attachment,
  removePersistedComposerAttachmentFile: vi.fn(),
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => ({ isTabActive: () => ports.tabActive, bottomClearance: 80 }),
}));
vi.mock("expo-sqlite/kv-store", () => ({
  SQLiteStorage: class {
    async getAllKeysAsync() {
      return [...ports.saved.keys()];
    }
    async getItemAsync(key: string) {
      return ports.saved.get(key) ?? null;
    }
    async setItemAsync(key: string, value: string) {
      ports.saved.set(key, value);
    }
    async removeItemAsync(key: string) {
      ports.saved.delete(key);
    }
  },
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
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    assistantReply: Object.assign(ports.reply, {
      permissionAtom: (id: string | null) => () => !!id && ports.permission,
    }),
    configValueAtom: () => () => ({
      assistantReplies: ports.enabled,
      assistantAttachments: ports.uploadEnabled,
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
              slug: "claude-sonnet-5-5",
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
  projectEnvironment: { openChat: ports.openChat, openScratch: {} },
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: () => new Set(["mac", "pc"]),
  readEnvironmentScope: (id: string) =>
    ports.permission && (id !== "pc" || ports.permissionForSource),
}));
vi.mock("../../state/entities", async () => {
  const { serverEnvironment } = await import("../../state/server");
  return {
    useProjects: () => [ports.project, ports.chat],
    useServerConfigs: () => {
      useSyncExternalStore(
        (listener) => {
          ports.configListeners.add(listener);
          return () => {
            ports.configListeners.delete(listener);
          };
        },
        () => String(ports.enabled) + String(ports.claudeSignedIn) + String(ports.permission),
      );
      return new Map(
        ports.envs.map((e) => [
          e.environmentId,
          (serverEnvironment.configValueAtom as unknown as () => () => unknown)()(),
        ]),
      );
    },
  };
});
vi.mock("../../state/threads", () => ({
  environmentThreadShells: {
    quietThreadShellsAtom: () => [ports.getShell("other")],
    hiddenThreadKeysAtom: () => new Set(),
    threadShellAtom:
      ({ threadId }: { threadId: string }) =>
      () =>
        ports.getShell(threadId),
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
function changeDraft(next: TestDraft) {
  ports.draft = next;
  for (const listener of ports.draftListeners) listener();
}
function addAttachment(type: "image" | "file") {
  const photo = type === "image";
  const name = photo ? "beach.jpg" : "plan.txt";
  const id = photo ? "photo" : "document";
  const attachment = {
    type,
    id,
    name,
    fileUri: "file:///" + name,
    sizeBytes: 24,
    mimeType: photo ? "image/jpeg" : "text/plain",
  };
  changeDraft({
    text:
      ports.draft.text +
      " " +
      (photo ? "!" : "") +
      "[" +
      name +
      "](t3-context://v1/" +
      type +
      "/" +
      id +
      ")",
    attachments: [...ports.draft.attachments, attachment],
    context: {
      version: 1,
      records: [
        ...(ports.draft.context?.records ?? []),
        { kind: type, contextId: id, label: name },
      ],
    },
  });
}
vi.mock("../threads/ThreadComposer", () => ({
  ThreadComposer: (props: ThreadComposerProps) => {
    expect(props.selectedThread).toBeNull();
    expect(props.draftKey).toMatch(/^assistant\//);
    expect(props.canSwitchProvider).toBe(false);
    expect(props.projectCwd).toBeNull();
    expect(props.onCaptureDraftPhoto).toBeTypeOf("function");
    expect(props.onNativePasteImages).toBeTypeOf("function");
    return (
      <>
        <input
          data-testid="assistant-input"
          value={ports.draft.text}
          onChange={(event) => props.onChangeDraftMessage(event.target.value)}
        />
        <button onClick={props.onPickDraftMedia}>Photos</button>
        <button onClick={props.onPickDraftFiles}>Files</button>
        <button
          aria-label="Send"
          disabled={!props.canOperateThread || props.interactionLocked}
          onClick={() => void props.onSendMessage(undefined, () => true)}
        />
      </>
    );
  },
}));
vi.mock("../../state/use-composer-attachment-actions", () => ({
  useComposerAttachmentActions: () => ({
    onPickDraftMedia: () => addAttachment("image"),
    onPickDraftFiles: () => addAttachment("file"),
    onCaptureDraftPhoto: vi.fn(),
    onNativePasteImages: vi.fn(),
    onNativePasteText: vi.fn(),
  }),
}));
vi.mock("../../lib/attachmentUpload", () => ({
  withAssistantUploads: async (
    id: string,
    files: TestAttachment[],
    send: (a: unknown[]) => Promise<unknown>,
  ) => {
    ports.uploads(id, files);
    return send(files.map(({ fileUri: _, ...file }) => ({ ...file, id: "pending-" + file.id })));
  },
}));
vi.mock("../../state/use-composer-drafts", () => ({
  assistantDraftKey: (id: string) => "assistant/" + id,
  getComposerDraftSnapshot: () => ports.draft,
  setComposerDraftText: (_: string, text: string) => changeDraft({ ...ports.draft, text }),
  clearComposerDraft: () => changeDraft({ text: "", attachments: [] }),
  removeComposerDraftAttachment: vi.fn(),
  useComposerDraft: () =>
    useSyncExternalStore(
      (listener) => {
        ports.draftListeners.add(listener);
        return () => {
          ports.draftListeners.delete(listener);
        };
      },
      () => ports.draft,
    ),
  attachmentContextRecord: () => ({
    kind: "file",
    contextId: "notes",
    label: "AgentDock.txt",
    attachmentId: "notes",
    version: 1,
  }),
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

import { AssistantScreen, AssistantWorkspaceScreen } from "./AssistantScreen";
import { removeAssistantConversation } from "./assistantHistory";

const response = (action: string, answer = "", subject = "") => ({
  _tag: "Success",
  value: { action, answer, subject },
});

async function setup(contextual = false, restore = false) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  ports.messages = [];
  ports.draft = { text: "", attachments: [] };
  ports.uploadEnabled = true;
  ports.uploads.mockReset();
  if (!restore) for (const id of ports.saved.keys()) removeAssistantConversation(id);
  ports.terms = [];
  ports.permission = true;
  ports.permissionForSource = true;
  ports.searchPending = false;
  ports.needsApproval = false;
  ports.focused = true;
  ports.open.mockReset();
  ports.reply.mockReset().mockResolvedValue(response("answer", "Fixture answer"));
  ports.enabled = true;
  ports.tabActive = true;
  ports.openChat.mockReset();
  ports.attachment.mockReset().mockResolvedValue({
    id: "notes",
    type: "file",
    name: "AgentDock.txt",
    fileUri: "file:///notes",
    sizeBytes: 12,
    mimeType: "text/plain",
  });
  ports.claudeSignedIn = true;
  ports.getShell = (threadId: string) =>
    makeThreadShellFixture({
      environmentId: EnvironmentId.make(threadId === "other" ? "pc" : "mac"),
      id: ThreadId.make(threadId),
      projectId: ProjectId.make("app"),
      title: threadId === "other" ? "Atlas notes" : "Assistant thread",
      hasPendingApprovals: threadId === "other" && ports.needsApproval,
      runtimeMode: "approval-required",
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
  const refresh = async () =>
    act(async () => {
      for (const listener of ports.configListeners) listener();
      root.render(
        contextual ? (
          <AssistantScreen
            route={{
              params: {
                source: {
                  environmentId: EnvironmentId.make("pc"),
                  threadId: ThreadId.make("other"),
                },
              },
            }}
          />
        ) : (
          <AssistantWorkspaceScreen />
        ),
      );
    });
  await refresh();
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

it("keeps ordinary exchanges exclusively in the Assistant across remounts with no mode picker or extra instructions", async () => {
  {
    using app = await setup();
    expect(app.container.textContent).not.toMatch(
      /Claude Sonnet|Laptop|Acme|Auto|Agent|Chat|Project|Computer|Model/,
    );
    app.type("How do I get started?");
    await app.tap("Send", true);
    expect(ports.reply).toHaveBeenCalledTimes(1);
    expect(ports.reply).toHaveBeenCalledWith({
      environmentId: "mac",
      input: { ...ports.model, request: "How do I get started?", history: [], sources: [] },
    });
    expect(app.container.textContent).toContain("Fixture answer");
    app.type("Say it again");
    await app.tap("Send");
    expect(ports.reply.mock.calls.at(-1)?.[0].input.history).toEqual([
      { role: "user", text: "How do I get started?" },
      { role: "assistant", text: "Fixture answer" },
    ]);
    expect(ports.messages).toEqual([]);
    expect(ports.openChat).not.toHaveBeenCalled();
    expect(ports.saved.size).toBe(1);
    expect(JSON.stringify([...ports.saved.values()])).not.toMatch(
      /instructions|AGENTDOCK_|"action"/,
    );
    await app.tap("New conversation");
    expect(app.container.textContent).not.toContain("Fixture answer");
  }
  using reopened = await setup(false, true);
  expect(reopened.container.textContent).toContain("How do I get started?");
  expect(reopened.container.textContent).toContain("Say it again");
  expect(ports.reply).not.toHaveBeenCalled();
});

it.each([
  ["agent", "Start task", "app", "Open Agent task"],
  ["chat", "Start chat", "chats", "Open chat"],
])(
  "only creates one %s thread after confirmation and sends just the current request",
  async (action, start, project, link) => {
    using app = await setup();
    app.type("Keep this between us.");
    await app.tap("Send");
    ports.reply.mockResolvedValue(response(action, "Leaked result", "unsafe text"));
    app.type("Acme request");
    await app.tap("Send");
    expect(app.container.textContent).toContain("Review and send");
    expect(app.container.textContent).not.toMatch(/Leaked|unsafe|Keep this/);
    expect(ports.messages).toHaveLength(0);
    await app.tap("Edit");
    expect(ports.messages).toHaveLength(0);
    await app.tap("Send");
    await app.tap(start, true);
    expect(ports.messages).toHaveLength(1);
    expect(ports.messages[0]).toMatchObject({
      text: "Acme request",
      creation: { projectId: project },
      modelSelection: ports.model,
      attachments: [],
      runtimeMode: "approval-required",
    });
    expect(ports.attachment).not.toHaveBeenCalled();
    await app.tap(link);
    expect(ports.open).toHaveBeenCalledWith({
      name: "Thread",
      params: { environmentId: "mac", threadId: "assistant-0" },
    });
    ports.reply.mockResolvedValue(response("answer", "Private again"));
    app.type("Thanks");
    await app.tap("Send");
    expect(ports.messages).toHaveLength(1);
    expect(app.container.textContent).toContain("Private again");
  },
);

it("includes previous private messages only on opt-in, in a separately previewed attachment", async () => {
  using app = await setup();
  app.type("Our project needs dark mode");
  await app.tap("Send");
  ports.reply.mockResolvedValue(response("agent"));
  app.type("Do it in Acme");
  await app.tap("Send");
  await app.tap("Include recent Assistant messages");
  expect(app.container.textContent).toContain("Our project needs dark mode");
  await app.tap("Start task");
  expect(ports.attachment.mock.calls[0]?.[0].text).toContain("Our project needs dark mode");
  const message = ports.messages[0]!;
  expect(message.text).not.toMatch(/dark mode|Fixture answer|AGENTDOCK_|instructions/);
  expect(message.attachments).toHaveLength(1);
  expect(message.context?.records).toHaveLength(1);
});

it("previews references before Sonnet, without creating threads or saving raw excerpts in local messages", async () => {
  using app = await setup(true);
  app.type("Summarize these");
  await app.tap("Send");
  expect(ports.preview).toHaveBeenCalledTimes(1);
  expect(ports.reply).not.toHaveBeenCalled();
  expect(app.container.textContent).toContain("Blue plan");
  await app.tap("Send", true);
  expect(ports.reply).toHaveBeenCalledTimes(1);
  expect(ports.reply.mock.calls[0]?.[0].input.sources).toEqual([
    {
      title: "Atlas notes",
      waitingFor: null,
      messages: [{ role: "assistant", text: "Blue plan" }],
    },
  ]);
  expect(JSON.stringify([...ports.saved.values()])).not.toContain("Blue plan");
  expect(ports.messages).toEqual([]);
  await app.tap("Atlas notes");
  expect(ports.open).toHaveBeenCalledWith({
    name: "Thread",
    params: { environmentId: "pc", threadId: "other" },
  });
});

it("only searches after Send and rechecks source access before copying a result", async () => {
  using app = await setup();
  ports.reply.mockResolvedValue(response("agent_search", "", "Atlas"));
  app.type("Use Atlas to fix Acme");
  expect(ports.terms).toEqual([]);
  await app.tap("Send");
  expect(ports.terms).toContain("atlas");
  expect(app.container.textContent).toContain("Blue plan");
  ports.permissionForSource = false;
  await app.tap("Start task");
  expect(ports.attachment).not.toHaveBeenCalled();
  expect(ports.messages).toEqual([]);
  expect(app.container.textContent).toContain("could not be read");
});

it("does not silently fall back to an ordinary Chat, an old server or another model", async () => {
  using app = await setup();
  app.type("Draft");
  const button = () => app.container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
  for (const change of [{ enabled: false }, { enabled: true, claudeSignedIn: false }]) {
    Object.assign(ports, change);
    await app.refresh();
    expect(button().disabled, JSON.stringify(change)).toBe(true);
  }
  ports.claudeSignedIn = true;
  ports.permission = false;
  await app.refresh();
  expect(button().disabled).toBe(true);
  ports.permission = true;
  await app.refresh();
  ports.reply.mockResolvedValue({ _tag: "Failure", error: "hidden internal details" });
  await app.tap("Send");
  expect(app.container.textContent).not.toContain("hidden internal details");
  expect(app.container.querySelector("input")?.value).toBe("Draft");
  expect(ports.messages).toEqual([]);
  expect(ports.openChat).not.toHaveBeenCalled();
});

it("cannot send from a hidden workspace tab or after permissions change during review", async () => {
  using app = await setup();
  ports.reply.mockResolvedValue(response("agent"));
  app.type("Fix Acme");
  ports.tabActive = false;
  await app.tap("Send");
  expect(ports.reply).not.toHaveBeenCalled();
  ports.tabActive = true;
  await app.tap("Send");
  ports.permission = false;
  await app.tap("Start task");
  expect(ports.messages).toEqual([]);
});

it("sends a photo and document on submission, storing only their names with the clean request", async () => {
  using app = await setup();
  app.type("Compare these");
  await app.tap("Photos");
  await app.tap("Files");
  expect(ports.uploads).not.toHaveBeenCalled();
  await app.tap("Send", true);
  expect(ports.uploads).toHaveBeenCalledTimes(1);
  expect(ports.reply).toHaveBeenCalledWith({
    environmentId: "mac",
    input: {
      ...ports.model,
      request: "Compare these",
      history: [],
      sources: [],
      attachments: [
        {
          type: "image",
          id: "pending-photo",
          name: "beach.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 24,
        },
        {
          type: "file",
          id: "pending-document",
          name: "plan.txt",
          mimeType: "text/plain",
          sizeBytes: 24,
        },
      ],
    },
  });
  expect(ports.draft.attachments).toHaveLength(0);
  expect(ports.messages).toEqual([]);
  expect(app.container.textContent).toContain("beach.jpg");
  expect(app.container.textContent).toContain("plan.txt");
  expect(JSON.stringify([...ports.saved.values()])).not.toMatch(/t3-context|pending-|file:\/\//);
});

it("keeps an attachment-only draft on an old server or a failure and can retry it", async () => {
  using app = await setup();
  await app.tap("Files");
  ports.uploadEnabled = false;
  await app.tap("Send");
  expect(ports.uploads).not.toHaveBeenCalled();
  expect(ports.reply).not.toHaveBeenCalled();
  expect(ports.draft.attachments).toHaveLength(1);
  ports.uploadEnabled = true;
  ports.reply.mockRejectedValueOnce(new Error("not for display"));
  await app.tap("Send");
  expect(ports.draft.attachments).toHaveLength(1);
  expect(app.container.textContent).not.toContain("not for display");
  await app.tap("Send");
  expect(ports.reply.mock.calls.at(-1)?.[0].input.request).toBe("");
  expect(ports.draft.attachments).toHaveLength(0);
  expect(ports.messages).toEqual([]);
});

it("copies original attachments into the outbox only on a confirmed handoff", async () => {
  using app = await setup();
  ports.reply.mockResolvedValue(response("agent"));
  app.type("Fix Acme");
  await app.tap("Photos");
  await app.tap("Send");
  expect(app.container.textContent).toContain("beach.jpg");
  expect(app.container.textContent).not.toMatch(/t3-context|Claude|Laptop|Choose|Select/);
  expect(ports.messages).toEqual([]);
  await app.tap("Edit");
  expect(ports.draft.attachments).toHaveLength(1);
  await app.tap("Send");
  await app.tap("Start task");
  expect(ports.messages).toHaveLength(1);
  expect(ports.messages[0]?.attachments[0]).toMatchObject({
    id: "photo",
    fileUri: "file:///beach.jpg",
  });
  expect(ports.messages[0]?.context?.records).toHaveLength(1);
  expect(ports.draft.attachments).toHaveLength(0);
});
