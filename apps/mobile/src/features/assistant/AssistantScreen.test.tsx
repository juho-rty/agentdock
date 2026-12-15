import { act, type ReactNode, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Subagent,
  type ScheduledTask,
  type ServerConfig,
} from "@t3tools/contracts";
import type {
  ChildThreadApproval,
  PendingThreadRequests,
} from "@t3tools/client-runtime/state/thread-requests";
import { ASSISTANT_ROUTINE_PRESETS } from "@t3tools/shared/assistantRoutines";

import { makeThreadShellFixture } from "../../test-fixtures";
import type { ThreadComposerProps } from "../threads/ThreadComposer";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";

type TestDraft = {
  text: string;
  attachments: Array<{
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    type: "file" | "image";
    fileUri: string;
  }>;
};

const ports = vi.hoisted(() => ({
  draft: { text: "", attachments: [] } as TestDraft,
  draftListeners: new Set<() => void>(),
  markdownRenders: 0,
  envs: [
    {
      environmentId: "mac" as EnvironmentId,
      environmentLabel: "Mac mini",
      isEnabled: true,
      connectionState: "connected",
    },
  ],
  projects: [
    {
      id: "project:assistant" as ProjectId,
      title: "Assistant",
      workspaceRoot: "/Users/me/.agentdock-next/assistant",
      environmentId: "mac" as EnvironmentId,
      isAssistant: true as const,
      archivedAt: null,
    },
    {
      id: "project:app" as ProjectId,
      title: "AgentDock",
      workspaceRoot: "/Users/me/AgentDock",
      environmentId: "mac" as EnvironmentId,
      archivedAt: null,
    },
  ],
  shells: [] as Array<ReturnType<typeof makeThreadShellFixture>>,
  visibleTurnItems: [] as Array<OrchestrationV2ProjectedTurnItem>,
  subagents: [] as Array<OrchestrationV2Subagent>,
  runs: [] as Array<{ status: string }>,
  pendingRequests: { approvals: [], userInputs: [] } as PendingThreadRequests,
  childApprovals: [] as Array<ChildThreadApproval>,
  queuedByKey: {} as Record<string, ReadonlyArray<QueuedThreadMessage>>,
  routines: [] as Array<ScheduledTask>,
  assistantTasks: null as {
    readonly tasks: ReadonlyArray<unknown>;
    readonly reminders: { readonly status: string; readonly listName: string };
    readonly pendingModelPicks?: ReadonlyArray<unknown>;
  } | null,
  extraProviders: [] as Array<Record<string, unknown>>,
  hasAssistantRoot: true,
  hasThreadDetail: true,
  connectionsReady: true,
  shellCachesRead: true,
  deniedEnvironments: new Set<EnvironmentId>(),
  delayedStatusReady: false,
  delayedStatusListeners: new Set<() => void>(),
  keyboardVisible: false,
  tabBottomClearance: 114,
  tabRestingBottomClearance: 114,
  lastComposerBottomInset: null as number | null,
  lastComposerConnectionState: null as string | null,
  lastStickyOffsetOpened: null as number | null,
  lastFeedKeyboardOffset: null as number | null,
  uuid: 0,
  selectDetail: vi.fn(),
  enqueueOutbox: vi.fn(),
  openAssistant: vi.fn(),
  respondToApproval: vi.fn(),
  respondToUserInput: vi.fn(),
  dismissUserInput: vi.fn(),
  interruptTurn: vi.fn(),
  createAssistantTask: vi.fn(),
  deleteAssistantTask: vi.fn(),
  syncAssistantReminders: vi.fn(),
  answerAssistantModelPick: vi.fn(),
  upsertScheduledTask: vi.fn(),
  setScheduledTaskEnabled: vi.fn(),
  runScheduledTaskNow: vi.fn(),
  deleteScheduledTask: vi.fn(),
  alert: vi.fn(),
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

function Box({ children }: { children?: ReactNode }) {
  return <div>{children}</div>;
}

vi.mock("react-native", () => ({
  Pressable: Action,
  ScrollView: Box,
  View: Box,
  TextInput: ({
    value,
    onChangeText,
    placeholder,
  }: {
    value?: string;
    onChangeText?: (text: string) => void;
    placeholder?: string;
  }) => (
    <input
      value={value ?? ""}
      placeholder={placeholder}
      onChange={(event) => onChangeText?.(event.target.value)}
    />
  ),
  Switch: ({
    value,
    disabled,
    onValueChange,
    accessibilityLabel,
  }: {
    value: boolean;
    disabled?: boolean;
    onValueChange: (next: boolean) => void;
    accessibilityLabel?: string;
  }) => (
    <input
      type="checkbox"
      aria-label={accessibilityLabel}
      checked={value}
      disabled={disabled}
      onChange={(event) => onValueChange(event.target.checked)}
    />
  ),
  Platform: { OS: "ios" },
  Keyboard: { dismiss: () => {} },
  Alert: { alert: (...args: unknown[]) => ports.alert(...args) },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: ({
    data,
    renderItem,
    keyExtractor,
    ListEmptyComponent,
    ListHeaderComponent,
  }: {
    data: unknown[];
    renderItem: (input: { item: unknown }) => ReactNode;
    keyExtractor: (item: unknown) => string;
    ListEmptyComponent?: ReactNode;
    ListHeaderComponent?: ReactNode;
  }) => (
    <div>
      {ListHeaderComponent}
      {data.length === 0
        ? ListEmptyComponent
        : data.map((item) => <div key={keyExtractor(item)}>{renderItem({ item })}</div>)}
    </div>
  ),
}));
vi.mock("@legendapp/list/keyboard", () => ({
  KeyboardAwareLegendList: ({
    data,
    renderItem,
    keyExtractor,
    keyboardOffset,
  }: {
    data: unknown[];
    renderItem: (input: { item: unknown }) => ReactNode;
    keyExtractor: (item: unknown) => string;
    keyboardOffset?: number;
  }) => {
    ports.lastFeedKeyboardOffset = keyboardOffset ?? null;
    return (
      <div>
        {data.map((item) => (
          <div key={keyExtractor(item)}>{renderItem({ item })}</div>
        ))}
      </div>
    );
  },
  useKeyboardScrollToEnd: () => ({
    freeze: { value: false, get: () => false, set: () => {} },
    scrollMessageToEnd: vi.fn(async () => undefined),
  }),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: Box, ScrollView: Box },
  useSharedValue: (initial: unknown) => {
    const ref = {
      value: initial,
      get: () => ref.value,
      set: (next: unknown) => {
        ref.value = next;
      },
    };
    return ref;
  },
  useAnimatedStyle: (fn: () => unknown) => fn(),
  useReducedMotion: () => false,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: vi.fn() }),
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (text: string) => text,
  useLocale: () => "en",
  useMessages: () => (msg: unknown) => (typeof msg === "string" ? msg : String(msg)),
  msg: (text: string) => text,
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => {
    const rawLabel = (atom as { label?: unknown } | null)?.label;
    const label = typeof rawLabel === "string" ? rawLabel : "";
    if (label === "quietThreadShells") return ports.shells;
    if (label === "queuedByKey") return ports.queuedByKey;
    if (label === "shellCachesRead") return ports.shellCachesRead;
    if (label.startsWith("threadDetail:")) {
      if (!ports.hasThreadDetail) return null;
      return {
        projection: {
          visibleTurnItems: ports.visibleTurnItems,
          subagents: ports.subagents,
          runs: ports.runs,
        },
      };
    }
    if (label.startsWith("pendingRequests:")) return ports.pendingRequests;
    if (label.startsWith("sequence:")) return 0;
    if (label === "acknowledgedThreadMessages") return [];
    if (label.startsWith("childApprovals:")) return ports.childApprovals;
    return null;
  },
}));
vi.mock("../../native/native-glass", () => ({
  NATIVE_LIQUID_GLASS_SUPPORTED: true,
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({
  NativeScrollView: Box,
  NativeScrollViewMarker: Box,
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: ({ markdown }: { markdown: string }) => {
    ports.markdownRenders += 1;
    return <div>{markdown}</div>;
  },
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span>LoadingIndicator</span>,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({
    accessibilityLabel,
    actions,
    onPressAction,
    children,
  }: {
    accessibilityLabel?: string;
    actions: ReadonlyArray<{ id: string; title: string }>;
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
    children?: ReactNode;
  }) => (
    <div data-testid="mobile-menu" aria-label={accessibilityLabel}>
      {children}
      {actions.map(({ id, title }) => (
        <button
          key={id}
          type="button"
          onClick={() => onPressAction({ nativeEvent: { event: id } })}
        >
          {title}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  ProviderInstanceIcon: () => null,
}));
vi.mock("../threads/SubagentStatusDot", () => ({
  SUBAGENT_TONE_TEXT_CLASS: {
    working: "text-primary",
    attention: "text-amber-500",
    done: "text-emerald-500",
    error: "text-destructive",
    muted: "text-muted-foreground",
  },
  SubagentStatusDot: () => null,
}));
vi.mock("../threads/use-visible-second-clock", () => ({
  useVisibleSecondClock: () => Date.now(),
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/List", () => ({
  ListSection: ({ title, children }: { title?: string; children?: ReactNode }) => (
    <section>
      {title ? <h3>{title}</h3> : null}
      {children}
    </section>
  ),
  ListToggleRow: ({
    title,
    value,
    disabled,
    onValueChange,
  }: {
    title: string;
    value: boolean;
    disabled?: boolean;
    onValueChange: (next: boolean) => void;
  }) => (
    <label>
      <span>{title}</span>
      <input
        type="checkbox"
        aria-label={title}
        checked={value}
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.checked)}
      />
    </label>
  ),
}));
vi.mock("./AssistantAvatar", () => ({ AssistantAvatar: () => null }));
vi.mock("../../components/AgentDockMark", () => ({
  AgentDockMark: ({ size, colorClassName }: { size: number; colorClassName?: string }) => (
    <span
      data-testid="agentdock-mark"
      data-size={size}
      data-color-class={colorClassName ?? "accent-foreground"}
    />
  ),
}));
vi.mock("./AssistantArt", () => ({
  AssistantGmailMark: () => null,
  AssistantWavyDivider: () => null,
}));
vi.mock("./AssistantComposerControls", () => ({
  AssistantMicButton: () => null,
  AssistantVoiceBar: () => null,
}));
vi.mock("../threads/ThreadMarkdownImage", () => ({
  MarkdownImageAvailableWidthContext: ({ children }: { children?: ReactNode }) => children,
  ThreadMarkdownImage: () => null,
  ThreadMarkdownImageUnavailable: () => null,
  ThreadMarkdownImageView: () => null,
}));
vi.mock("../../native/useMarkdownImageSource", () => ({
  useMarkdownImageSource: () => () => null,
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/Sheet", () => ({
  Sheet: ({ title, children }: { title: string; children?: ReactNode }) => (
    <div role="dialog" aria-label={title}>
      {children}
    </div>
  ),
}));
vi.mock("../../state/acknowledged-thread-messages", () => ({
  acknowledgedThreadMessagesAtom: { label: "acknowledgedThreadMessages" },
  pruneCaughtUpAcknowledgedThreadMessages: () => {},
}));
vi.mock("../threads/pending-thread-feed", () => ({
  selectPendingAcknowledgedMessages: () => [],
}));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: Box }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({
    title,
    leadingAction,
    actions,
    trailing,
    onBack,
    backAccessibilityLabel,
  }: {
    title: string;
    leadingAction?: { accessibilityLabel?: string; onPress: () => void; disabled?: boolean };
    actions?: Array<{
      accessibilityLabel?: string;
      label?: string;
      onPress: () => void;
      disabled?: boolean;
    }>;
    trailing?: ReactNode;
    onBack?: () => void;
    backAccessibilityLabel?: string;
  }) => (
    <header>
      {onBack ? (
        <button data-slot="back" aria-label={backAccessibilityLabel ?? "Back"} onClick={onBack}>
          {backAccessibilityLabel ?? "Back"}
        </button>
      ) : null}
      {leadingAction ? (
        <button
          data-slot="leading"
          aria-label={leadingAction.accessibilityLabel}
          disabled={leadingAction.disabled}
          onClick={leadingAction.onPress}
        >
          {leadingAction.accessibilityLabel}
        </button>
      ) : null}
      <h1>{title}</h1>
      {actions?.map((action) => (
        <button
          key={action.accessibilityLabel}
          aria-label={action.accessibilityLabel}
          disabled={action.disabled}
          onClick={action.onPress}
        >
          {action.label ?? action.accessibilityLabel}
        </button>
      ))}
      {trailing}
    </header>
  ),
}));
vi.mock("../../components/ui/SheetHeader", () => ({
  SheetHeader: ({ title }: { title: string }) => <header>{title}</header>,
}));
vi.mock("../../components/ComposerSurface", () => ({
  COMPOSER_BOTTOM_GUTTER: 6,
  ComposerSurface: Box,
  useComposerBottomInset: () => 20,
}));
vi.mock("../../components/ui/useBarInset", () => ({ useBarOverlap: () => 0 }));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: Box,
  KeyboardStickyView: ({
    children,
    offset,
  }: {
    children?: ReactNode;
    offset?: { closed?: number; opened?: number };
  }) => {
    ports.lastStickyOffsetOpened = offset?.opened ?? null;
    return <div>{children}</div>;
  },
  KeyboardController: {
    dismiss: async () => {},
    isVisible: () => ports.keyboardVisible,
  },
  useKeyboardState: (selector?: (state: { isVisible: boolean; height: number }) => unknown) => {
    const state = {
      isVisible: ports.keyboardVisible,
      height: ports.keyboardVisible ? 336 : 0,
    };
    return selector ? selector(state) : state;
  },
  useReanimatedKeyboardAnimation: () => ({
    height: { value: ports.keyboardVisible ? -336 : 0 },
    progress: { value: ports.keyboardVisible ? 1 : 0 },
  }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../lib/useDelayedStatus", () => ({
  useDelayedStatus: (_key: string, value: unknown) => {
    const ready = useSyncExternalStore(
      (listener) => {
        ports.delayedStatusListeners.add(listener);
        return () => ports.delayedStatusListeners.delete(listener);
      },
      () => ports.delayedStatusReady,
    );
    return ready ? value : null;
  },
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => `uuid-${++ports.uuid}` }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("../files/FileMarkdownPreview", () => ({ useMarkdownPreviewStyles: () => ({}) }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light", themeVariables: {} }),
}));
vi.mock("../threads/HtmlRenderWebView", () => ({ ThreadHtmlRender: () => null }));
vi.mock("../threads/thread-work-log", () => ({
  ShimmeringWorkContent: ({ text }: { text: string }) => <div>{text}</div>,
}));
vi.mock("../threads/PendingApprovalCard", () => ({
  PendingApprovalCard: ({ approval }: { approval: { detail?: string } }) => (
    <div>Approval: {approval.detail}</div>
  ),
}));
vi.mock("../threads/ThreadComposer", () => ({
  ThreadComposer: (props: ThreadComposerProps) => {
    ports.lastComposerBottomInset = props.bottomInset ?? null;
    ports.lastComposerConnectionState = props.connectionState;
    return (
      <div>
        <input
          aria-label="Assistant composer"
          placeholder={props.placeholder}
          value={ports.draft.text}
          onChange={(event) => props.onChangeDraftMessage(event.target.value)}
        />
        <button
          aria-label="Send"
          disabled={props.interactionLocked}
          onClick={() => void props.onSendMessage()}
        >
          Send
        </button>
        {props.canStopThread && props.onStopThread ? (
          <button aria-label="Stop" onClick={props.onStopThread}>
            Stop
          </button>
        ) : null}
      </div>
    );
  },
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => ({
    isTabActive: () => true,
    bottomClearance: ports.tabBottomClearance,
    restingBottomClearance: ports.tabRestingBottomClearance,
  }),
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => ports.selectDetail,
}));
vi.mock("../../state/workspace", () => ({
  useConnectionsReady: () => ports.connectionsReady,
  useWorkspaceEnvironments: () => ports.envs,
}));
vi.mock("../../state/shell", () => ({
  shellCachesReadAtom: { label: "shellCachesRead" },
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsDeniedScope: () => ports.deniedEnvironments,
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => ports.projects,
  useProject: (ref: { environmentId: string; projectId: string } | null) =>
    ref
      ? (ports.projects.find(
          (p) => p.environmentId === ref.environmentId && p.id === ref.projectId,
        ) ?? null)
      : null,
  useThreadShell: (ref: { environmentId: string; threadId: string } | null) =>
    ref
      ? (ports.shells.find((s) => s.environmentId === ref.environmentId && s.id === ref.threadId) ??
        null)
      : null,
  useEnvironmentServerConfig: () => ({
    environment: { environmentId: EnvironmentId.make("mac"), label: "Mac mini" },
    settings: DEFAULT_SERVER_SETTINGS,
    providers: [
      {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        availability: "available",
        status: "ready",
        models: [{ slug: "claude-opus-4-6", name: "Claude Opus 4.6", isDefault: true }],
      },
    ],
  }),
  useServerConfigs: () => {
    const providerInstances = { ...DEFAULT_SERVER_SETTINGS.providerInstances };
    for (const extra of ports.extraProviders) {
      const id = extra.instanceId as ProviderInstanceId;
      const existing = providerInstances[id];
      providerInstances[id] = existing
        ? { ...existing, enabled: Boolean(extra.enabled) }
        : ({
            driver: extra.driver,
            enabled: Boolean(extra.enabled),
            config: {},
          } as (typeof providerInstances)[ProviderInstanceId]);
    }
    const config = {
      environment: { environmentId: EnvironmentId.make("mac"), label: "Mac mini" },
      settings: { ...DEFAULT_SERVER_SETTINGS, providerInstances },
      assistantOpus: true,
      ...(ports.hasAssistantRoot
        ? { assistantWorkspaceRoot: "/Users/me/.agentdock-next/assistant" }
        : {}),
      providers: [
        {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          driver: ProviderDriverKind.make("claudeAgent"),
          displayName: "Claude",
          enabled: true,
          installed: true,
          availability: "available",
          status: "ready",
          auth: { status: "authenticated" },
          models: [
            {
              slug: "claude-opus-4-6",
              name: "Claude Opus 4.6",
              isDefault: true,
              capabilities: {
                optionDescriptors: [
                  {
                    id: "effort",
                    label: "Effort",
                    type: "select",
                    role: "reasoning",
                    options: [
                      { id: "low", label: "Low" },
                      { id: "high", label: "High", isDefault: true },
                      { id: "max", label: "Max" },
                    ],
                  },
                ],
              },
            },
          ],
        },
        ...ports.extraProviders,
      ],
    } as unknown as ServerConfig;
    return new Map([[EnvironmentId.make("mac"), config]]);
  },
}));
vi.mock("../../lib/assistantClaude", () => ({
  assistantClaude: (config: { assistantWorkspaceRoot?: string } | null) =>
    config?.assistantWorkspaceRoot
      ? { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" }
      : null,
}));
vi.mock("../../state/projects", () => ({
  projectEnvironment: { openAssistant: { label: "openAssistant" } },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    scheduledTasksLive: () => ({ label: "scheduledTasksLive" }),
    upsertScheduledTask: { label: "upsertScheduledTask" },
    setScheduledTaskEnabled: { label: "setScheduledTaskEnabled" },
    runScheduledTaskNow: { label: "runScheduledTaskNow" },
    deleteScheduledTask: { label: "deleteScheduledTask" },
    assistantTasksLive: () => ({ label: "assistantTasksLive" }),
    createAssistantTask: { label: "createAssistantTask" },
    updateAssistantTask: { label: "updateAssistantTask" },
    deleteAssistantTask: { label: "deleteAssistantTask" },
    syncAssistantReminders: { label: "syncAssistantReminders" },
    suggestAssistantTaskTitles: { label: "suggestAssistantTaskTitles" },
    answerAssistantModelPick: { label: "answerAssistantModelPick" },
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: { label?: string } | null) =>
    atom?.label === "scheduledTasksLive"
      ? { data: { tasks: ports.routines } }
      : atom?.label === "assistantTasksLive"
        ? { data: ports.assistantTasks }
        : { data: null },
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { quietThreadShellsAtom: { label: "quietThreadShells" } },
  environmentThreadDetails: {
    threadAtom: (ref: { threadId: string }) => ({ label: `threadDetail:${ref.threadId}` }),
    pendingRequestsAtom: (ref: { threadId: string }) => ({
      label: `pendingRequests:${ref.threadId}`,
    }),
    queueWorkflowAtom: (ref: { threadId: string }) => ({ label: `queueWorkflow:${ref.threadId}` }),
    sequenceAtom: (ref: { threadId: string }) => ({ label: `sequence:${ref.threadId}` }),
  },
  childThreadApprovalsAtom: (ref: { threadId: string }) => ({
    label: `childApprovals:${ref.threadId}`,
  }),
  threadEnvironment: {
    respondToApproval: { label: "respondToApproval" },
    respondToUserInput: { label: "respondToUserInput" },
    dismissUserInput: { label: "dismissUserInput" },
    interruptTurn: { label: "interruptTurn" },
    delete: { label: "deleteThread" },
    resumeThreadQueue: { label: "resumeThreadQueue" },
  },
  useEnvironmentThread: () => undefined,
}));
vi.mock("../../state/thread-outbox", () => ({
  enqueueThreadOutboxMessage: (...args: unknown[]) => ports.enqueueOutbox(...args),
  threadOutboxManager: { queuedMessagesByThreadKeyAtom: { label: "queuedByKey" } },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (cmd: { label?: string }) => {
    switch (cmd?.label) {
      case "openAssistant":
        return ports.openAssistant;
      case "respondToApproval":
        return ports.respondToApproval;
      case "respondToUserInput":
        return ports.respondToUserInput;
      case "dismissUserInput":
        return ports.dismissUserInput;
      case "interruptTurn":
        return ports.interruptTurn;
      case "createAssistantTask":
        return ports.createAssistantTask;
      case "deleteAssistantTask":
        return ports.deleteAssistantTask;
      case "syncAssistantReminders":
        return ports.syncAssistantReminders;
      case "answerAssistantModelPick":
        return ports.answerAssistantModelPick;
      case "upsertScheduledTask":
        return ports.upsertScheduledTask;
      case "setScheduledTaskEnabled":
        return ports.setScheduledTaskEnabled;
      case "runScheduledTaskNow":
        return ports.runScheduledTaskNow;
      case "deleteScheduledTask":
        return ports.deleteScheduledTask;
      default:
        return vi.fn(async () => ({ _tag: "Success", value: undefined }));
    }
  },
}));
vi.mock("../../state/use-composer-attachment-actions", () => ({
  useComposerAttachmentActions: () => ({
    pickPhoto: vi.fn(),
    pickFile: vi.fn(),
    takePhoto: vi.fn(),
  }),
}));
vi.mock("../../state/use-composer-drafts", () => ({
  assistantDraftKey: (id: string) => `assistant:${id}`,
  clearComposerDraft: () => {
    ports.draft = { text: "", attachments: [] };
    ports.markdownRenders = 0;
  },
  clearComposerDraftContent: () => {
    ports.draft = { text: "", attachments: [] };
    ports.markdownRenders = 0;
    for (const listener of ports.draftListeners) listener();
  },
  getComposerDraftSnapshot: () => ports.draft,
  removeComposerDraftAttachment: vi.fn(),
  setComposerDraftText: (_key: string, text: string) => {
    ports.draft = { ...ports.draft, text };
    for (const listener of ports.draftListeners) listener();
  },
  useComposerDraft: () =>
    useSyncExternalStore(
      (listener) => {
        ports.draftListeners.add(listener);
        return () => ports.draftListeners.delete(listener);
      },
      () => ports.draft,
    ),
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({
    presentationById: new Map([
      [EnvironmentId.make("mac"), { entry: { target: { label: "Mac mini" } } }],
    ]),
  }),
}));

