import { act, type ReactNode, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import {
  AssistantReplyError,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ThreadId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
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
  lab: { id: "lab", title: "Atlas Lab", workspaceRoot: "/home/user/lab", environmentId: "pc" },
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
  model: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
  // The project's default model, which a handoff starts on unless the person picks another.
  taskModel: { instanceId: "codex", model: "fixture" },
  opusServer: true,
  mailServer: true,
  claudeSignedIn: true,
  reply: vi.fn(),
  sendMail: vi.fn(),
  openChat: vi.fn(),
  attachment: vi.fn(),
  enabled: true,
  tabActive: true,
  configListeners: new Set<() => void>(),
  saved: new Map<string, string>(),
  uuid: 0,
  permission: true,
  permissionForSource: true,
  sessionAnswered: true,
  configless: new Set<string>(),
  searchPending: false,
  needsApproval: false,
  focused: true,
  messages: [] as QueuedThreadMessage[],
  terms: [] as string[],
  preview: vi.fn(),
  open: vi.fn(),
  cleanup: vi.fn(),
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
  Platform: { OS: "ios" },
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
vi.mock("./AssistantAvatar", () => ({ AssistantAvatar: () => null }));
vi.mock("../../components/LaunchIconTransition", () => ({ LaunchIconTarget: Box }));
// The native menu, with each action as a button named by its title and subtitle; a grouped
// menu (the model menu) shows the actions of its groups.
type TestMenuAction = {
  id: string;
  title: string;
  subtitle?: string;
  state?: string;
  subactions?: TestMenuAction[];
};
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: {
    children: ReactNode;
    actions: TestMenuAction[];
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) => (
    <div>
      {props.children}
      {props.actions
        .flatMap((action) => action.subactions ?? [action])
        .map((action) => (
          <button
            key={action.id}
            aria-label={
              action.subtitle
                ? "Move to " + action.title + " on " + action.subtitle
                : "Use " + action.title
            }
            aria-pressed={action.state === "on"}
            onClick={() => props.onPressAction({ nativeEvent: { event: action.id } })}
          />
        ))}
    </div>
  ),
}));
vi.mock("expo-glass-effect", () => ({ GlassView: Box }));
vi.mock("../../native/native-glass", () => ({ NATIVE_LIQUID_GLASS_SUPPORTED: true }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light", themeVariables: {} }),
}));
// A control a menu opens from only shows its choice; one with onPress is a button.
vi.mock("../../components/ComposerToolbar", () => ({
  ComposerInlineControl: ({
    onPress,
    ...props
  }: Omit<ButtonProps, "onPress"> & { onPress?: () => void; suffix?: ReactNode }) =>
    onPress ? (
      <Action {...props} onPress={onPress} />
    ) : (
      <span>
        {props.label}
        {props.suffix}
      </span>
    ),
}));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  ProviderInstanceIcon: () => null,
  providerInstanceNameLabel: () => null,
}));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: Action }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: Box }));
vi.mock("../../components/ui/AppBar", async () => ({
  AppBar: (await import("../../components/ui/SheetHeader")).SheetHeader,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ComposerSurface", () => ({
  COMPOSER_BOTTOM_GUTTER: 6,
  ComposerSurface: Box,
  useComposerBottomInset: () => 20,
  useComposerChrome: () => ({ borderRadius: 27 }),
}));
vi.mock("../../components/ui/useBarInset", () => ({ useBarOverlap: () => 0 }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: Box,
  KeyboardController: { dismiss: async () => {} },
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
vi.mock("../../components/ui/Sheet", () => ({
  Sheet: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={title}>{children}</section>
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
vi.mock("../threads/thread-work-log", () => ({
  ShimmeringWorkContent: ({ label }: { label: string }) => <span>{label}</span>,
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
    assistantSendMail: ports.sendMail,
    configValueAtom: () => () => ({
      assistantReplies: ports.enabled,
      assistantOpus: ports.opusServer,
      assistantMail: ports.mailServer,
      assistantAttachments: ports.uploadEnabled,
      assistantProjects: true,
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
              slug: "claude-opus-5-5",
              name: "Claude Opus Fixture",
              isDefault: true,
              isCustom: false,
              capabilities: null,
            },
            {
              slug: "claude-sonnet-5-5",
              name: "Claude Sonnet Fixture",
              isDefault: false,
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
  useWorkspaceEnvironments: () =>
    useSyncExternalStore(
      (listener) => {
        ports.configListeners.add(listener);
        return () => {
          ports.configListeners.delete(listener);
        };
      },
      () => ports.envs,
    ),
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
        projectId === "app" ? ports.project : projectId === "lab" ? ports.lab : ports.chat,
  },
  projectEnvironment: { openChat: ports.openChat, openScratch: {} },
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: () => new Set(["mac", "pc"]),
  useEnvironmentSessionAnswered: () => ports.sessionAnswered,
  readEnvironmentScope: (id: string) =>
    ports.permission && (id !== "pc" || ports.permissionForSource),
}));
vi.mock("../../state/entities", async () => {
  const { serverEnvironment } = await import("../../state/server");
  const config = () => (serverEnvironment.configValueAtom as unknown as () => () => unknown)()();
  return {
    useEnvironmentServerConfig: (id: string | null) => (id ? config() : null),
    useProjects: () => [ports.project, ports.chat, ports.lab],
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
        ports.envs
          .filter((e) => !ports.configless.has(e.environmentId))
          .map((e) => [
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
          readOnly={props.interactionLocked}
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
  clearComposerDraftContent: () => changeDraft({ text: "", attachments: [] }),
  mergeComposerDraftContent: async (_: string, content: TestDraft) =>
    changeDraft({
      text: [ports.draft.text, content.text].filter(Boolean).join("\n\n"),
      attachments: [...ports.draft.attachments, ...content.attachments],
      ...(content.context ? { context: content.context } : {}),
    }),
  scheduleUnusedComposerAttachmentCleanup: ports.cleanup,
  useStickyComposerModelSelection: () => null,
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

const response = (action: string, answer = "", subject = "", project?: string) => ({
  _tag: "Success",
  value: { action, answer, subject, ...(project ? { project } : {}) },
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
  ports.sessionAnswered = true;
  ports.configless.clear();
  ports.searchPending = false;
  ports.needsApproval = false;
  ports.focused = true;
  ports.open.mockReset();
  ports.cleanup.mockReset();
  ports.reply.mockReset().mockResolvedValue(response("answer", "Fixture answer"));
  ports.sendMail.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { url: "https://mail.google.com/mail/u/0/#sent/1" },
  });
  ports.enabled = true;
  ports.opusServer = true;
  ports.mailServer = true;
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
  function fill(testId: string, value: string) {
    const field = container.querySelector('input[data-testid="' + testId + '"]')!;
    expect(field, testId).not.toBeNull();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  return {
    type,
    fill,
    refresh,
    tap,
    container,
    [Symbol.dispose]() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

it("shows a sent message as a bubble at once and keeps exchanges in the Assistant across remounts", async () => {
  {
    using app = await setup();
    expect(app.container.textContent).not.toMatch(
      /Claude Sonnet|Laptop|Acme|Auto|Agent|Chat|Project|Computer|Model|Reference/,
    );
    let answer!: (value: unknown) => void;
    ports.reply.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    app.type("How do I get started?");
    await app.tap("Send", true);
    expect(ports.reply).toHaveBeenCalledTimes(1);
    expect(ports.reply).toHaveBeenCalledWith({
      environmentId: "mac",
      input: {
        ...ports.model,
        request: "How do I get started?",
        history: [],
        sources: [],
        projects: expect.any(Array),
        // Claude may ask to open Gmail; it is not open for this first answer.
        mail: "offer",
      },
    });
    // Sent: the composer is empty and the request waits in the conversation.
    expect(ports.draft.text).toBe("");
    expect(app.container.textContent).toContain("How do I get started?");
    expect(app.container.textContent).toContain("Thinking");
    expect(app.container.textContent).not.toContain("How can I help?");
    await act(async () => answer(response("answer", "Fixture answer")));
    expect(app.container.textContent).toContain("Fixture answer");
    expect(app.container.textContent).not.toContain("Thinking");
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
  ["agent", "Start task", "app", "Open Agent task", "Hand this to an Agent?"],
  ["chat", "Start chat", "chats", "Open chat", "Continue in a separate chat?"],
])(
  "asks in the conversation before creating one %s thread and sends just the current request",
  async (action, start, project, link, question) => {
    using app = await setup();
    app.type("Keep this between us.");
    await app.tap("Send");
    ports.reply.mockResolvedValue(response(action, "Leaked result", "unsafe text"));
    app.type("Acme request");
    await app.tap("Send");
    expect(app.container.textContent).toContain(question);
    expect(app.container.textContent).not.toMatch(/Leaked|unsafe|Review and send/);
    expect(ports.messages).toHaveLength(0);
    await app.tap("Edit");
    expect(ports.draft.text).toBe("Acme request");
    expect(app.container.textContent).not.toContain(question);
    expect(ports.messages).toHaveLength(0);
    await app.tap("Send");
    await app.tap(start, true);
    expect(ports.messages).toHaveLength(1);
    expect(ports.messages[0]).toMatchObject({
      text: "Acme request",
      creation: { projectId: project },
      modelSelection: ports.taskModel,
      attachments: [],
      runtimeMode: "full-access",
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

it("hands off only the request, with no project, history or reference choice", async () => {
  using app = await setup();
  app.type("Our project needs dark mode");
  await app.tap("Send");
  ports.reply.mockResolvedValue(response("agent"));
  app.type("Do it in Acme");
  await app.tap("Send");
  expect(app.container.textContent).not.toMatch(
    /Include recent|Acme ·|· Acme|AgentDock\.txt|Remove reference/,
  );
  await app.tap("Start task");
  expect(ports.attachment).not.toHaveBeenCalled();
  const message = ports.messages[0]!;
  expect(message.text).toBe("Do it in Acme");
  expect(message.attachments).toHaveLength(0);
});

it("answers about the thread it was opened from in one step without saving raw excerpts", async () => {
  using app = await setup(true);
  expect(app.container.textContent).toContain("Atlas notes");
  app.type("Summarize this");
  await app.tap("Send");
  expect(ports.preview).toHaveBeenCalledTimes(1);
  expect(ports.reply).toHaveBeenCalledTimes(1);
  expect(ports.reply.mock.calls[0]?.[0].input.sources).toEqual([
    {
      title: "Atlas notes",
      waitingFor: null,
      messages: [{ role: "assistant", text: "Blue plan" }],
    },
  ]);
  expect(app.container.textContent).toContain("Fixture answer");
  expect(JSON.stringify([...ports.saved.values()])).not.toContain("Blue plan");
  expect(ports.messages).toEqual([]);
  await app.tap("Atlas notes");
  expect(ports.open).toHaveBeenCalledWith({
    name: "Thread",
    params: { environmentId: "pc", threadId: "other" },
  });
});

it("looks up recent conversations by itself and answers from them, with no chips or review", async () => {
  using app = await setup();
  ports.reply
    .mockResolvedValueOnce(response("recent"))
    .mockResolvedValueOnce(response("answer", "Recap"));
  app.type("What did I work on lately?");
  await app.tap("Send");
  expect(ports.preview).toHaveBeenCalledTimes(1);
  expect(ports.reply).toHaveBeenCalledTimes(2);
  expect(ports.reply.mock.calls[1]?.[0].input).toMatchObject({
    request: "What did I work on lately?",
    sources: [{ title: "Atlas notes", messages: [{ role: "assistant", text: "Blue plan" }] }],
  });
  expect(app.container.textContent).toContain("Recap");
  expect(app.container.textContent).toContain("Atlas notes");
  expect(app.container.textContent).not.toMatch(/Remove reference|could not|Searching/);
  expect(ports.messages).toEqual([]);
});

it("answers the suggestions directly, without routing or a reference step", async () => {
  using app = await setup();
  ports.reply.mockResolvedValue(response("answer", "Briefing"));
  await app.tap("Recent briefing");
  expect(ports.reply).toHaveBeenCalledTimes(1);
  expect(ports.reply.mock.calls[0]?.[0].input).toMatchObject({
    request: "Summarize my recent conversations and list the next steps.",
    sources: [{ title: "Atlas notes" }],
  });
  expect(app.container.textContent).toContain("Briefing");
  await app.tap("New conversation");
  await app.tap("Needs my attention");
  // Nothing waits for input, so no conversation is shared and nothing is asked.
  expect(ports.reply).toHaveBeenCalledTimes(1);
  expect(app.container.textContent).toContain("No conversations are waiting for your input.");
});

it("only searches after Send and rechecks source access before copying a result", async () => {
  using app = await setup();
  ports.reply.mockResolvedValue(response("agent_search", "", "Atlas"));
  app.type("Use Atlas to fix Acme");
  expect(ports.terms).toEqual([]);
  await app.tap("Send");
  expect(ports.terms).toContain("atlas");
  expect(app.container.textContent).toContain("Hand this to an Agent?");
  ports.permissionForSource = false;
  await app.tap("Start task");
  expect(ports.attachment).not.toHaveBeenCalled();
  expect(ports.messages).toEqual([]);
  expect(app.container.textContent).toContain("Could not read your conversations");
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
  expect(app.container.textContent).toContain("Could not send the message");
  // The unanswered message goes back to the composer instead of a dead bubble.
  expect(app.container.querySelector("input")?.value).toBe("Draft");
  expect(app.container.textContent).not.toContain("Thinking");
  expect(ports.messages).toEqual([]);
  expect(ports.openChat).not.toHaveBeenCalled();
});

it("names the conversation's computer while it reconnects or is offline", async () => {
  const envs = ports.envs;
  const laptop = (connectionState: string) => {
    ports.envs = envs.map((env) =>
      env.environmentId === "mac" ? { ...env, connectionState } : env,
    );
  };
  try {
    using app = await setup();
    app.type("Hello");
    await app.tap("Send");
    expect(app.container.textContent).toContain("Fixture answer");
    const send = () => app.container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
    // A short reconnect, such as on returning to the app, is a quiet status and not an error.
    laptop("reconnecting");
    await app.refresh();
    expect(app.container.textContent).toContain("Connecting to Laptop…");
    expect(app.container.textContent).not.toMatch(/offline|Connect a computer/);
    expect(send().disabled).toBe(true);
    // The app opens on the Assistant, often before its computer is ready: not yet asked to
    // connect, or connected but still sending what this phone may do there, or its settings.
    for (const step of ["available", "session", "settings"] as const) {
      laptop(step === "available" ? "available" : "connected");
      ports.sessionAnswered = step !== "session";
      ports.permission = step !== "session";
      if (step === "settings") ports.configless.add("mac");
      await app.refresh();
      expect(app.container.textContent).toContain("Connecting to Laptop…");
      expect(app.container.textContent).not.toMatch(/offline|Connect a computer/);
      expect(send().disabled).toBe(true);
      ports.sessionAnswered = true;
      ports.permission = true;
      ports.configless.clear();
    }
    laptop("offline");
    await app.refresh();
    expect(app.container.textContent).toContain("Laptop is offline. Try again when it reconnects.");
    expect(app.container.textContent).not.toContain("Connecting to");
    // The conversation never moves to the other connected computer.
    app.type("Still there?");
    expect(send().disabled).toBe(true);
    laptop("connected");
    await app.refresh();
    expect(app.container.textContent).not.toMatch(/offline|Connecting to/);
    await app.tap("Send");
    expect(ports.reply.mock.calls.at(-1)?.[0].environmentId).toBe("mac");
  } finally {
    ports.envs = envs;
  }
});

it("cannot send from a hidden workspace tab or after permissions change before starting", async () => {
  using app = await setup();
  ports.reply.mockResolvedValue(response("agent"));
  app.type("Fix Acme");
  ports.tabActive = false;
  await app.tap("Send");
  expect(ports.reply).not.toHaveBeenCalled();
  expect(ports.draft.text).toBe("Fix Acme");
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
      projects: expect.any(Array),
      mail: "offer",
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
  expect(ports.cleanup).toHaveBeenCalledWith([
    expect.objectContaining({ id: "photo" }),
    expect.objectContaining({ id: "document" }),
  ]);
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
  expect(ports.cleanup).not.toHaveBeenCalled();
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
  expect(app.container.textContent).not.toMatch(/t3-context|Claude|Choose|Select/);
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

it("hands work to the project Claude suggests on another computer, which the person can move", async () => {
  using app = await setup();
  ports.reply.mockImplementation(
    async ({ input }: { input: { projects?: { id: string; title: string }[] } }) =>
      response("agent", "", "", input.projects?.find((p) => p.title === "Atlas Lab")?.id),
  );
  app.type("Tidy up the lab notebook");
  await app.tap("Send");
  // Every connected computer's projects are listed, never the Chat or Scratch folders.
  expect(ports.reply.mock.calls[0]?.[0].input.projects).toEqual([
    { id: "p1", title: "Acme", computer: "Laptop", recent: [] },
    { id: "p2", title: "Atlas Lab", computer: "PC", recent: [] },
  ]);
  expect(app.container.textContent).toContain("Hand this to an Agent?");
  expect(app.container.textContent).toContain("Atlas LabPC");
  const current = (label: string) =>
    app.container.querySelector(`button[aria-label="${label}"]`)?.getAttribute("aria-pressed");
  expect(current("Move to Atlas Lab on PC")).toBe("true");
  await app.tap("Move to Acme on Laptop");
  expect(app.container.textContent).toContain("AcmeLaptop");
  await app.tap("Move to Atlas Lab on PC");
  await app.tap("Start task");
  expect(ports.messages).toHaveLength(1);
  expect(ports.messages[0]).toMatchObject({
    environmentId: "pc",
    text: "Tidy up the lab notebook",
    creation: { projectId: "lab", projectCwd: "/home/user/lab" },
    modelSelection: ports.taskModel,
    runtimeMode: "full-access",
  });
});

it("ignores a suggested project the request did not list", async () => {
  using app = await setup();
  ports.reply.mockResolvedValue(response("agent", "", "", "p9"));
  app.type("Fix Acme");
  await app.tap("Send");
  expect(app.container.textContent).toContain("AcmeLaptop");
  ports.reply.mockResolvedValue(response("chat", "", "", "p2"));
  await app.tap("Edit");
  await app.tap("Send");
  expect(app.container.textContent).toContain("Continue in a separate chat?");
  expect(app.container.textContent).not.toContain("Atlas Lab");
});

it("answers with Opus, and with Sonnet only through a server that predates Opus", async () => {
  using app = await setup();
  app.type("Hello");
  await app.tap("Send");
  expect(ports.reply.mock.calls.at(-1)?.[0].input).toMatchObject({
    instanceId: "claudeAgent",
    model: "claude-opus-5-5",
  });
  ports.opusServer = false;
  await app.refresh();
  app.type("Again");
  await app.tap("Send");
  expect(ports.reply.mock.calls.at(-1)?.[0].input).toMatchObject({
    instanceId: "claudeAgent",
    model: "claude-sonnet-5-5",
  });
});

it("lets the person write the next message while the Assistant answers", async () => {
  using app = await setup();
  let answer!: (value: unknown) => void;
  ports.reply.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  app.type("First");
  await app.tap("Send");
  const field = () =>
    app.container.querySelector<HTMLInputElement>('input[data-testid="assistant-input"]')!;
  const send = () => app.container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
  expect(field().readOnly).toBe(false);
  app.type("Second");
  expect(ports.draft.text).toBe("Second");
  // Send waits for the reply; the draft stays.
  expect(send().disabled).toBe(true);
  await act(async () => answer(response("answer", "First answer")));
  expect(ports.draft.text).toBe("Second");
  await app.tap("Send");
  expect(ports.reply.mock.calls.at(-1)?.[0].input.request).toBe("Second");
});

it("starts a handoff on the model the person picks, not the Assistant's, with full access", async () => {
  using app = await setup();
  ports.reply.mockResolvedValue(response("agent"));
  app.type("Fix Acme");
  await app.tap("Send");
  const current = (label: string) =>
    app.container.querySelector(`button[aria-label="${label}"]`)?.getAttribute("aria-pressed");
  // The project's default model comes first.
  expect(current("Use Fixture")).toBe("true");
  expect(current("Use Claude Opus Fixture")).toBe("false");
  await app.tap("Use Claude Sonnet Fixture");
  expect(current("Use Claude Sonnet Fixture")).toBe("true");
  await app.tap("Start task");
  expect(ports.messages).toHaveLength(1);
  expect(ports.messages[0]).toMatchObject({
    modelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-5-5" },
    runtimeMode: "full-access",
  });
});

const draftMail = {
  to: ["alex@example.com"],
  cc: [],
  subject: "Friday",
  body: "I'll be there on Friday.",
  thread: "",
};
const drafted = (mail = draftMail) => ({
  _tag: "Success",
  value: { action: "send", answer: "Here is a draft.", subject: "", mail },
});
const inputs = (mock: typeof ports.reply) =>
  mock.mock.calls.map(([call]) => (call as { input: Record<string, unknown> }).input);

it("opens Gmail only when Claude asks, and sends exactly the draft the person reviewed", async () => {
  using app = await setup();
  let finish!: (value: unknown) => void;
  ports.reply.mockResolvedValueOnce(response("mail")).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  app.type("Email Alex that I'll be there Friday");
  await app.tap("Send");
  expect(app.container.textContent).toContain("Checking your mail…");
  await act(async () => finish(drafted()));
  expect(inputs(ports.reply).map((input) => input.mail)).toEqual(["offer", "read"]);
  expect(app.container.textContent).toContain("Send this email?");
  expect(app.container.textContent).toContain("alex@example.com");
  expect(app.container.textContent).toContain("I'll be there on Friday.");
  expect(ports.sendMail).not.toHaveBeenCalled();
  await app.tap("Send email");
  expect(ports.sendMail).toHaveBeenCalledTimes(1);
  expect(ports.sendMail.mock.calls[0]![0]).toEqual({
    environmentId: "mac",
    input: {
      instanceId: "claudeAgent",
      model: "claude-opus-5-5",
      key: expect.stringMatching(/^unique-/),
      mail: draftMail,
    },
  });
  expect(app.container.textContent).toContain("Sent “Friday” to alex@example.com.");
  expect(app.container.textContent).toContain("Open in Gmail");
  expect(app.container.textContent).not.toContain("Send this email?");
  expect([...ports.saved.values()].join()).toContain('"sent":true');
});

it("lets the person correct a draft or keep it unsent for a follow-up", async () => {
  using app = await setup();
  ports.reply.mockResolvedValueOnce(response("mail")).mockResolvedValueOnce(drafted());
  app.type("Email Alex about Friday");
  await app.tap("Send");
  await app.tap("Edit");
  app.fill("assistant-mail-to", "alex@example.com, nope");
  await app.tap("Done");
  expect(app.container.textContent).toContain("Check these addresses: nope");
  app.fill("assistant-mail-to", "sam@example.com");
  app.fill("assistant-mail-subject", "Friday plan");
  await app.tap("Done");
  expect(app.container.querySelector('section[aria-label="Edit email"]')).toBeNull();
  expect(app.container.textContent).toContain("sam@example.com");
  await app.tap("Don't send");
  expect(ports.sendMail).not.toHaveBeenCalled();
  expect(app.container.textContent).toContain("Didn't send “Friday plan”.");
  // The kept draft is what the next message can revise.
  app.type("Make it shorter");
  await app.tap("Send");
  const history = JSON.stringify(inputs(ports.reply).at(-1)?.history);
  expect(history).toContain("[Email draft, not sent]");
  expect(history).toContain("To: sam@example.com");
  expect(history).toContain("Subject: Friday plan");
});

it("says when Gmail is not connected, and never offers it to a server without Gmail", async () => {
  {
    using app = await setup();
    ports.reply.mockResolvedValueOnce(response("mail")).mockResolvedValueOnce({
      _tag: "Failure",
      cause: Cause.fail(new AssistantReplyError({ reason: "mail" })),
    });
    app.type("Summarize my unread mail");
    await app.tap("Send");
    expect(app.container.textContent).toContain(
      "Gmail isn't connected to Claude on this computer.",
    );
    expect(app.container.querySelector("input")?.value).toBe("Summarize my unread mail");
  }
  {
    using app = await setup();
    ports.mailServer = false;
    await app.refresh();
    ports.reply.mockResolvedValueOnce(response("mail"));
    app.type("Summarize my unread mail");
    await app.tap("Send");
    expect(inputs(ports.reply)[0]).not.toHaveProperty("mail");
    expect(ports.reply).toHaveBeenCalledTimes(1);
    expect(app.container.textContent).toContain("Could not send the message");
  }
});
