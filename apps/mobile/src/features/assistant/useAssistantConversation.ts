import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import { EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { uuidv4 } from "../../lib/uuid";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import {
  assistantDraftKey,
  clearComposerDraft,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  setComposerDraftText,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { assistantIntent, type AssistantIntent } from "@t3tools/shared/assistantRouting";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Keyboard } from "react-native";

import { assistantClaude } from "../../lib/assistantClaude";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { type AssistantExcerpt, modelSources, transferNotes } from "./assistantContext";
import {
  promptHistory,
  saveAssistantTurn,
  useAssistantHistory,
  type AssistantTurn,
} from "./assistantHistory";
import {
  chooseAgentProject,
  sourceKey,
  suggestSources,
  type AssistantSource,
} from "./assistantRouting";
import { destinationKey, useAssistantCatalog, type Destination } from "./useAssistantCatalog";
import { useAssistantDelivery, type Host } from "./useAssistantDelivery";

type Pane = "main" | "sources" | "history" | "attention" | "review";
type Review = {
  readonly mode: AssistantIntent["mode"];
  readonly excerpts: readonly AssistantExcerpt[];
  readonly destination: Destination;
};

export function chooseDestination(
  targets: readonly Destination[],
  request: string,
  sources: readonly AssistantSource[],
  host: EnvironmentId,
) {
  const local = targets.filter((target) => target.environmentId === host);
  const chat = local.find((target) => target.kind === "chat");
  if (chat) return chat;
  const scratch = local.find((target) => target.kind === "scratch");
  const projects = local.flatMap((d) => (d.kind === "project" && d.project ? [d.project] : []));
  const project = chooseAgentProject(projects, request, sources);
  return local.find((d) => d.project && d.project === project) ?? scratch ?? null;
}

function draftMessage(draft: ReturnType<typeof getComposerDraftSnapshot>) {
  const refs = new Set(
    draft.context?.records
      .filter((r) => r.kind === "image" || r.kind === "file")
      .map((r) => r.contextId),
  );
  const request = replaceComposerContextReferences(draft.text, (ref) =>
    refs.has(ref.contextId) ? "" : ref.source,
  ).trim();
  const text = [request, ...draft.attachments.map((file) => file.name)].filter(Boolean).join("\n");
  return { request, text, draft };
}

type Submission = ReturnType<typeof draftMessage>;

function destinations(all: readonly Destination[], mode: AssistantIntent["mode"]) {
  return all.filter((d) =>
    mode === "agent" ? d.kind === "scratch" || d.kind === "project" : d.kind === mode,
  );
}

const preferredHost = process.env.EXPO_PUBLIC_AGENTDOCK_ASSISTANT_ENVIRONMENT;

export function useAssistantConversation(workspace: boolean, initial?: ScopedThreadRef) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const [pane, setPane] = useState<Pane>("main");
  const [draftKey] = useState(() => assistantDraftKey(uuidv4()));
  const draft = useComposerDraft(draftKey);
  const setText = (value: string) => setComposerDraftText(draftKey, value);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discard unpublished private drafts and abort their native pickers when their screen leaves
  useEffect(() => () => clearComposerDraft(draftKey), [draftKey]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null | undefined>(initial ? null : undefined);
  const [initialSource, setInitialSource] = useState(initial ?? null);
  const [pinned, setPinned] = useState<readonly AssistantSource[]>([]);
  const [selection, setSelection] = useState<readonly AssistantSource[]>([]);
  const [planning, setPlanning] = useState<AssistantIntent | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [includeHistory, setIncludeHistory] = useState(false);
  const history = useAssistantHistory();
  const active =
    selected === undefined
      ? (history.conversations[0] ?? null)
      : (history.conversations.find((c) => c.id === selected) ?? null);
  const searching = pane === "sources";
  const data = useAssistantCatalog(
    searching ? query : (planning?.query ?? ""),
    searching || !!initialSource || !!planning?.query || pinned.some((s) => s.archived),
    gt("Scratch"),
    searching || !!planning?.query,
  );
  const initialRow = initialSource
    ? data.catalog.get(scopedThreadKey(initialSource.environmentId, initialSource.threadId))
    : null;
  const sources = initialRow ? [initialRow] : pinned;
  const hosts = destinations(data.destinations, "assistant").filter((d) => {
    const config = data.configs.get(d.environmentId);
    return config?.assistantReplies && assistantClaude(config, null);
  });
  // A build can pin a default computer. Never reroute its messages silently
  // when offline, or continue an existing conversation on a different account.
  const hostId =
    active?.environmentId ?? (preferredHost ? EnvironmentId.make(preferredHost) : null);
  const computer = hostId ? hosts.find((d) => d.environmentId === hostId) : hosts[0];
  const environmentId =
    hostId ?? computer?.environmentId ?? data.destinations[0]?.environmentId ?? null;
  const config = environmentId ? (data.configs.get(environmentId) ?? null) : null;
  const model = assistantClaude(
    config,
    null,
    null,
    active ? { instanceId: active.instanceId, model: active.model } : null,
  );
  const allowed = useAtomValue(
    serverEnvironment.assistantReply.permissionAtom(computer?.environmentId ?? null),
  );
  const host: Host | null =
    computer && model && allowed ? { environmentId: computer.environmentId, ...model } : null;
  const current = draftMessage(draft);
  const text = current.text;
  const targets = review ? destinations(data.destinations, review.mode) : [];
  const target = review?.destination ?? null;
  const targetMissing =
    !!target &&
    !targets.some(
      (d) =>
        destinationKey(d) === destinationKey(target) &&
        d.project?.workspaceRoot === target.project?.workspaceRoot,
    );
  const delivery = useAssistantDelivery(workspace, target?.kind === "assistant" ? null : target);
  const waitingThreads = data.matches.filter((row) => row.attention && !row.archived);
  const prior = promptHistory(active);
  const notes =
    review && review.mode !== "assistant"
      ? transferNotes(includeHistory ? prior : [], review.excerpts, {
          user: gt("You"),
          assistant: gt("Assistant"),
        })
      : "";
  const busy = delivery.busy || !!planning;
  const unavailable = gt("Check the connection and permissions, then try again.");
  const inaccessible =
    (!!initialSource && !initialRow) || sources.some((s) => !data.readable.has(s.environmentId));
  const attachmentActions = useComposerAttachmentActions({
    draftKey,
    serverConfig: config,
    imagesOnly: true,
    locked: busy || !history.ready,
  });
  const sendDisabled = busy || !history.ready || !host || inaccessible;

  function pin(rows: readonly AssistantSource[]) {
    setInitialSource(null);
    setPinned(rows);
  }
  function show(next: Pane) {
    Keyboard.dismiss();
    delivery.setError(null);
    if (next === "sources") {
      setSelection(sources);
      setQuery("");
    }
    setPane(next);
  }
  function back() {
    if (busy) return;
    if (review) pin(review.excerpts.map((e) => e.source));
    setReview(null);
    setIncludeHistory(false);
    show("main");
  }
  function reset(id: string | null) {
    setSelected(id);
    clearComposerDraft(draftKey);
    setReview(null);
    setIncludeHistory(false);
    setPlanning(null);
    pin([]);
    show("main");
  }
  function open(ref: ScopedThreadRef) {
    Keyboard.dismiss();
    selectDetail({
      name: "Thread",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  }
  function save(
    submission: Submission,
    excerpts: readonly AssistantExcerpt[],
    answer: string,
    handoff?: AssistantTurn["handoff"],
  ) {
    if (!host) return;
    const refs = modelSources(excerpts);
    const next = saveAssistantTurn(host, active, {
      request: submission.text,
      answer,
      links: excerpts.map(({ source }, i) => ({
        environmentId: source.environmentId,
        threadId: source.id,
        label: refs[i]!.title,
      })),
      ...(handoff ? { handoff } : {}),
    });
    reset(next.id);
  }
  function propose(
    mode: Review["mode"],
    excerpts: readonly AssistantExcerpt[],
    submission: Submission,
  ) {
    if (!computer) return;
    const destination =
      mode === "assistant"
        ? computer
        : chooseDestination(
            destinations(data.destinations, mode),
            submission.request,
            excerpts.map((e) => e.source),
            computer.environmentId,
          );
    if (!destination) return delivery.setError(unavailable);
    setReview({ mode, excerpts, destination });
    show("review");
  }
  async function ask(excerpts: readonly AssistantExcerpt[], submission: Submission) {
    if (!host) return;
    const reply = await delivery.ask(
      host,
      submission.request,
      prior,
      excerpts,
      submission.draft.attachments,
    );
    if (!reply) return;
    if (reply.action === "answer" && reply.answer.trim()) {
      save(submission, excerpts, reply.answer.trim());
      return;
    }
    if (!delivery.focused()) return;
    const intent = assistantIntent(reply, submission.request);
    if (!intent || (excerpts.length && intent.mode === "assistant")) {
      delivery.setError(gt("Could not send the message. Try again."));
      return;
    }
    if (intent.recall && !excerpts.length) setPlanning(intent);
    else propose(intent.mode, excerpts, submission);
  }
  async function prepare(
    rows: readonly AssistantSource[],
    mode: Review["mode"],
    submission = current,
  ) {
    const excerpts = await delivery.read(rows);
    if (excerpts && delivery.focused()) propose(mode, excerpts, submission);
  }
  async function send(_action?: unknown, stillSendable?: () => boolean) {
    if (sendDisabled || stillSendable?.() === false) return null;
    const submission = draftMessage(getComposerDraftSnapshot(draftKey));
    if (!submission.text) return null;
    Keyboard.dismiss();
    if (sources.length) await prepare(sources, "assistant", submission);
    else await ask([], submission);
    return null;
  }
  async function confirm() {
    if (!review || !host || !target || targetMissing || busy || !delivery.ready) return;
    if (review.mode === "assistant") return ask(review.excerpts, current);
    const result = await delivery.transfer(host, review.mode, draft, review.excerpts, notes);
    if (result) save(current, review.excerpts, "", result);
  }
  const finishSearch = useEffectEvent(() => {
    if (!planning) return;
    setPlanning(null);
    if (!delivery.focused()) return;
    const rows = suggestSources(planning, data.matches);
    if (!rows.length) {
      show(planning.recall === "attention" ? "attention" : "sources");
      setQuery(planning.query);
      return;
    }
    pin(rows);
    void prepare(rows, planning.mode);
  });
  const pending = planning?.recall === "search" && (data.searchPending || data.archiveLoading);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wait for submitted searches to register older hits before previewing their sources
  useEffect(() => {
    if (!planning || pending) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) finishSearch();
    });
    return () => {
      cancelled = true;
    };
  }, [planning, pending]);

  function shortcut(attention: boolean) {
    show("main");
    setText(
      attention
        ? gt("Which conversations are waiting for my input?")
        : gt("Summarize my recent conversations and list the next steps."),
    );
    pin(
      suggestSources(
        { mode: "assistant", query: "", recall: attention ? "attention" : "recent" },
        data.matches,
      ),
    );
  }
  return {
    pane,
    show,
    back,
    open,
    reset,
    text,
    setText,
    active,
    history,
    review,
    includeHistory,
    setIncludeHistory,
    notes,
    query,
    setQuery,
    selection,
    setSelection,
    data,
    waitingThreads,
    shortcut,
    sources,
    sendDisabled,
    send,
    confirm,
    confirmDisabled: !host || targetMissing || !delivery.ready,
    draftKey,
    attachmentActions,
    removeAttachment: (id: string) => removeComposerDraftAttachment(draftKey, id),
    environmentId,
    config,
    connected: !!computer,
    target,
    busy,
    error:
      delivery.error ??
      (targetMissing
        ? unavailable
        : inaccessible && !data.archiveLoading
          ? gt("A conversation could not be read. Remove it or try again.")
          : !host && history.ready
            ? gt("Connect a computer with the latest AgentDock and Claude Sonnet.")
            : null),
    acceptSelection: () => {
      pin(selection);
      show("main");
    },
    removeSource: (row: AssistantSource) =>
      pin(sources.filter((s) => sourceKey(s) !== sourceKey(row))),
  };
}