import { AssistantWorkspaceScreen } from "./AssistantScreen";

function makeAssistantShell(overrides?: {
  id?: string;
  title?: string;
  status?: "idle" | "running";
}) {
  const base = makeThreadShellFixture({
    id: ThreadId.make(overrides?.id ?? "thread:assistant-main"),
    projectId: ProjectId.make("project:assistant"),
    title: overrides?.title ?? "Main assistant",
  });
  return {
    ...base,
    environmentId: EnvironmentId.make("mac"),
    source: {
      ...base.source,
      status: overrides?.status ?? ("idle" as const),
      activityRunStatus: overrides?.status === "running" ? ("running" as const) : null,
    },
  };
}

describe("AssistantScreen (Duet persistent architecture)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    ports.draft = { text: "", attachments: [] };
    ports.markdownRenders = 0;
    ports.envs = [
      {
        environmentId: "mac" as EnvironmentId,
        environmentLabel: "Mac mini",
        isEnabled: true,
        connectionState: "connected",
      },
    ];
    ports.shells = [makeAssistantShell()];
    ports.visibleTurnItems = [];
    ports.subagents = [];
    ports.runs = [];
    ports.pendingRequests = { approvals: [], userInputs: [] };
    ports.childApprovals = [];
    ports.queuedByKey = {};
    ports.routines = [];
    ports.assistantTasks = null;
    ports.hasAssistantRoot = true;
    ports.hasThreadDetail = true;
    ports.connectionsReady = true;
    ports.shellCachesRead = true;
    ports.deniedEnvironments = new Set();
    ports.delayedStatusReady = false;
    ports.keyboardVisible = false;
    ports.tabBottomClearance = 114;
    ports.tabRestingBottomClearance = 114;
    ports.lastComposerBottomInset = null;
    ports.lastComposerConnectionState = null;
    ports.lastStickyOffsetOpened = null;
    ports.lastFeedKeyboardOffset = null;
    ports.selectDetail.mockReset();
    ports.enqueueOutbox.mockReset().mockResolvedValue(undefined);
    ports.openAssistant.mockReset().mockResolvedValue({
      _tag: "Success",
      value: ports.projects[0],
    });
    ports.respondToApproval.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    ports.respondToUserInput.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    ports.dismissUserInput.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    ports.interruptTurn.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    ports.createAssistantTask.mockReset().mockResolvedValue({
      _tag: "Success",
      value: {
        task: {
          id: "task:created-1",
          title: "Submit exposure list",
          description: "Due today at 14:00",
          status: "suggested",
          noticedAt: "2026-12-14T10:00:00.000Z",
          steps: [],
          updates: [],
          resources: [],
          createdAt: "2026-12-14T10:00:00.000Z",
          updatedAt: "2026-12-14T10:00:00.000Z",
        },
      },
    });
    ports.deleteAssistantTask.mockReset().mockResolvedValue({
      _tag: "Success",
      value: { deleted: true, id: "task:inline-1" },
    });
    ports.syncAssistantReminders
      .mockReset()
      .mockResolvedValue({ _tag: "Success", value: undefined });
    ports.answerAssistantModelPick
      .mockReset()
      .mockResolvedValue({ _tag: "Success", value: { accepted: true } });
    ports.upsertScheduledTask.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    ports.setScheduledTaskEnabled
      .mockReset()
      .mockResolvedValue({ _tag: "Success", value: undefined });
    ports.runScheduledTaskNow.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    ports.deleteScheduledTask.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    ports.alert.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("streams replies, renders live inline Task Cards, and opens the child thread on tap", async () => {
    const childId = ThreadId.make("thread:child-fix");
    const subagentId = NodeId.make("subagent:1");
    ports.visibleTurnItems = [
      {
        visibility: "visible",
        item: {
          type: "user_message",
          id: "item:u1",
          messageId: "msg:u1",
          text: "Fix the scroll bug in AgentDock",
          attachments: [],
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
      {
        visibility: "visible",
        item: {
          type: "assistant_message",
          id: "item:a1",
          text: "On it — spinning up a coding task on AgentDock.",
          streaming: false,
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
      {
        visibility: "visible",
        item: {
          type: "subagent",
          id: "item:s1",
          subagentId,
          threadId: ThreadId.make("thread:assistant-main"),
          childThreadId: childId,
          driver: ProviderDriverKind.make("claudeAgent"),
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          title: "Fix scroll bug",
          prompt: "Investigate and fix chat scroll jump",
          status: "running",
          progress: "Inspecting AssistantFeed.tsx",
          result: null,
          startedAt: "2026-12-13T08:00:00.000Z",
          completedAt: null,
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
    ];
    ports.subagents = [
      {
        id: subagentId,
        threadId: ThreadId.make("thread:assistant-main"),
        childThreadId: childId,
        model: "claude-opus-4-6",
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        title: "Fix scroll bug",
        prompt: "Investigate and fix chat scroll jump",
        status: "running",
        progress: "Inspecting AssistantFeed.tsx",
        result: null,
        startedAt: "2026-12-13T08:00:00.000Z",
        completedAt: null,
      } as unknown as OrchestrationV2Subagent,
    ];

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    expect(container.textContent).toContain("On it — spinning up a coding task on AgentDock.");
    expect(container.textContent).toContain("Fix scroll bug");
    expect(container.textContent).not.toContain("Open Agent task");

    // Tapping the inline task card opens the delegated child thread directly.
    const taskButton = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Fix scroll bug"),
    );
    expect(taskButton).toBeTruthy();
    await act(async () => {
      taskButton!.click();
    });
    expect(ports.selectDetail).toHaveBeenCalledWith({
      name: "Thread",
      params: { environmentId: EnvironmentId.make("mac"), threadId: childId },
    });
  });

  it("allows sending follow-up messages while the Assistant is actively working", async () => {
    ports.shells = [makeAssistantShell({ status: "running" })];
    ports.runs = [{ status: "running" }];

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    const sendButton = container.querySelector('button[aria-label="Send"]') as HTMLButtonElement;
    expect(container.querySelector('button[aria-label="Stop"]')).toBeTruthy();

    await act(async () => {
      ports.draft = { text: "Also include yesterday's notes", attachments: [] };
      for (const listener of ports.draftListeners) listener();
    });

    expect(sendButton.disabled).toBe(false);
    await act(async () => {
      sendButton.click();
    });

    expect(ports.enqueueOutbox).toHaveBeenCalledTimes(1);
    expect(ports.enqueueOutbox.mock.calls[0]?.[0]).toMatchObject({
      environmentId: EnvironmentId.make("mac"),
      threadId: ThreadId.make("thread:assistant-main"),
      text: "Also include yesterday's notes",
    });
  });

  it("renders a structured Email Approval Card and submits accept on Send", async () => {
    const requestId = RuntimeRequestId.make("req:email-1");
    ports.pendingRequests = {
      approvals: [
        {
          requestId,
          requestKind: "mcp",
          appName: "Send email",
          detail: "To: boss@example.com\nSubject: Weekly update\n\nHi, here is the summary.",
          responseCapability: "live",
          supportsFeedback: true,
        } as unknown as PendingThreadRequests["approvals"][number],
      ],
      userInputs: [],
    };

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    expect(container.textContent).toContain("Send this email?");
    expect(container.textContent).toContain("boss@example.com");
    expect(container.textContent).toContain("Weekly update");
    expect(container.textContent).toContain("Hi, here is the summary.");

    const sendEmailButton = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Send" && btn.getAttribute("aria-label") !== "Send",
    );
    expect(sendEmailButton).toBeTruthy();
    await act(async () => {
      sendEmailButton!.click();
    });

    expect(ports.respondToApproval).toHaveBeenCalledWith({
      environmentId: EnvironmentId.make("mac"),
      input: {
        threadId: ThreadId.make("thread:assistant-main"),
        requestId,
        decision: "accept",
      },
    });
  });

  it("lets the user edit email fields directly in the Email Approval Card before sending", async () => {
    const requestId = RuntimeRequestId.make("req:email-edit");
    ports.pendingRequests = {
      approvals: [
        {
          requestId,
          requestKind: "mcp",
          appName: "Send email",
          detail: "To: boss@example.com\nSubject: Weekly update\n\nHi, here is the summary.",
          responseCapability: "live",
          supportsFeedback: true,
          supportsEditedEmail: true,
        } as unknown as PendingThreadRequests["approvals"][number],
      ],
      userInputs: [],
    };

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    const editButton = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Edit"),
    );
    expect(editButton).toBeTruthy();
    await act(async () => {
      editButton!.click();
    });

    const toInput = container.querySelector<HTMLInputElement>(
      'input[placeholder="Recipients (comma-separated)"]',
    );
    const ccInput = container.querySelector<HTMLInputElement>('input[placeholder="Optional"]');
    const subjectInput = container.querySelector<HTMLInputElement>(
      'input[placeholder="Subject line"]',
    );
    const bodyInput = container.querySelector<HTMLInputElement>(
      'input[placeholder="Email message…"]',
    );
    expect(toInput).toBeTruthy();
    expect(ccInput).toBeTruthy();
    expect(subjectInput).toBeTruthy();
    expect(bodyInput).toBeTruthy();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(ccInput!, "lead@example.com");
      ccInput!.dispatchEvent(new Event("input", { bubbles: true }));
      setter?.call(subjectInput!, "Edited weekly update");
      subjectInput!.dispatchEvent(new Event("input", { bubbles: true }));
      setter?.call(bodyInput!, "Edited summary text.");
      bodyInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(container.textContent).toContain("Edited");
    expect(container.textContent).toContain("Reset");

    const doneButton = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Done"),
    );
    expect(doneButton).toBeTruthy();
    await act(async () => {
      doneButton!.click();
    });

    expect(container.textContent).toContain("lead@example.com");
    expect(container.textContent).toContain("Edited weekly update");
    expect(container.textContent).toContain("Edited summary text.");

    const sendEmailButton = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Send" && btn.getAttribute("aria-label") !== "Send",
    );
    expect(sendEmailButton).toBeTruthy();
    await act(async () => {
      sendEmailButton!.click();
    });

    expect(ports.respondToApproval).toHaveBeenCalledWith({
      environmentId: EnvironmentId.make("mac"),
      input: {
        threadId: ThreadId.make("thread:assistant-main"),
        requestId,
        decision: "accept",
        editedEmail: {
          to: "boss@example.com",
          cc: "lead@example.com",
          subject: "Edited weekly update",
          body: "Edited summary text.",
        },
      },
    });
  });

  it("switches to the Tasks & Routines view and enables the Morning briefing preset", async () => {
    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    const tasksTab = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Tasks"),
    );
    expect(tasksTab).toBeTruthy();
    await act(async () => {
      tasksTab!.click();
    });

    expect(container.textContent).toContain("Morning briefing");
    expect(container.textContent).toContain("Periodic check-in");

    const toggle = container.querySelector(
      'input[type="checkbox"][aria-label="Morning briefing"]',
    ) as HTMLInputElement;
    expect(toggle).toBeTruthy();
    expect(toggle.checked).toBe(false);

    await act(async () => {
      toggle.click();
    });

    expect(ports.upsertScheduledTask).toHaveBeenCalledTimes(1);
    const call = ports.upsertScheduledTask.mock.calls[0]?.[0] as {
      environmentId: EnvironmentId;
      input: { title: string; threadMode: string; prompt: string; enabled: boolean };
    };
    expect(call.environmentId).toBe(EnvironmentId.make("mac"));
    expect(call.input.enabled).toBe(true);
    expect(call.input.threadMode).toBe("continue");
    expect(call.input.prompt).toContain(ASSISTANT_ROUTINE_PRESETS[0]!.marker);
  });

  it("keeps composer bottomInset and keyboardOffset constant when the keyboard opens", async () => {
    ports.visibleTurnItems = [
      {
        visibility: "visible",
        item: {
          type: "assistant_message",
          id: "item:a1",
          text: "Ready to help.",
          streaming: false,
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
    ];

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    const closedBottomInset = ports.lastComposerBottomInset;
    const closedStickyOffset = ports.lastStickyOffsetOpened;
    const closedFeedOffset = ports.lastFeedKeyboardOffset;
    expect(closedBottomInset).toBe(108);
    expect(closedStickyOffset).toBe(108);
    expect(closedFeedOffset).toBe(108);

    // Simulate keyboard opening: WorkspaceRootScreen's dynamic bottomClearance grows by keyboardHeight
    // while restingBottomClearance stays at 114. Neither composer nor feed inset should jump.
    ports.keyboardVisible = true;
    ports.tabBottomClearance = 416;
    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    expect(ports.lastComposerBottomInset).toBe(closedBottomInset);
    expect(ports.lastStickyOffsetOpened).toBe(closedStickyOffset);
    expect(ports.lastFeedKeyboardOffset).toBe(closedFeedOffset);
  });

  it("keeps cached messages and composer interactive while reconnecting without flashing Connecting", async () => {
    ports.envs = [
      {
        environmentId: "mac" as EnvironmentId,
        environmentLabel: "Mac mini",
        isEnabled: true,
        connectionState: "reconnecting",
      },
    ];
    ports.visibleTurnItems = [
      {
        visibility: "visible",
        item: {
          type: "assistant_message",
          id: "item:cached-1",
          text: "Cached briefing from SQLite.",
          streaming: false,
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
    ];

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    // Cached conversation stays mounted and no immediate Connecting/Reconnecting notice appears.
    expect(container.textContent).toContain("Cached briefing from SQLite.");
    expect(container.textContent).not.toContain("Connecting to your computer");
    expect(container.textContent).not.toContain("Reconnecting to");
    expect(ports.lastComposerConnectionState).toBe("reconnecting");

    const sendButton = container.querySelector('button[aria-label="Send"]') as HTMLButtonElement;
    expect(sendButton).toBeTruthy();
    expect(sendButton.disabled).toBe(false);

    // Sending while reconnecting queues into the outbox immediately.
    await act(async () => {
      ports.draft = { text: "Queued while waking up", attachments: [] };
      for (const listener of ports.draftListeners) listener();
    });
    await act(async () => {
      sendButton.click();
    });
    expect(ports.enqueueOutbox).toHaveBeenCalledTimes(1);
    expect(ports.enqueueOutbox.mock.calls[0]?.[0]).toMatchObject({
      environmentId: EnvironmentId.make("mac"),
      threadId: ThreadId.make("thread:assistant-main"),
      text: "Queued while waking up",
    });

    // Only after the quiet delay passes does the reconnecting notice appear, still keeping chat visible.
    await act(async () => {
      ports.delayedStatusReady = true;
      for (const listener of ports.delayedStatusListeners) listener();
    });
    expect(container.textContent).toContain("Cached briefing from SQLite.");
    expect(container.textContent).toContain("Reconnecting to {environment}...");
  });

  it("does not flash the empty greeting while an existing cached Assistant thread is hydrating", async () => {
    ports.hasThreadDetail = false;

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    expect(container.textContent).not.toContain("Your briefing appears here");
    expect(container.textContent).not.toContain("LoadingIndicator");

    await act(async () => {
      ports.delayedStatusReady = true;
      for (const listener of ports.delayedStatusListeners) listener();
    });
    expect(container.textContent).toContain("LoadingIndicator");
  });

  it("excludes hosts that explicitly denied orchestration scopes", async () => {
    ports.deniedEnvironments = new Set([EnvironmentId.make("mac")]);
    ports.visibleTurnItems = [
      {
        visibility: "visible",
        item: {
          type: "assistant_message",
          id: "item:denied-1",
          text: "Should not appear when denied.",
          streaming: false,
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
    ];

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    expect(container.textContent).not.toContain("Should not appear when denied.");
    expect(container.querySelector('button[aria-label="Send"]')).toBeNull();
  });

  it("labels the Chat Tasks button, hides duplicate toggles, opens Tasks from bundled saved cards, and preserves Task detail back navigation", async () => {
    ports.assistantTasks = {
      tasks: [
        {
          id: "task:inline-1",
          title: "Submit exposure list",
          summary: "Send six names to the office.",
          description: "Department office deadline is Monday.",
          priority: "important",
          status: "suggested",
          noticedAt: "2026-12-14T10:00:00.000Z",
          steps: [
            { id: "step:1", text: "Collect names", done: false },
            { id: "step:2", text: "Email office", done: false },
            { id: "step:3", text: "Confirm receipt", done: false },
          ],
          updates: [],
          resources: [],
          createdAt: "2026-12-14T10:00:00.000Z",
          updatedAt: "2026-12-14T10:00:00.000Z",
        },
        {
          id: "task:inline-2",
          title: "Enable GitHub 2FA",
          summary: "Turn on two-factor authentication.",
          description: "Security policy update.",
          priority: "important",
          status: "suggested",
          noticedAt: "2026-12-14T10:05:00.000Z",
          steps: [],
          updates: [],
          resources: [],
          createdAt: "2026-12-14T10:05:00.000Z",
          updatedAt: "2026-12-14T10:05:00.000Z",
        },
        {
          id: "task:done",
          title: "File notes",
          status: "done",
          description: "",
          steps: [],
          updates: [],
          resources: [],
          updatedAt: "2026-12-14T10:06:00.000Z",
        },
      ],
      reminders: { status: "ok", listName: "AgentDock" },
    };
    ports.visibleTurnItems = [
      {
        visibility: "visible",
        item: {
          type: "assistant_message",
          id: "item:reply-1",
          text: "1. **Submit exposure list**: Send six names to the office.\n   - Check Excel form\n2. **Enable GitHub 2FA**: Turn on two-factor authentication.",
          streaming: false,
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
      {
        visibility: "visible",
        item: {
          type: "dynamic_tool",
          id: "item:save-task-1",
          toolName: "assistant_task_save",
          status: "completed",
          output: {
            task: {
              id: "task:inline-1",
              title: "Submit exposure list",
            },
          },
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
      {
        visibility: "visible",
        item: {
          type: "dynamic_tool",
          id: "item:save-task-2",
          toolName: "assistant_task_save",
          status: "completed",
          output: {
            task: {
              id: "task:inline-2",
              title: "Enable GitHub 2FA",
            },
          },
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
    ];

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    expect(container.querySelector('button[aria-label="New conversation"]')).toBeNull();
    expect(container.querySelector('button[aria-label="Conversations"]')).toBeNull();
    expect(container.querySelector('header button[data-slot="leading"]')).toBeNull();
    expect(container.querySelector('header button[data-slot="back"]')).toBeNull();
    const headerTasksButton = container.querySelector(
      'header button[aria-label="Tasks"]',
    ) as HTMLButtonElement | null;
    expect(headerTasksButton?.textContent).toContain("Tasks");
    expect(container.querySelector('header button[aria-label="Add task"]')).toBeTruthy();

    // No heuristic chip buttons appear under multi-bullet Assistant replies.
    expect(container.querySelector('button[aria-label="Add task: {title}"]')).toBeNull();
    expect(container.textContent).not.toContain("Add to tasks");
    expect(container.textContent).not.toContain("Add another task");

    // Consecutive saved-task cards show one shared "View all tasks" button at the end.
    expect(container.textContent).toContain("Submit exposure list");
    expect(container.textContent).toContain("Enable GitHub 2FA");
    const viewAllButtons = container.querySelectorAll('button[aria-label="View all tasks"]');
    expect(viewAllButtons).toHaveLength(1);

    const deleteTaskButton = container.querySelector(
      'button[aria-label="Delete task"]',
    ) as HTMLButtonElement | null;
    expect(deleteTaskButton).toBeTruthy();

    await act(async () => {
      deleteTaskButton!.click();
    });
    expect(ports.alert).toHaveBeenCalledTimes(1);
    expect(ports.alert.mock.calls[0]?.[0]).toBe("Delete this task?");
    expect(ports.alert.mock.calls[0]?.[1]).toBe("Submit exposure list");
    const alertButtons = ports.alert.mock.calls[0]?.[2] as Array<{
      text?: string;
      onPress?: () => void;
    }>;
    const confirmDeleteButton = alertButtons.find((btn) => btn.text === "Delete");
    expect(confirmDeleteButton?.onPress).toBeTypeOf("function");
    await act(async () => {
      confirmDeleteButton!.onPress!();
    });
    expect(ports.deleteAssistantTask).toHaveBeenCalledWith({
      environmentId: EnvironmentId.make("mac"),
      input: { id: "task:inline-1", deleteReminder: false },
    });

    const addAsTaskMenuButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-testid="mobile-menu"] button'),
    ).find((button) => button.textContent?.trim() === "Add as task");
    expect(addAsTaskMenuButton).toBeTruthy();

    await act(async () => {
      addAsTaskMenuButton!.click();
    });

    const dialog = container.querySelector('[role="dialog"][aria-label="Add as task"]');
    expect(dialog).toBeTruthy();
    expect(dialog!.textContent).not.toContain("Items from this message");
    expect(dialog!.textContent).not.toContain("Whole message");
    const titleInput = dialog!.querySelector("input") as HTMLInputElement | null;
    expect(titleInput?.value.trim().length).toBeGreaterThan(0);
    const expectedTitle = titleInput!.value.trim();

    const confirmButton = Array.from(dialog!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Add task",
    );
    expect(confirmButton).toBeTruthy();

    await act(async () => {
      confirmButton!.click();
    });

    expect(ports.createAssistantTask).toHaveBeenCalledTimes(1);
    expect(ports.createAssistantTask.mock.calls[0]?.[0]).toMatchObject({
      environmentId: EnvironmentId.make("mac"),
      input: {
        title: expectedTitle,
        sourceMessageId: "item:reply-1",
      },
    });

    const chatCard = viewAllButtons[0];
    // Tapping "View all tasks" switches to Tasks view with Back to chat left and only Add task right.
    await act(async () => {
      (viewAllButtons[0] as HTMLButtonElement).click();
    });
    expect(container.querySelector("header h1")?.textContent).toBe("Tasks");
    const backToChat = container.querySelector(
      'header button[data-slot="back"][aria-label="Back to chat"]',
    ) as HTMLButtonElement | null;
    expect(backToChat).toBeTruthy();
    expect(container.querySelector('header button[aria-label="Tasks"]')).toBeNull();
    expect(container.querySelector('header button[aria-label="Add task"]')).toBeTruthy();

    // Opening Task detail keeps Back returning to Tasks, then Back to chat returns to Chat.
    const search = container.querySelector<HTMLButtonElement>('button[aria-label="Search tasks"]');
    await act(async () => search!.click());
    const searchInput = container.querySelector('input[placeholder="Search tasks…"]');
    expect(searchInput).toBeTruthy();
    const detailTrigger = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Submit exposure list"),
    );
    expect(detailTrigger).toBeTruthy();
    await act(async () => {
      detailTrigger!.click();
    });
    const detailBack = container.querySelector(
      'header button[data-slot="back"][aria-label="Back"]',
    ) as HTMLButtonElement | null;
    expect(detailBack).toBeTruthy();
    await act(async () => {
      detailBack!.click();
    });
    expect(
      container.querySelector('header button[data-slot="back"][aria-label="Back to chat"]'),
    ).toBeTruthy();
    expect(container.querySelector('input[placeholder="Search tasks…"]')).toBe(searchInput);

    const filters = container.querySelector<HTMLButtonElement>('button[aria-label="Filter tasks"]');
    await act(async () => filters!.click());
    const doneFilter = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Done",
    );
    await act(async () => doneFilter!.click());
    expect(container.textContent).toContain("File notes");
    const doneHeader = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.startsWith("Done ·"),
    );
    await act(async () => doneHeader!.click());
    expect(container.textContent).not.toContain("File notes");

    // Quick-adding a bulleted list in Tasks creates one separate task per job.
    ports.createAssistantTask.mockClear();
    ports.answerAssistantModelPick.mockReset();
    ports.answerAssistantModelPick.mockResolvedValue({
      _tag: "Success",
      value: { accepted: true },
    });
    ports.extraProviders = [];
    await act(async () => {
      ports.draft = { text: "- Clean disk\n- Send email", attachments: [] };
      for (const listener of ports.draftListeners) listener();
    });
    const sendButton = container.querySelector('button[aria-label="Send"]') as HTMLButtonElement;
    await act(async () => {
      sendButton.click();
    });
    expect(ports.createAssistantTask).toHaveBeenCalledTimes(2);
    expect(ports.createAssistantTask.mock.calls[0]?.[0]).toMatchObject({
      input: { title: "Clean disk" },
    });
    expect(ports.createAssistantTask.mock.calls[1]?.[0]).toMatchObject({
      input: { title: "Send email" },
    });

    await act(async () => {
      (
        container.querySelector(
          'header button[data-slot="back"][aria-label="Back to chat"]',
        ) as HTMLButtonElement
      ).click();
    });
    expect(container.querySelector('header button[data-slot="back"]')).toBeNull();
    expect(container.querySelector('header button[aria-label="Tasks"]')).toBeTruthy();
    expect(container.querySelector('button[aria-label="View all tasks"]')).toBe(chatCard);
    const reopen = container.querySelector<HTMLButtonElement>('header button[aria-label="Tasks"]');
    await act(async () => reopen!.click());
    expect(container.querySelector('input[placeholder="Search tasks…"]')).toBe(searchInput);
    expect(container.textContent).not.toContain("File notes");
  });

  it("renders the inline model & effort picker card, hides disabled providers, and submits the chosen target on Start", async () => {
    const threadId = ThreadId.make("thread:assistant-1");
    ports.extraProviders = [
      {
        instanceId: ProviderInstanceId.make("antigravity"),
        driver: ProviderDriverKind.make("antigravity"),
        displayName: "Antigravity",
        enabled: true,
        installed: true,
        availability: "available",
        status: "ready",
        auth: { status: "authenticated" },
        models: [
          {
            slug: "gemini-4-neon",
            name: "Gemini 4 Neon",
            isDefault: true,
            capabilities: {
              optionDescriptors: [
                {
                  id: "thought_level",
                  label: "Thought level",
                  type: "select",
                  role: "reasoning",
                  options: [
                    { id: "medium", label: "Medium" },
                    { id: "high", label: "High", isDefault: true },
                    { id: "xhigh", label: "Extra High" },
                  ],
                },
              ],
            },
          },
        ],
      },
      {
        instanceId: ProviderInstanceId.make("cursor"),
        driver: ProviderDriverKind.make("cursor"),
        displayName: "Cursor",
        enabled: false,
        installed: true,
        availability: "available",
        status: "ready",
        auth: { status: "authenticated" },
        models: [{ slug: "cursor-fast", name: "Cursor Fast", isDefault: true }],
      },
    ];
    ports.assistantTasks = {
      tasks: [],
      reminders: { status: "ok", listName: "AgentDock" },
      pendingModelPicks: [
        {
          id: "mpick:1",
          threadId,
          summary: "Refactor Assistant model picker",
          recommended: {
            providerInstanceId: ProviderInstanceId.make("antigravity"),
            model: "gemini-4-neon",
            options: [{ id: "thought_level", value: "high" }],
          },
          createdAt: "2026-12-14T10:00:00.000Z",
        },
      ],
    };

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });
    expect(container.textContent).toContain("Choose model & effort");
    expect(container.textContent).toContain("Refactor Assistant model picker");
    expect(container.textContent).toContain("Gemini 4 Neon");

    // Expand model picker and verify disabled Cursor provider is hidden.
    const modelButton = container.querySelector(
      'button[aria-label="Choose model"]',
    ) as HTMLButtonElement | null;
    expect(modelButton).toBeTruthy();
    await act(async () => {
      modelButton!.click();
    });
    expect(container.textContent).toContain("Claude Opus 4.6");
    expect(container.textContent).not.toContain("Cursor Fast");

    // Collapse model list and switch Antigravity effort to Extra High.
    await act(async () => {
      modelButton!.click();
    });
    const xhighButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Extra High",
    );
    expect(xhighButton).toBeTruthy();
    await act(async () => {
      xhighButton!.click();
    });

    const startButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Start",
    );
    expect(startButton).toBeTruthy();
    await act(async () => {
      startButton!.click();
    });

    expect(ports.answerAssistantModelPick).toHaveBeenCalledTimes(1);
    expect(ports.answerAssistantModelPick.mock.calls[0]?.[0]).toEqual({
      environmentId: EnvironmentId.make("mac"),
      input: {
        id: "mpick:1",
        decision: {
          type: "pick",
          providerInstanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-4-neon",
          options: [{ id: "thought_level", value: "xhigh" }],
        },
      },
    });
  });

  it("renders the monochrome AgentDockMark tinted with foreground color on morning briefing cards", async () => {
    const briefingJson = JSON.stringify({
      name: "Juho",
      summary: "Two priorities for this morning.",
      suggestions: [
        {
          taskId: "task-1",
          kind: "mail",
          title: "노출도 명단 학부사무실 제출",
          detail: "학부사무실에서 연구원 6명 명단을 요청했어요.",
          prompt: "노출도 명단 확인해줘",
        },
      ],
    });
    ports.visibleTurnItems = [
      {
        visibility: "visible",
        item: {
          type: "assistant_message",
          id: "item:briefing-1",
          startedAt: new Date(2026, 11, 15, 8, 30, 0).toISOString(),
          text: `\`\`\`agentdock-briefing\n${briefingJson}\n\`\`\``,
          streaming: false,
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
    ];

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    expect(container.textContent).toContain("Good morning, {name}!");
    expect(container.textContent).toContain("Two priorities for this morning.");
    expect(container.textContent).toContain("노출도 명단 학부사무실 제출");
    const mark = container.querySelector(
      '[data-testid="agentdock-mark"][data-color-class="accent-foreground"]',
    );
    expect(mark).toBeTruthy();
    expect(mark?.getAttribute("data-size")).toBe("32");
  });

  it("does not subscribe the screen or re-render AssistantFeed when the composer draft changes", async () => {
    ports.visibleTurnItems = [
      {
        visibility: "visible",
        item: {
          type: "user_message",
          id: "item:u-perf-1",
          messageId: "msg:u-perf-1",
          text: "Summarize today's mail",
          attachments: [],
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
      {
        visibility: "visible",
        item: {
          type: "assistant_message",
          id: "item:a-perf-1",
          text: "Here are your updates.",
          streaming: false,
        },
      } as unknown as OrchestrationV2ProjectedTurnItem,
    ];

    await act(async () => {
      root.render(<AssistantWorkspaceScreen />);
    });

    expect(ports.markdownRenders).toBe(1);
    expect(ports.draftListeners.size).toBe(0);

    const { setComposerDraftText } = await import("../../state/use-composer-drafts");
    for (const next of ["t", "ty", "typ", "typi", "typin", "typing a message"]) {
      await act(async () => {
        setComposerDraftText("assistant:1", next);
      });
    }

    expect(ports.markdownRenders).toBe(1);
  });
});
