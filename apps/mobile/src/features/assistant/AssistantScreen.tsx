import {
  assistantIntent,
  type AssistantIntent,
  type AssistantMode,
  type Recall,
} from "@t3tools/shared/assistantRouting";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ClaudeHandoff } from "./assistantContext";
import { Keyboard, Pressable, ScrollView, View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ControlPill } from "../../components/ui/ControlPill";
import { KeyboardSheetBody } from "../../components/ui/KeyboardSheetBody";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { scopedThreadKey } from "../../lib/scopedEntities";
import type { AssistantSession } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, updateMobilePreferencesAtom } from "../../state/preferences";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { AssistantAnswer } from "./AssistantAnswer";
import { SourcePicker, DestinationPicker, AttentionList } from "./AssistantPicker";
import { AssistantReview } from "./AssistantReview";
import { resumesSession, type AssistantDelivery } from "./assistantDelivery";
import {
  chooseAgentProject,
  sourceKey,
  suggestSources,
  MAX_SOURCES,
  type AssistantSource,
} from "./assistantRouting";
import { destinationKey, useAssistantCatalog, type Destination } from "./useAssistantCatalog";
import { useAssistantDelivery } from "./useAssistantDelivery";

type Pane = "main" | "sources" | "destination" | "history" | "attention";
function refKey(ref: ScopedThreadRef) {
  return scopedThreadKey(ref.environmentId, ref.threadId);
}

function chooseDestination(
  targets: readonly Destination[],
  text: string,
  selection: string | undefined,
  active: AssistantSession | null,
  sources: readonly AssistantSource[],
) {
  if (selection) return targets.find((d) => destinationKey(d) === selection) ?? null;
  const current = active ? targets.find((d) => resumesSession(active, d)) : null;
  if (targets[0]?.kind === "chat") {
    const host = active?.environmentId ?? sources[0]?.environmentId;
    return current ?? targets.find((d) => d.environmentId === host) ?? targets[0];
  }
  const projects = targets.flatMap((d) => (d.kind === "project" && d.project ? [d.project] : []));
  const project = chooseAgentProject(projects, text, sources, current?.project);
  if (project) return targets.find((d) => d.project === project) ?? null;
  return targets.length === 1 ? targets[0]! : null;
}

