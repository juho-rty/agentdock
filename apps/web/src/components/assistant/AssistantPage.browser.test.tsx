import {
  EnvironmentId,
  MessageId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { resetAssistantDraftStoreForTests } from "./assistantDraftStore";

const testState = vi.hoisted(() => ({
  onMarkdownRender: vi.fn(),
  startTask: vi.fn(async () => true),
  items: [] as ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  savedTasks: [
    {
      id: "report",
      title: "Write report",
      description: "Summarize the project.",
      status: "suggested",
      updatedAt: "2026-12-15T00:00:00Z",
      steps: [],
      updates: [],
      resources: [],
    },
    {
      id: "slides",
      title: "Prepare slides",
      description: "Illustrate the results.",
      status: "started",
      sourceMessageId: "item-59",
      updatedAt: "2026-12-15T00:00:00Z",
      steps: [],
      updates: [],
      resources: [],
    },
  ],
}));

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useSearch: (() => ({})) as never,
  useNavigate: (() => vi.fn(async () => undefined)) as never,
  useRouter: (() => ({ history: { back: vi.fn() } })) as never,
}));

function useTestView() {
  const [view, setView] = useState<"chat" | "tasks">("chat");
  return { view, setView };
}

vi.mock(import("./useWebPersistentAssistant"), () => ({
  useWebPersistentAssistant: (() => ({
    ...useTestView(),
    unreachableHost: null,
    canUseThisComputer: false,
    switchToThisComputer: vi.fn(),
    environmentId: EnvironmentId.make("env-assistant"),
    serverConfig: null,
    configs: new Map(),
    providersByEnvironment: new Map(),
    assistantProject: null,
    assistantModel: {
      instanceId: ProviderInstanceId.make("claude"),
      model: "claude-sonnet-5-5",
    },
    activeThreadId: ThreadId.make("thread-assistant"),
    activeThreadRef: {
      environmentId: EnvironmentId.make("env-assistant"),
      threadId: ThreadId.make("thread-assistant"),
    },
    activeThreadShell: null,
    visibleTurnItems: testState.items,
    pendingMessages: [],
    briefing: null,
    tasks: [],
    taskByChildKey: new Map(),
    pendingApprovals: [],
    pendingUserInputs: [],
    pendingModelPicks: [],
    respondingModelPickId: null,
    answerModelPick: vi.fn(),
    attentionCount: 0,
    activeTaskCount: 0,
    activeThreadBusy: false,
    routines: [],
    routineBusyId: null,
    assistantTasks: testState.savedTasks,
    reminders: null,
    taskBusyId: null,
    creatingTask: false,
    syncingReminders: false,
    createTask: vi.fn(async () => null),
    syncReminders: vi.fn(async () => undefined),
    suggestedTitles: {},
    suggestTaskTitles: vi.fn(),
    startTask: testState.startTask,
    setTaskDone: vi.fn(async () => undefined),
    toggleTaskStep: vi.fn(async () => undefined),
    addStepToCalendar: vi.fn(async () => undefined),
    deleteTask: vi.fn(async () => false),
    addTasksFromText: vi.fn(async () => []),
    draftKey: "env-assistant",
    hasMoreHistory: false,
    loadingHistory: false,
    historyError: null,
    loadEarlierHistory: vi.fn(async () => undefined),
    error: null,
    clearError: vi.fn(),
    respondingApprovalId: null,
    respondingUserInputId: null,
    sendText: vi.fn(async () => ThreadId.make("thread-assistant")),
    respondToApproval: vi.fn(async () => undefined),
    respondToUserInput: vi.fn(async () => undefined),
    dismissUserInput: vi.fn(async () => undefined),
    stopActiveTurn: vi.fn(async () => undefined),
    stopTask: vi.fn(async () => undefined),
    togglePresetRoutine: vi.fn(async () => undefined),
    toggleRoutineEnabled: vi.fn(async () => undefined),
    runRoutineNow: vi.fn(async () => true),
    deleteRoutine: vi.fn(async () => undefined),
    hasConnectedHosts: true,
    turnedOff: false,
  })) as never,
}));

