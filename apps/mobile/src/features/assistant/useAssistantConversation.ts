import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentSessionAnswered } from "../../state/session";
import {
  type AssistantMailDraft,
  type AssistantRequest,
  type AssistantSentMail,
  EnvironmentId,
  isAssistantMailReady,
  type ModelSelection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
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
import { resolveThreadFeedSubmissionAnchor } from "../threads/thread-feed-scroll-position";
import { type AssistantExcerpt, modelSources, transferNotes } from "./assistantContext";
import {
  promptHistory,
  saveAssistantTurn,
  useAssistantHistory,
  type AssistantTurn,
} from "./assistantHistory";
import { chooseAgentProject, suggestSources, type AssistantSource } from "./assistantRouting";
import {
  destinationKey,
  useAssistantCatalog,
  type AssistantProjectChoice,
  type Destination,
} from "./useAssistantCatalog";
import { useAssistantDelivery, type Host } from "./useAssistantDelivery";

type Pane = "main" | "history";
type Handoff = "agent" | "chat";
export type Proposal = {
  readonly mode: Handoff;
  readonly excerpts: readonly AssistantExcerpt[];
  readonly destination: Destination;
};
/** An email Claude drafted, waiting for the person to send, edit or drop it. */
export type MailProposal = {
  readonly draft: AssistantMailDraft;
  readonly excerpts: readonly AssistantExcerpt[];
  /** New for each version of the draft, so a retried send of one version sends it once. */
  readonly key: string;
};

/**
 * Where a proposal starts: the project Claude suggested, else one the request names or its
 * sources come from, on any computer; else this computer's Chat or Scratch.
 */
export function chooseDestination(
  targets: readonly Destination[],
  request: string,
  sources: readonly AssistantSource[],
  host: EnvironmentId,
  suggested: Destination | null = null,
) {
  if (suggested && targets.some((t) => destinationKey(t) === destinationKey(suggested)))
    return suggested;
  const chat = targets.filter((target) => target.kind === "chat");
  if (chat.length) return chat.find((target) => target.environmentId === host) ?? chat[0]!;
  const projects = targets.flatMap((d) => (d.kind === "project" && d.project ? [d.project] : []));
  const project = chooseAgentProject(projects, request, sources, host);
  const scratch = targets.filter((target) => target.kind === "scratch");
  return (
    targets.find((d) => d.project && d.project === project) ??
    scratch.find((target) => target.environmentId === host) ??
    scratch[0] ??
    null
  );
}

/** The request's project list, keyed by position so a reply can only name one of them. */
export function listedProjects(choices: readonly AssistantProjectChoice[]) {
  return choices.map((choice, index) => ({
    id: "p" + (index + 1),
    title: choice.title.slice(0, 200),
    computer: choice.computer.slice(0, 80),
    recent: choice.recent.map((title) => title.slice(0, 200)),
  })) satisfies NonNullable<AssistantRequest["projects"]>;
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
  /** Claude is reading the person's Gmail. */
  readonly reading: boolean;
  readonly proposal: Proposal | null;
  readonly mail: MailProposal | null;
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
    readonly suggested: Destination | null;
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
    return config?.assistantReplies && assistantClaude(config);
  });
  // A build can pin a default computer. Never reroute its messages silently
  // when offline, or continue an existing conversation on a different account.
  const hostId =
    active?.environmentId ?? (preferredHost ? EnvironmentId.make(preferredHost) : null);
  const computer = hostId ? hosts.find((d) => d.environmentId === hostId) : hosts[0];
  const environmentId =
    hostId ?? computer?.environmentId ?? data.destinations[0]?.environmentId ?? null;
  const config = environmentId ? (data.configs.get(environmentId) ?? null) : null;
  // A conversation stays on its account; the model is the one the Assistant answers with now.
  const model = assistantClaude(config, active?.instanceId ?? null);
  const allowed = useAtomValue(
    serverEnvironment.assistantReply.permissionAtom(computer?.environmentId ?? null),
  );
  const host: Host | null =
    computer && model && allowed ? { environmentId: computer.environmentId, ...model } : null;
  // The computer this conversation or build answers through, named when it is not connected.
  const pinned = !host && hostId ? (data.computers.get(hostId) ?? null) : null;
  const answered = useEnvironmentSessionAnswered(pinned?.phase === "connected" ? hostId : null);
  // The Assistant is the page the app opens on, so it often shows before its computer is ready:
  // not yet asked to connect, connecting, or just connected and still sending its settings and
  // what this phone may do there. None of that is an error.
  const reconnecting =
    pinned?.phase === "available" ||
    pinned?.phase === "connecting" ||
    pinned?.phase === "reconnecting" ||
    (pinned?.phase === "connected" &&
      (!answered || (hostId !== null && !data.configs.has(hostId))));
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
    // The next message can be written, with its files, while the Assistant works on this one.
    locked: !history.ready,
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
    setAnchorId((current) => (current === submission.id ? null : current));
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
    extra: Pick<AssistantTurn, "handoff" | "mail"> = {},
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
      ...extra,
    });
    scheduleUnusedComposerAttachmentCleanup(submission.draft.attachments);
    sentFiles.current = [];
    setSelected(next.id);
    setInitialSource(null);
    setPending(null);
  }
  // Recently active projects first, so a name found on several computers picks the current one.
  function options(mode: Handoff) {
    const order = new Map(
      data.projectChoices.map((choice, index) => [destinationKey(choice.destination), index]),
    );
    const rank = (d: Destination) => order.get(destinationKey(d)) ?? order.size;
    return destinations(data.destinations, mode).sort((a, b) => rank(a) - rank(b));
  }
  function propose(
    mode: Handoff,
    excerpts: readonly AssistantExcerpt[],
    submission: Submission,
    suggested: Destination | null,
  ) {
    const destination = computer
      ? chooseDestination(
          options(mode),
          submission.request,
          excerpts.map((e) => e.source),
          computer.environmentId,
          mode === "agent" ? suggested : null,
        )
      : null;
    if (!destination) return restore(submission, unavailable);
    setPending({
      id: submission.id,
      request: submission.text,
      submission,
      searching: false,
      reading: false,
      proposal: { mode, excerpts, destination },
      mail: null,
    });
  }
  // Claude first answers without Gmail. When the request needs it, Claude says so and the
  // request goes again with Gmail open, read-only, for an answer or a draft to review.
  async function ask(
    excerpts: readonly AssistantExcerpt[],
    submission: Submission,
    mail: "offer" | "read" = "offer",
  ) {
    if (!host) return restore(submission, unavailable);
    // Only a server that reads the project list gets one.
    const choices = config?.assistantProjects ? data.projectChoices : [];
    const reply = await delivery.ask(
      host,
      submission.request,
      prior,
      excerpts,
      submission.draft.attachments,
      listedProjects(choices),
      mail,
    );
    if (!reply) return restore(submission, null);
    const index = reply.project?.startsWith("p") ? Number(reply.project.slice(1)) - 1 : -1;
    const suggested = choices[index]?.destination ?? null;
    if (reply.action === "answer" && reply.answer.trim()) {
      save(submission, excerpts, reply.answer.trim());
      return;
    }
    if (reply.action === "mail" || reply.action === "send") {
      if (!delivery.focused()) return restore(submission, null);
      if (reply.action === "mail" && mail === "offer" && config?.assistantMail) {
        setPending((current) => current && { ...current, reading: true });
        return ask(excerpts, submission, "read");
      }
      if (reply.action === "send" && reply.mail && mail === "read") {
        const draft = reply.mail;
        setPending(
          (current) =>
            current && { ...current, reading: false, mail: { draft, excerpts, key: uuidv4() } },
        );
        return;
      }
      return restore(submission, failed);
    }
    const intent = assistantIntent(reply, submission.request);
    if (!intent || (excerpts.length && intent.mode === "assistant"))
      return restore(submission, failed);
    if (!delivery.focused()) return restore(submission, null);
    if (intent.recall && !excerpts.length) {
      setPending((current) => current && { ...current, searching: true });
      setPlanning({ intent, submission, suggested });
      return;
    }
    if (intent.mode === "assistant") return restore(submission, failed);
    propose(intent.mode, excerpts, submission, suggested);
  }
  // Reads the found conversations, then answers from them or proposes the task.
  async function gather(
    rows: readonly AssistantSource[],
    mode: AssistantIntent["mode"],
    submission: Submission,
    suggested: Destination | null,
  ) {
    const excerpts = await delivery.read(rows);
    if (!excerpts) return restore(submission, null);
    if (mode === "assistant") return ask(excerpts, submission);
    propose(mode, excerpts, submission, suggested);
  }
  async function submit(submission: Submission, recall?: AssistantIntent) {
    collapseComposer();
    delivery.setError(null);
    // The message moves into the conversation at once, like a sent chat message.
    clearComposerDraftContent(draftKey, { deferAttachmentCleanup: true });
    sentFiles.current = submission.draft.attachments;
    // As in a thread: a new conversation's first message holds the top; follow-ups stay at the end.
    setAnchorId((current) =>
      resolveThreadFeedSubmissionAnchor({
        currentAnchorMessageId: current,
        submittedMessageId: submission.id,
        hasStartedTurn: false,
        hasUserMessage: !!active?.turns.length,
        queuedMessageCount: 0,
        deliveryDeferred: false,
      }),
    );
    setPending({
      id: submission.id,
      request: submission.text,
      submission,
      searching: !!recall,
      reading: false,
      proposal: null,
      mail: null,
    });
    if (recall) return setPlanning({ intent: recall, submission, suggested: null });
    if (!initialSource) return ask([], submission);
    if (!initialRow) return restore(submission, unavailable);
    return gather([initialRow], "assistant", submission, null);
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
    if (
      !pending?.proposal ||
      !host ||
      targetMissing ||
      delivery.busy ||
      !delivery.ready ||
      !delivery.model
    )
      return;
    const { submission } = pending;
    const { mode, excerpts } = pending.proposal;
    const notes = excerpts.length
      ? transferNotes([], excerpts, { user: gt("You"), assistant: gt("Assistant") })
      : "";
    const result = await delivery.transfer(mode, submission.draft, excerpts, notes);
    if (result) save(submission, excerpts, "", { handoff: result });
  }
  // The conversation keeps the email as the person last saw it, sent or not.
  function settleMail(sent: AssistantSentMail | null) {
    const mail = pending?.mail;
    if (!pending || !mail) return;
    const { to, cc, subject, body } = mail.draft;
    const title = subject.trim() || gt("(no subject)");
    save(
      pending.submission,
      mail.excerpts,
      sent
        ? gt("Sent “{subject}” to {to}.", { subject: title, to: [...to, ...cc].join(", ") })
        : gt("Didn't send “{subject}”.", { subject: title }),
      { mail: { to, cc, subject, body, sent: !!sent, url: sent?.url ?? "" } },
    );
  }
  async function sendMail() {
    const mail = pending?.mail;
    if (!mail || !host || delivery.busy || !isAssistantMailReady(mail.draft)) return;
    const sent = await delivery.mail(host, mail.draft, mail.key);
    if (sent) settleMail(sent);
  }
  function cancelMail() {
    if (pending?.mail && !delivery.busy) settleMail(null);
  }
  function reviseMail(draft: AssistantMailDraft) {
    if (delivery.busy) return;
    setPending((current) =>
      current?.mail ? { ...current, mail: { ...current.mail, draft, key: uuidv4() } } : current,
    );
  }
  function edit() {
    if (!pending?.proposal || delivery.busy) return;
    restore(pending.submission, null);
    editorRef.current?.focus();
  }
  // The person can move a proposal to any other place that takes the same kind of work.
  function choose(destination: Destination) {
    if (delivery.busy) return;
    setPending((current) =>
      current?.proposal ? { ...current, proposal: { ...current.proposal, destination } } : current,
    );
  }
  const finishSearch = useEffectEvent(() => {
    if (!planning) return;
    const { intent, submission, suggested } = planning;
    setPlanning(null);
    if (!delivery.focused()) return restore(submission, null);
    const rows = suggestSources(intent, data.matches);
    if (rows.length) return void gather(rows, intent.mode, submission, suggested);
    if (intent.mode !== "assistant") return propose(intent.mode, [], submission, suggested);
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
          reading: pending.reading,
          proposal: pending.proposal,
          mail: pending.mail,
        }
      : null,
    about: initialSource ? (initialRow?.title ?? null) : null,
    shortcut,
    sendDisabled,
    send,
    start,
    edit,
    choose,
    choices: proposal ? options(proposal.mode) : [],
    computerLabels: data.labels,
    models: delivery.models,
    model: delivery.model,
    chooseModel: (selection: ModelSelection) => {
      if (!delivery.busy) delivery.chooseModel(selection);
    },
    startDisabled: !host || targetMissing || delivery.busy || !delivery.ready || !delivery.model,
    sendMail,
    cancelMail,
    reviseMail,
    mailSending: !!pending?.mail && delivery.busy,
    sendMailDisabled:
      !host || delivery.busy || !pending?.mail || !isAssistantMailReady(pending.mail.draft),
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
            : gt("Connect a computer with the latest AgentDock and Claude.")
          : null),
  };
}