export function AssistantScreen({
  route,
}: StaticScreenProps<{ readonly source?: ScopedThreadRef }>) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const [pane, setPane] = useState<Pane>("main");
  const [text, setText] = useState("");
  const [preference, setPreference] = useState<AssistantMode>("auto");
  const [shortcut, setShortcut] = useState<Recall>(null);
  const [query, setQuery] = useState("");
  const [pinned, setPinned] = useState<readonly AssistantSource[] | null>(null);
  const [initialSource, setInitialSource] = useState(route.params.source ?? null);
  const [choices, setChoices] = useState<{ chat?: string; agent?: string }>({});
  const [selected, setSelected] = useState<AssistantSession | null | undefined>(
    initialSource ? null : undefined,
  );
  const saved = useAtomValue(mobilePreferencesAtom);
  const save = useAtomSet(updateMobilePreferencesAtom);
  const history = AsyncResult.isSuccess(saved) ? (saved.value.assistantHistory ?? []) : [];
  const [planned, setPlanned] = useState<AssistantIntent | null>(null);
  const [planning, setPlanning] = useState(false);
  const requestLock = useRef(false);
  const intent = planned ?? assistantIntent(preference, shortcut);
  const automaticRouting = preference === "auto" && shortcut === null;
  const sent = useRef<{
    messageId: string;
    previous: AssistantSession | null;
    sources: readonly AssistantSource[];
  } | null>(null);
  const searching = pane === "sources";
  const lookup = searching ? query : pinned === null && !initialSource ? intent.query : "";
  const data = useAssistantCatalog(
    lookup,
    searching ||
      !!initialSource ||
      (planned !== null && !!intent.query) ||
      !!pinned?.some((s) => s.archived),
    gt("Scratch"),
    searching || planned !== null,
  );
  const recent = history.filter((s) => {
    const row = data.catalog.get(refKey(s));
    return row && !row.archived && row.projectId === s.projectId;
  });
  const active =
    selected === undefined ? (recent[0] === history[0] ? (recent[0] ?? null) : null) : selected;
  const activeKey = active ? refKey(active) : null;
  const activeRow = activeKey ? data.catalog.get(activeKey) : null;
  const requested = initialSource ? data.catalog.get(refKey(initialSource)) : null;
  const sessionKeys = new Set(history.map(refKey));
  const waitingThreads = data.matches.filter((row) => row.attention && !row.archived);
  const automatic = initialSource
    ? requested
      ? [requested]
      : []
    : suggestSources(
        intent,
        data.matches.filter(
          (row) =>
            sourceKey(row) !== activeKey &&
            (intent.recall !== "recent" || !sessionKeys.has(sourceKey(row))),
        ),
      );
  const sources = pinned ?? automatic;
  const destinations = data.destinations.filter(
    (d) => (d.kind === "chat") === (intent.mode === "chat"),
  );
  const target = chooseDestination(destinations, text, choices[intent.mode], active, sources);
  const carry = !!active && !!activeRow && (!target || !resumesSession(active, target));
  const proposed =
    carry && pinned === null
      ? [activeRow, ...sources].slice(0, MAX_SOURCES)
      : sources.filter((row) => carry || activeKey !== sourceKey(row));
  const [pickerSelection, setPickerSelection] = useState<readonly AssistantSource[]>([]);
  const references = searching ? (pinned ?? pickerSelection) : proposed;
  const waiting =
    pinned === null &&
    (intent.recall === "search" || !!initialSource) &&
    (data.searchPending || data.archiveLoading);
  const inaccessible =
    (!!active && !data.readable.has(active.environmentId)) ||
    (pinned === null && !!initialSource && !requested) ||
    references.some((s) => !data.readable.has(s.environmentId));

  function reset(session: AssistantSession | null) {
    sent.current = null;
    setPlanned(null);
    setSelected(session);
    setPane("main");
    setInitialSource(null);
    setPinned(null);
    setQuery("");
    setPreference("auto");
    setChoices({});
    setShortcut(null);
    setText("");
  }
  function complete(result: AssistantDelivery) {
    reset(result.session);
    sent.current = result.session.autoMessageId
      ? {
          messageId: result.session.autoMessageId,
          previous: active,
          sources: result.excerpts.map((entry) => entry.source),
        }
      : null;
  }
  const delivery = useAssistantDelivery(target, complete);
  function show(next: Pane) {
    Keyboard.dismiss();
    delivery.reset();
    if (next === "sources") {
      setPickerSelection(proposed);
      setQuery(intent.query);
    }
    setPane(next);
  }
  function open(ref: ScopedThreadRef) {
    Keyboard.dismiss();
    selectDetail({
      name: "Thread",
      params: { environmentId: ref.environmentId, threadId: ref.threadId },
    });
  }
  function start(prompt: string, recall: Recall) {
    setPane("main");
    setPinned(null);
    setInitialSource(null);
    setPreference("auto");
    setPlanned(null);
    setText(prompt);
    setShortcut(recall);
    delivery.reset();
  }
  const busy = delivery.busy || planning;
  function send() {
    Keyboard.dismiss();
    if (delivery.review) {
      void delivery.submit({
        text,
        intent,
        active,
        sources: references,
        automatic: automaticRouting,
      });
      return;
    }
    if (requestLock.current || busy) return;
    requestLock.current = true;
    setPlanning(true);
    delivery.reset();
    setPlanned({ ...intent });
  }
  function handleHandoff(proposal: ClaudeHandoff, explicit: boolean) {
    const pending = sent.current?.messageId === proposal.messageId ? sent.current : null;
    if (
      (!pending && !explicit) ||
      requestLock.current ||
      busy ||
      delivery.review ||
      !navigation.isFocused() ||
      text.trim() ||
      pane !== "main" ||
      active?.autoMessageId !== proposal.messageId
    )
      return;
    sent.current = null;
    const { intent: next } = proposal;
    const transfer = next.mode === "agent";
    const previous = pending?.previous;
    // An Agent follow-up routed through Chat can return to the same supervised project.
    if (transfer && previous?.mode === "agent" && data.catalog.has(refKey(previous)))
      setSelected(previous);
    const picked = pending?.sources ?? [];
    if (transfer && !next.recall && pending && (!previous || picked.length > 0)) {
      setPinned(picked);
    } else {
      setPinned(null);
    }
    setInitialSource(null);
    setChoices({});
    setShortcut(null);
    setPreference(next.mode);
    setPane("main");
    setText(proposal.request);
    setPlanned(next);
    requestLock.current = true;
    setPlanning(true);
    delivery.reset();
  }
  const noMatch =
    planned !== null &&
    !waiting &&
    pinned === null &&
    intent.recall !== null &&
    references.length === 0;
  const finishPlanning = useEffectEvent(() => {
    if (!requestLock.current) return;
    requestLock.current = false;
    setPlanning(false);
    if (!navigation.isFocused() || inaccessible) return;
    if (!target) {
      show("destination");
      return;
    }
    if (noMatch) {
      show(intent.recall === "attention" ? "attention" : "sources");
      return;
    }
    void delivery.submit({
      text,
      intent,
      active,
      sources: references,
      automatic: automaticRouting,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dispatches one submitted request when its Claude decision, remote search and project checkout are ready
  useEffect(() => {
    if (!planning || !planned || waiting || !delivery.ready) return;
    // Search registers older settled rows after commit. Let that registration
    // publish before taking the selection, and discard a replaced plan.
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) finishPlanning();
    });
    return () => {
      cancelled = true;
    };
  }, [planning, planned, waiting, delivery.ready]);
  const main = pane === "main" && !delivery.review;
  const title = delivery.review
    ? gt("Review and send")
    : searching
      ? gt("Reference conversations")
      : pane === "attention"
        ? gt("Needs my attention")
        : pane === "history"
          ? gt("Assistant history")
          : pane === "destination"
            ? intent.mode === "agent"
              ? gt("Choose a project")
              : gt("Choose a computer")
            : gt("Assistant");
  const modeLabel = automaticRouting
    ? "Claude"
    : intent.mode === "agent"
      ? gt("Agent")
      : gt("Chat");
  const destinationLabel =
    target?.label ?? (intent.mode === "agent" ? gt("Choose a project") : gt("Choose a computer"));

  const sendDisabled = busy || !text.trim() || inaccessible || destinations.length === 0;
  const briefing = gt("Summarize my recent conversations and list the next steps.");
  const attention = gt("Which conversations are waiting for my input?");
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader
        title={title}
        dismissDisabled={delivery.busy}
        onClose={() => (main ? navigation.goBack() : show("main"))}
        actions={
          main
            ? [
                {
                  icon: "clock",
                  accessibilityLabel: gt("Assistant history"),
                  onPress: () => show("history"),
                  disabled: busy,
                },
                {
                  icon: "plus.bubble",
                  accessibilityLabel: gt("New chat"),
                  onPress: () => {
                    delivery.reset();
                    reset(null);
                  },
                  disabled: busy,
                },
              ]
            : []
        }
        {...(searching ? { confirm: { label: gt("Done"), onPress: () => show("main") } } : {})}
      />
      <ScreenContent>
        <KeyboardSheetBody>
          {delivery.review ? (
            <AssistantReview
              delivery={delivery.review}
              labels={data.labels}
              confirm={send}
              busy={delivery.busy}
              cancel={delivery.reset}
            />
          ) : pane === "attention" ? (
            <AttentionList
              rows={waitingThreads}
              labels={data.labels}
              open={open}
              summarize={() => start(attention, "attention")}
              disconnected={data.disconnected}
            />
          ) : searching ? (
            <SourcePicker
              query={query}
              setQuery={setQuery}
              sources={data.matches.filter((row) => carry || sourceKey(row) !== activeKey)}
              skip={
                noMatch
                  ? () => {
                      setPinned([]);
                      setInitialSource(null);
                      show("main");
                    }
                  : undefined
              }
              selected={references}
              labels={data.labels}
              open={open}
              pending={data.searchPending || data.archiveLoading}
              failed={data.searchFailed}
              automatic={pinned === null}
              onChange={(value) => {
                setPinned(value);
                if (value !== null) setInitialSource(null);
              }}
            />
          ) : pane === "destination" ? (
            <DestinationPicker
              destinations={destinations}
              selected={target}
              onSelect={(value) => {
                setChoices({ ...choices, [intent.mode]: destinationKey(value) });
                show("main");
              }}
            />
          ) : pane === "history" ? (
            <ScrollView contentContainerClassName="gap-2">
              {recent.length === 0 ? (
                <Text className="py-8 text-center text-foreground-muted">{gt("No results")}</Text>
              ) : null}
              {recent.map((item) => (
                <View key={refKey(item)} className="flex-row items-center border-b border-border">
                  <Pressable
                    className="flex-1 gap-1 py-4"
                    accessibilityRole="button"
                    onPress={() => reset(item)}
                  >
                    <Text className="font-t3-medium" numberOfLines={2}>
                      {data.catalog.get(refKey(item))?.title}
                    </Text>
                    <Text className="text-xs text-foreground-muted">
                      {item.mode === "chat" ? gt("Chat") : gt("Agent")} ·{" "}
                      {data.labels[item.environmentId]}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Remove from assistant history")}
                    className="size-11 items-center justify-center"
                    onPress={() => {
                      save({
                        transform: (current) => ({
                          assistantHistory: (current.assistantHistory ?? []).filter(
                            (s) => refKey(s) !== refKey(item),
                          ),
                        }),
                      });
                      if (activeKey === refKey(item)) setSelected(null);
                    }}
                  >
                    <SymbolView name="xmark" size={15} tintColorClassName="accent-icon-muted" />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          ) : (
            <View className="min-h-0 flex-1 gap-2" pointerEvents={busy ? "none" : "auto"}>
              {active && data.readable.has(active.environmentId) ? (
                <AssistantAnswer
                  key={refKey(active)}
                  session={active}
                  open={open}
                  onHandoff={handleHandoff}
                  allowHandoff={!text.trim() && !busy && !pinned?.length}
                />
              ) : (
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  className="min-h-0 flex-1"
                  contentContainerClassName="grow justify-center gap-3 py-4"
                >
                  <View className="mb-2 gap-2">
                    <SymbolView name="robot" size={30} tintColorClassName="accent-icon" />
                    <Text className="text-2xl font-t3-bold">{gt("How can I help?")}</Text>
                    <Text className="text-sm leading-5 text-foreground-muted">
                      {gt(
                        "Claude can look up conversations on connected computers and decide whether to answer in Chat or work with Agent.",
                      )}
                    </Text>
                  </View>
                  {[
                    {
                      label: gt("Recent briefing"),
                      icon: "clock" as const,
                      press: () => start(briefing, "recent"),
                    },
                    {
                      label: gt("Needs my attention"),
                      icon: "exclamationmark.circle" as const,
                      press: () => show("attention"),
                      count: waitingThreads.length,
                    },
                    {
                      label: gt("Search conversations"),
                      icon: "magnifyingglass" as const,
                      press: () => show("sources"),
                    },
                  ].map((action) => (
                    <Pressable
                      key={action.label}
                      className="min-h-12 flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 active:opacity-70"
                      accessibilityRole="button"
                      onPress={action.press}
                    >
                      <SymbolView name={action.icon} size={18} tintColorClassName="accent-icon" />
                      <Text className="flex-1 text-sm font-t3-medium">{action.label}</Text>
                      {action.count ? (
                        <Text className="text-sm font-t3-semibold text-foreground">
                          {action.count}
                        </Text>
                      ) : null}
                      <SymbolView
                        name="chevron.right"
                        size={13}
                        tintColorClassName="accent-icon-muted"
                      />
                    </Pressable>
                  ))}
                </ScrollView>
              )}
              {data.disconnected || inaccessible || destinations.length === 0 ? (
                <Text className="text-xs text-foreground-muted">
                  {inaccessible || !destinations.length
                    ? gt("Check the connection and permissions, then try again.")
                    : gt("Only connected computers are included.")}
                </Text>
              ) : null}
              <View className="gap-2 border-t border-border pt-2">
                <SegmentedControl<AssistantMode>
                  size="compact"
                  selected={preference}
                  onSelect={(value) => {
                    setPlanned(null);
                    setPreference(value);
                    delivery.reset();
                  }}
                  options={[
                    { value: "auto", label: gt("Auto") },
                    { value: "chat", label: gt("Chat") },
                    { value: "agent", label: gt("Agent") },
                  ]}
                />
                <View className="flex-row items-center gap-2">
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => show("destination")}
                    className="min-h-10 flex-1 flex-row items-center gap-1"
                  >
                    <Text className="shrink text-sm font-t3-medium" numberOfLines={1}>
                      {modeLabel} · {destinationLabel}
                    </Text>
                    <SymbolView
                      name="chevron.down"
                      size={12}
                      tintColorClassName="accent-icon-muted"
                    />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Reference conversations")}
                    onPress={() => show("sources")}
                    className="min-h-10 flex-row items-center gap-1.5 px-1"
                  >
                    <SymbolView
                      name="bubble.left.and.bubble.right"
                      size={18}
                      tintColorClassName="accent-icon"
                    />
                    <Text className="text-sm font-t3-medium">{references.length}</Text>
                  </Pressable>
                </View>
                {waiting || noMatch ? (
                  <Pressable
                    onPress={() => show("sources")}
                    accessibilityRole="button"
                    className="pb-1"
                  >
                    <Text className="text-xs text-foreground-muted">
                      {waiting
                        ? gt("Searching…")
                        : data.searchFailed
                          ? gt("Some conversations could not be searched.")
                          : gt("No matching conversations. Choose sources or send without them.")}
                    </Text>
                  </Pressable>
                ) : null}
                {references.length ? (
                  <ScrollView
                    horizontal
                    keyboardShouldPersistTaps="handled"
                    showsHorizontalScrollIndicator={false}
                    className="max-h-10"
                    contentContainerClassName="gap-2"
                  >
                    {references.map((row) => (
                      <View
                        key={sourceKey(row)}
                        className="flex-row items-center rounded-full border border-border bg-card pl-3"
                      >
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => show("sources")}
                          className="max-w-44 py-2"
                        >
                          <Text numberOfLines={1} className="text-xs font-t3-medium">
                            {row.title}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt("Remove")}
                          accessibilityHint={row.title}
                          className="size-9 items-center justify-center"
                          onPress={() => {
                            setInitialSource(null);
                            setPinned(references.filter((r) => sourceKey(r) !== sourceKey(row)));
                          }}
                        >
                          <SymbolView
                            name="xmark"
                            size={12}
                            tintColorClassName="accent-icon-muted"
                          />
                        </Pressable>
                      </View>
                    ))}
                  </ScrollView>
                ) : null}
                <View className="flex-row items-end gap-2">
                  <AppTextInput
                    testID="assistant-input"
                    className="max-h-32 min-h-12 flex-1"
                    multiline
                    value={text}
                    maxLength={12000}
                    editable={!busy}
                    onChangeText={(value) => {
                      sent.current = null;
                      setPlanned(null);
                      setText(value);
                      setShortcut(null);
                      delivery.reset();
                    }}
                    placeholder={gt("Ask anything")}
                    accessibilityLabel={gt("Ask Assistant")}
                  />
                  <ControlPill
                    icon="arrow.up"
                    variant="primary"
                    accessibilityLabel={gt("Send")}
                    disabled={sendDisabled}
                    onPress={send}
                  />
                </View>
              </View>
            </View>
          )}
          {delivery.error || busy ? (
            <Text
              accessibilityLiveRegion="polite"
              className={
                delivery.error
                  ? "py-2 text-sm text-danger-foreground"
                  : "py-2 text-sm text-foreground-muted"
              }
            >
              {delivery.error ?? gt("Working")}
            </Text>
          ) : null}
        </KeyboardSheetBody>
      </ScreenContent>
    </View>
  );
}
