import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "../../state/server";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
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

type Pane = "main" | "sources" | "history" | "attention" | "host" | "destination" | "review";
type Review = {
  readonly mode: AssistantIntent["mode"];
  readonly excerpts: readonly AssistantExcerpt[];
  readonly destination: Destination | null;
};

function chooseDestination(
  targets: readonly Destination[],
  request: string,
  sources: readonly AssistantSource[],
  host: EnvironmentId,
) {
  if (targets[0]?.kind === "chat")
    return (
      targets.find((d) => d.environmentId === host) ?? (targets.length === 1 ? targets[0]! : null)
    );
  const projects = targets.flatMap((d) => (d.kind === "project" && d.project ? [d.project] : []));
  const project = chooseAgentProject(projects, request, sources);
  if (project) return targets.find((d) => d.project === project) ?? null;
  return targets.length === 1 ? targets[0]! : null;
}

function destinations(all: readonly Destination[], mode: AssistantIntent["mode"]) {
  return all.filter((d) =>
    mode === "agent" ? d.kind === "scratch" || d.kind === "project" : d.kind === mode,
  );
}

const preferredHost = process.env.EXPO_PUBLIC_AGENTDOCK_ASSISTANT_ENVIRONMENT;
const preferredLabel = process.env.EXPO_PUBLIC_AGENTDOCK_ASSISTANT_LABEL;

export function useAssistantConversation(workspace: boolean, initial?: ScopedThreadRef) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const [pane, setPane] = useState<Pane>("main");
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null | undefined>(initial ? null : undefined);
  const [pickedHost, setPickedHost] = useState<EnvironmentId | null>(null);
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
  const hostId = active?.environmentId ?? pickedHost ?? preferredHost;
  const computer = hostId ? hosts.find((d) => d.environmentId === hostId) : hosts[0];
  const config = computer ? data.configs.get(computer.environmentId) : null;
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
  const hostLabel =
    computer?.label ??
    (hostId ? data.labels[hostId] : null) ??
    (hostId === preferredHost ? preferredLabel : null);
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
  const sendDisabled = busy || !history.ready || !text.trim() || !host || inaccessible;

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
    if (pane === "destination" && review?.destination) return show("review");
    if (review) pin(review.excerpts.map((e) => e.source));
    setReview(null);
    setIncludeHistory(false);
    show("main");
  }
  function reset(id: string | null) {
    setSelected(id);
    setPickedHost(null);
    setReview(null);
    setIncludeHistory(false);
    setPlanning(null);
    setText("");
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
    excerpts: readonly AssistantExcerpt[],
    answer: string,
    handoff?: AssistantTurn["handoff"],
  ) {
    if (!host) return;
    const refs = modelSources(excerpts);
    const next = saveAssistantTurn(host, active, {
      request: text.trim(),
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
  function propose(mode: Review["mode"], excerpts: readonly AssistantExcerpt[]) {
    if (!computer) return;
    const destination =
      mode === "assistant"
        ? computer
        : chooseDestination(
            destinations(data.destinations, mode),
            text,
            excerpts.map((e) => e.source),
            computer.environmentId,
          );
    setReview({ mode, excerpts, destination });
    show(destination ? "review" : "destination");
  }
  async function ask(excerpts: readonly AssistantExcerpt[]) {
    if (!host) return;
    const reply = await delivery.ask(host, text.trim(), prior, excerpts);
    if (!reply) return;
    if (reply.action === "answer" && reply.answer.trim()) {
      save(excerpts, reply.answer.trim());
      return;
    }
    if (!delivery.focused()) return;
    const intent = assistantIntent(reply, text);
    if (!intent || (excerpts.length && intent.mode === "assistant")) {
      delivery.setError(gt("Could not send the message. Try again."));
      return;
    }
    if (intent.recall && !excerpts.length) setPlanning(intent);
    else propose(intent.mode, excerpts);
  }
  async function prepare(rows: readonly AssistantSource[], mode: Review["mode"]) {
    const excerpts = await delivery.read(rows);
    if (excerpts && delivery.focused()) propose(mode, excerpts);
  }
  function send() {
    if (sendDisabled) return;
    Keyboard.dismiss();
    if (sources.length) void prepare(sources, "assistant");
    else void ask([]);
  }
  async function confirm() {
    if (!review || !host || !target || targetMissing || busy || !delivery.ready) return;
    if (review.mode === "assistant") return ask(review.excerpts);
    const result = await delivery.transfer(review.mode, text, review.excerpts, notes);
    if (result) save(review.excerpts, "", result);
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
    hostLabel,
    hosts,
    computer,
    targets,
    target,
    branch: delivery.branch,
    worktree: delivery.workspaceMode === "worktree",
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
    selectHost: (d: Destination) => {
      setPickedHost(d.environmentId);
      show("main");
    },
    selectTarget: (d: Destination) => {
      if (review) {
        setReview({ ...review, destination: d });
        show("review");
      }
    },
    acceptSelection: () => {
      pin(selection);
      show("main");
    },
    removeSource: (row: AssistantSource) =>
      pin(sources.filter((s) => sourceKey(s) !== sourceKey(row))),
  };
}