vi.mock(import("../ChatMarkdown"), async () => {
  const { memo } = await import("react");
  return {
    default: memo(function MockChatMarkdown(props: { readonly text: string }) {
      testState.onMarkdownRender();
      return <div data-testid="markdown-row">{props.text}</div>;
    }),
  };
});

import { AssistantPage } from "./AssistantPage";

function makeAssistantItems(count: number): ReadonlyArray<OrchestrationV2ProjectedTurnItem> {
  const createdAt = DateTime.makeUnsafe("2026-12-15T00:00:00.000Z");
  const threadId = ThreadId.make("thread-assistant");
  return Array.from({ length: count }, (_, index) => ({
    position: index,
    visibility: "local" as const,
    sourceThreadId: threadId,
    sourceItemId: TurnItemId.make(`item-${index}`),
    item: {
      id: TurnItemId.make(`item-${index}`),
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: index,
      status: "completed" as const,
      title: null,
      startedAt: createdAt,
      completedAt: createdAt,
      updatedAt: createdAt,
      type: "assistant_message" as const,
      messageId: MessageId.make(`msg-${index}`),
      text: `Message ${index}`,
      streaming: false,
    },
  }));
}

describe("AssistantPage", () => {
  it("preserves long feeds and their scroll position across Tasks without rerendering markdown while typing", async () => {
    resetAssistantDraftStoreForTests();
    testState.onMarkdownRender.mockClear();
    testState.startTask.mockClear();
    testState.items = makeAssistantItems(60);
    await page.viewport(1280, 900);

    await using screen = await render(
      <SidebarProvider className="h-dvh min-h-0">
        <AssistantPage />
      </SidebarProvider>,
      { router: "/assistant" },
    );

    await expect.element(screen.getByText("Message 59")).toBeVisible();
    expect(screen.container.textContent).not.toContain("Message 0");
    expect(testState.onMarkdownRender).toHaveBeenCalledTimes(40);

    const textbox = screen.getByRole("textbox", { name: "Message Assistant" });
    await userEvent.click(textbox);
    await userEvent.type(textbox, "hello");

    expect((textbox.element() as HTMLTextAreaElement).value).toBe("hello");
    expect(testState.onMarkdownRender).toHaveBeenCalledTimes(40);

    await userEvent.click(screen.getByRole("button", { name: "Load earlier turns" }));
    const firstMessage = screen.getByText("Message 0");
    await expect.element(firstMessage).toBeVisible();
    expect(testState.onMarkdownRender).toHaveBeenCalledTimes(60);

    const history = firstMessage.element().closest<HTMLElement>(".overflow-y-auto")!;
    history.scrollTop = history.scrollHeight;
    history.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
    history.scrollTop = 120;
    expect(history.scrollTop).toBe(120);
    await userEvent.click(screen.getByRole("button", { name: "Tasks" }));
    await expect.element(firstMessage).not.toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Search tasks" }));
    const search = screen.getByPlaceholder("Search tasks…");
    await userEvent.type(search, "report");
    await userEvent.click(screen.getByRole("button", { name: "Back to chat" }));
    await expect.element(firstMessage).toBeVisible();
    expect(history.scrollTop).toBe(120);
    expect(testState.onMarkdownRender).toHaveBeenCalledTimes(60);
    await userEvent.click(screen.getByRole("button", { name: "Tasks" }));
    await expect.element(search).toHaveValue("report");
    await userEvent.click(screen.getByRole("button", { name: "Start", exact: true }));
    await expect.element(firstMessage).toBeVisible();
    await vi.waitFor(() => {
      expect(history.scrollTop + history.clientHeight).toBeGreaterThanOrEqual(
        history.scrollHeight - 1,
      );
    });
    await userEvent.click(screen.getByRole("button", { name: "Open", exact: true }));
    expect(testState.startTask).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ task: expect.objectContaining({ id: "report" }) }),
    );
  });
});
