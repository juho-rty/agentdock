import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import { EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { uuidv4 } from "../../lib/uuid";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import {
  assistantDraftKey,
  clearComposerDraft,
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  removeComposerDraftAttachment,
  scheduleUnusedComposerAttachmentCleanup,
  setComposerDraftText,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { assistantIntent, type AssistantIntent } from "@t3tools/shared/assistantRouting";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { KeyboardController } from "react-native-keyboard-controller";

import type { ComposerEditorHandle } from "../../components/ComposerEditor";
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
import { chooseAgentProject, suggestSources, type AssistantSource } from "./assistantRouting";
import { destinationKey, useAssistantCatalog, type Destination } from "./useAssistantCatalog";
import { useAssistantDelivery, type Host } from "./useAssistantDelivery";

type Pane = "main" | "history";
type Handoff = "agent" | "chat";
export type Proposal = {
  readonly mode: Handoff;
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

type Draft = ReturnType<typeof getComposerDraftSnapshot>;

function draftText(draft: Draft) {
  const refs = new Set(
    draft.context?.records
      .filter((r) => r.kind === "image" || r.kind === "file")
      .map((r) => r.contextId),
  );
  const request = replaceComposerContextReferences(draft.text, (ref) =>
    refs.has(ref.contextId) ? "" : ref.source,
  ).trim();
  const text = [request, ...draft.attachments.map((file) => file.name)].filter(Boolean).join("\n");
  return { request, text };
}

function draftMessage(draft: Draft) {
  // The id keys the message row from Send until its reply is saved under it.
  return { id: uuidv4(), ...draftText(draft), draft };
}

type Submission = ReturnType<typeof draftMessage>;

/** A sent message shown in the conversation until its reply is saved. */
export type PendingTurn = {
  readonly id: string;
  readonly request: string;
  readonly searching: boolean;
  readonly proposal: Proposal | null;
};
type Pending = PendingTurn & { readonly submission: Submission };

function destinations(all: readonly Destination[], mode: AssistantIntent["mode"]) {
  return all.filter((d) =>
    mode === "agent" ? d.kind === "scratch" || d.kind === "project" : d.kind === mode,
  );
}

const preferredHost = process.env.EXPO_PUBLIC_AGENTDOCK_ASSISTANT_ENVIRONMENT;

export function useAssistantConversation(workspace: boolean, initial?: ScopedThreadRef) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const editorRef = useRef<ComposerEditorHandle | null>(null);
  const [pane, setPane] = useState<Pane>("main");
  const [draftKey] = useState(() => assistantDraftKey(uuidv4()));
  const draft = useComposerDraft(draftKey);
  const setText = (value: string) => setComposerDraftText(draftKey, value);
  // Files of a sent message leave the draft at Send; they are released once its reply settles.
  const sentFiles = useRef<readonly DraftComposerAttachment[]>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discard unpublished private drafts and in-flight files and abort their native pickers when their screen leaves
  useEffect(
    () => () => {
      clearComposerDraft(draftKey);
      scheduleUnusedComposerAttachmentCleanup(sentFiles.current);
    },
    [draftKey],
  );
  const [selected, setSelected] = useState<string | null | undefined>(initial ? null : undefined);
  // Changes only when the person switches conversations, so a reply lands in the same list.
  const [listKey, setListKey] = useState(0);
  // The message last sent in this list, kept at the top while its reply fills in below it.
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [initialSource, setInitialSource] = useState(initial ?? null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [planning, setPlanning] = useState<{
    readonly intent: AssistantIntent;
    readonly submission: Submission;
  } | null>(null);
  const history = useAssistantHistory();
  const active =
    selected === undefined
      ? (history.conversations[0] ?? null)
      : (history.conversations.find((c) => c.id === selected) ?? null);
  const query = planning?.intent.query ?? "";
  const data = useAssistantCatalog(query, !!initialSource || !!query, gt("Scratch"), !!query);
  const initialRow = initialSource
    ? (data.catalog.get(scopedThreadKey(initialSource.environmentId, initialSource.threadId)) ??
      null)
    : null;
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
  // The computer this conversation or build answers through, named when it is not connected.
  const pinned = !host && hostId ? (data.computers.get(hostId) ?? null) : null;
  const reconnecting = pinned?.phase === "connecting" || pinned?.phase === "reconnecting";
  const text = draftText(draft).text;
  const proposal = pending?.proposal ?? null;
  const target = proposal?.destination ?? null;
  const targetMissing =
    !!proposal &&
    !destinations(data.destinations, proposal.mode).some(
      (d) =>
        destinationKey(d) === destinationKey(proposal.destination) &&
        d.project?.workspaceRoot === proposal.destination.project?.workspaceRoot,
    );
  const delivery = useAssistantDelivery(workspace, target);
  const prior = promptHistory(active);
  const busy = delivery.busy || !!planning || !!pending;
  const unavailable = gt("Check the connection and permissions, then try again.");
  const failed = gt("Could not send the message. Try again.");
  const attachmentActions = useComposerAttachmentActions({
    draftKey,
    serverConfig: config,
    imagesOnly: true,
    locked: busy || !history.ready,
  });
  // A thread opened from its menu may still be loading from the archive.
  const sendDisabled =
    busy || !history.ready || !host || (!!initialSource && !initialRow && data.archiveLoading);

  // Like the thread screen: blur the editor, and lower a keyboard it no longer owns.
  function collapseComposer() {
    editorRef.current?.blur();
    void KeyboardController.dismiss();
  }
  function show(next: Pane) {
    collapseComposer();
    delivery.setError(null);
    setPane(next);
  }
  function reset(id: string | null) {
    setSelected(id);
    setListKey((key) => key + 1);
    setAnchorId(null);
    setInitialSource(null);
    clearComposerDraft(draftKey);
    show("main");
  }
  function open(ref: ScopedThreadRef) {
    collapseComposer();
    selectDetail({
      name: "Thread",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  }
  // Puts an unanswered message back in the composer, merged with anything typed since.
  function restore(submission: Submission, error: string | null) {
    setPending(null);
    setPlanning(null);
    sentFiles.current = [];
    if (error) delivery.setError(error);
    const { text, attachments, context } = submission.draft;
    void mergeComposerDraftContent(draftKey, {
      text,
      attachments,
      ...(context ? { context } : {}),
    });
  }
  function save(
    submission: Submission,
    excerpts: readonly AssistantExcerpt[],
    answer: string,
    handoff?: AssistantTurn["handoff"],
  ) {
    if (!host) return restore(submission, unavailable);
    const refs = modelSources(excerpts);
    const next = saveAssistantTurn(host, active, {
      id: submission.id,
      request: submission.text,
      answer,
      links: excerpts.map(({ source }, i) => ({
        environmentId: source.environmentId,
        threadId: source.id,
        label: refs[i]!.title,
      })),
      ...(handoff ? { handoff } : {}),
    });
    scheduleUnusedComposerAttachmentCleanup(submission.draft.attachments);
    sentFiles.current = [];
    setSelected(next.id);
    setInitialSource(null);
    setPending(null);
  }
  function propose(mode: Handoff, excerpts: readonly AssistantExcerpt[], submission: Submission) {
    const destination = computer
      ? chooseDestination(
          destinations(data.destinations, mode),
          submission.request,
          excerpts.map((e) => e.source),
          computer.environmentId,
        )
      : null;
    if (!destination) return restore(submission, unavailable);
    setPending({
      id: submission.id,
      request: submission.text,
      submission,
      searching: false,
      proposal: { mode, excerpts, destination },
    });
  }
  async function ask(excerpts: readonly AssistantExcerpt[], submission: Submission) {
    if (!host) return restore(submission, unavailable);
    const reply = await delivery.ask(
      host,
      submission.request,
      prior,
      excerpts,
      submission.draft.attachments,
    );
    if (!reply) return restore(submission, null);
    if (reply.action === "answer" && reply.answer.trim()) {
      save(submission, excerpts, reply.answer.trim());
      return;
    }
    const intent = assistantIntent(reply, submission.request);
    if (!intent || (excerpts.length && intent.mode === "assistant"))
      return restore(submission, failed);
    if (!delivery.focused()) return restore(submission, null);
    if (intent.recall && !excerpts.length) {
      setPending((current) => current && { ...current, searching: true });
      setPlanning({ intent, submission });
      return;
    }
    if (intent.mode === "assistant") return restore(submission, failed);
    propose(intent.mode, excerpts, submission);
  }
  // Reads the found conversations, then answers from them or proposes the task.
  async function gather(
    rows: readonly AssistantSource[],
    mode: AssistantIntent["mode"],
    submission: Submission,
  ) {
    const excerpts = await delivery.read(rows);
    if (!excerpts) return restore(submission, null);
    if (mode === "assistant") return ask(excerpts, submission);
    propose(mode, excerpts, submission);
  }
  async function submit(submission: Submission, recall?: AssistantIntent) {
    collapseComposer();
    delivery.setError(null);
    // The message moves into the conversation at once, like a sent chat message.
    clearComposerDraftContent(draftKey, { deferAttachmentCleanup: true });
    sentFiles.current = submission.draft.attachments;
    setAnchorId(submission.id);
    setPending({
      id: submission.id,
      request: submission.text,
      submission,
      searching: !!recall,
      proposal: null,
    });
    if (recall) return setPlanning({ intent: recall, submission });
    if (!initialSource) return ask([], submission);
    if (!initialRow) return restore(submission, unavailable);
    return gather([initialRow], "assistant", submission);
  }
  async function send(_action?: unknown, stillSendable?: () => boolean) {
    if (sendDisabled || stillSendable?.() === false) return null;
    const submission = draftMessage(getComposerDraftSnapshot(draftKey));
    if (!submission.text) return null;
    await submit(submission);
    return null;
  }
  // Suggestions already know which conversations to read, so they skip routing.
  function shortcut(recall: "recent" | "attention") {
    if (sendDisabled || initialSource) return;
    const request =
      recall === "attention"
        ? gt("Which conversations are waiting for my input?")
        : gt("Summarize my recent conversations and list the next steps.");
    const { context: _context, ...rest } = getComposerDraftSnapshot(draftKey);
    void submit(draftMessage({ ...rest, text: request, attachments: [] }), {
      mode: "assistant",
      recall,
      query: "",
    });
  }
  async function start() {
    if (!pending?.proposal || !host || targetMissing || delivery.busy || !delivery.ready) return;
    const { submission } = pending;
    const { mode, excerpts } = pending.proposal;
    const notes = excerpts.length
      ? transferNotes([], excerpts, { user: gt("You"), assistant: gt("Assistant") })
      : "";
    const result = await delivery.transfer(host, mode, submission.draft, excerpts, notes);
    if (result) save(submission, excerpts, "", result);
  }
  function edit() {
    if (!pending?.proposal || delivery.busy) return;
    restore(pending.submission, null);
    editorRef.current?.focus();
  }
  const finishSearch = useEffectEvent(() => {
    if (!planning) return;
    const { intent, submission } = planning;
    setPlanning(null);
    if (!delivery.focused()) return restore(submission, null);
    const rows = suggestSources(intent, data.matches);
    if (rows.length) return void gather(rows, intent.mode, submission);
    if (intent.mode !== "assistant") return propose(intent.mode, [], submission);
    save(
      submission,
      [],
      intent.recall === "attention"
        ? gt("No conversations are waiting for your input.")
        : intent.recall === "search"
          ? gt("I couldn't find a conversation about “{topic}”.", { topic: intent.query })
          : gt("I couldn't find any recent conversations."),
    );
  });
  const searchPending =
    planning?.intent.recall === "search" && (data.searchPending || data.archiveLoading);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wait for submitted searches to register older hits before reading their sources
  useEffect(() => {
    if (!planning || searchPending) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) finishSearch();
    });
    return () => {
      cancelled = true;
    };
  }, [planning, searchPending]);

  return {
    pane,
    show,
    open,
    reset,
    text,
    setText,
    active,
    listKey,
    anchorId,
    history,
    pending: pending
      ? {
          id: pending.id,
          request: pending.request,
          searching: pending.searching,
          proposal: pending.proposal,
        }
      : null,
    about: initialSource ? (initialRow?.title ?? null) : null,
    shortcut,
    sendDisabled,
    send,
    start,
    edit,
    startDisabled: !host || targetMissing || delivery.busy || !delivery.ready,
    draftKey,
    editorRef,
    collapseComposer,
    attachmentActions,
    removeAttachment: (id: string) => removeComposerDraftAttachment(draftKey, id),
    environmentId,
    config,
    busy,
    // A short reconnect, such as on returning to the app, is not an error.
    notice:
      pinned && reconnecting && history.ready
        ? gt("Connecting to {computer}…", { computer: pinned.label })
        : null,
    error:
      delivery.error ??
      (targetMissing
        ? unavailable
        : !host && history.ready && !reconnecting
          ? pinned && pinned.phase !== "connected"
            ? gt("{computer} is offline. Try again when it reconnects.", {
                computer: pinned.label,
              })
            : gt("Connect a computer with the latest AgentDock and Claude Sonnet.")
          : null),
  };
}
