import { EnvironmentId, MessageId, ThreadId, TurnItemId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AssistantComposer } from "./AssistantComposer";
import { AssistantFeed } from "./AssistantPage";
import { resetAssistantDraftStoreForTests } from "./assistantDraftStore";
import { buildAssistantFeedRows, type AssistantFeedRow } from "./assistantPage.logic";
import { useStickToBottom } from "./useStickToBottom";

vi.mock("~/components/ChatMarkdown", async () => {
  const { memo } = await import("react");
  return {
    default: memo(function MockChatMarkdown(props: { readonly text: string }) {
      return <div data-testid="markdown-row">{props.text}</div>;
    }),
  };
});

const ENVIRONMENT_ID = EnvironmentId.make("env-assistant");
const THREAD_ID = ThreadId.make("thread-assistant");
const DRAFT_KEY = String(ENVIRONMENT_ID);

function makeRows(count: number): ReadonlyArray<AssistantFeedRow> {
  const createdAt = DateTime.makeUnsafe("2026-12-15T00:00:00.000Z");
  const items = Array.from({ length: count }, (_, index) => ({
    position: index,
    visibility: "local" as const,
    sourceThreadId: THREAD_ID,
    sourceItemId: TurnItemId.make(`item-${index}`),
    item: {
      id: TurnItemId.make(`item-${index}`),
      threadId: THREAD_ID,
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
  return buildAssistantFeedRows({
    items,
    environmentId: ENVIRONMENT_ID,
    taskByChildKey: new Map(),
    pending: [],
  });
}

function Harness(props: {
  readonly rows: ReadonlyArray<AssistantFeedRow>;
  readonly onFeedRender: () => void;
  readonly onSend: (text: string) => Promise<boolean>;
}) {
  const {
    attachScroll,
    attachContent,
    preserveScrollDuring,
    capturePrependAnchor,
    restorePrependAnchor,
  } = useStickToBottom();
  const noop = () => {};
  const noopApproval = async () => undefined;
  return (
    <div style={{ display: "flex", flexDirection: "column", height: 500 }}>
      <div ref={attachScroll} style={{ flex: 1, overflowY: "auto" }}>
        <div ref={attachContent}>
          <FeedProbe onRender={props.onFeedRender} />
          <AssistantFeed
            threadKey={String(THREAD_ID)}
            rows={props.rows}
            environmentId={ENVIRONMENT_ID}
            workspaceRoot={undefined}
            activeThreadRef={{ environmentId: ENVIRONMENT_ID, threadId: THREAD_ID }}
            tasksAvailable={false}
            ready
            savedTaskById={new Map()}
            manualLinkedTasksByMessageId={new Map()}
            doneTaskIds={new Set()}
            taskBusyId={null}
            respondingApprovalId={null}
            liveStatusLabel={null}
            startBriefing={{ name: null, summary: "", suggestions: [] }}
            hasMoreHistory={false}
            loadingHistory={false}
            historyError={null}
            onLoadEarlierHistory={noop}
            capturePrependAnchor={capturePrependAnchor}
            restorePrependAnchor={restorePrependAnchor}
            onOpenDetail={noop}
            onOpenSuggestion={noop}
            onOpenThread={noop}
            onOpenMessageAddTask={noop}
            onStartSavedTask={noop}
            onSetTaskDone={noop}
            onRequestDeleteTask={noop}
            onStopTask={noop}
            onRespondApproval={noopApproval}
            onExpandImage={noop}
          />
        </div>
      </div>
      <AssistantComposer
        environmentId={ENVIRONMENT_ID}
        projectId={null}
        view="chat"
        preserveScrollDuring={preserveScrollDuring}
        draftKey={DRAFT_KEY}
        placeholder="Message"
        busy={false}
        waitingOnUser={false}
        rows={props.rows}
        onSend={(text) => props.onSend(text)}
        onVoiceSend={async () => true}
        onVoiceStart={noop}
        onStop={noop}
      />
    </div>
  );
}

function FeedProbe(props: { readonly onRender: () => void }) {
  props.onRender();
  return null;
}

describe("AssistantComposer and windowed AssistantFeed", () => {
  it("windows long feeds to the newest 40 rows and keeps feed renders untouched while typing", async () => {
    resetAssistantDraftStoreForTests();
    const rows = makeRows(60);
    let harnessRenders = 0;
    const onSend = vi.fn(async () => true);

    // Component integration harness only needs local draft and scroll state.
    await using screen = await render(
      <Harness
        rows={rows}
        onFeedRender={() => {
          harnessRenders += 1;
        }}
        onSend={onSend}
      />,
    );

    await expect.element(screen.getByText("Message 59")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Load earlier turns" })).toBeVisible();
    expect(screen.getByText("Message 0").query()).toBeNull();
    const initialRenders = harnessRenders;

    const textbox = screen.getByRole("textbox", { name: "Message Assistant" });
    await userEvent.click(textbox);
    await userEvent.type(textbox, "hello assistant");
    await expect.element(textbox).toHaveValue("hello assistant");
    expect(harnessRenders).toBe(initialRenders);

    await userEvent.click(screen.getByRole("button", { name: "Load earlier turns" }));
    await expect.element(screen.getByText("Message 0")).toBeVisible();
  });

  it("sends typed drafts on Enter and restores draft when sending fails", async () => {
    resetAssistantDraftStoreForTests();
    const rows = makeRows(3);
    let resolveSend = false;
    const { restoreAssistantDraftText, setAssistantDraftText } =
      await import("./assistantDraftStore");
    const onSend = vi.fn(async (text: string) => {
      setAssistantDraftText(DRAFT_KEY, "");
      if (!resolveSend) {
        restoreAssistantDraftText(DRAFT_KEY, text);
        return false;
      }
      return true;
    });

    // Component integration harness only tests draft submit/restore behavior.
    await using screen = await render(
      <Harness rows={rows} onFeedRender={() => {}} onSend={onSend} />,
    );

    const textbox = screen.getByRole("textbox", { name: "Message Assistant" });
    await userEvent.click(textbox);
    await userEvent.type(textbox, "retry me{Enter}");
    expect(onSend).toHaveBeenCalledWith("retry me");
    await expect.element(textbox).toHaveValue("retry me");

    resolveSend = true;
    await userEvent.type(textbox, "{Enter}");
    expect(onSend).toHaveBeenCalledTimes(2);
    await expect.element(textbox).toHaveValue("");
  });
});
