import {
  ASSISTANT_MAX_HISTORY,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  type AssistantRequest,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { SQLiteStorage } from "expo-sqlite/kv-store";
import { useSyncExternalStore } from "react";
import { uuidv4 } from "../../lib/uuid";

const Link = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  label: Schema.String,
});
const Turn = Schema.Struct({
  id: Schema.String,
  request: Schema.String,
  answer: Schema.String,
  links: Schema.Array(Link),
  handoff: Schema.optionalKey(
    Schema.Struct({
      environmentId: EnvironmentId,
      threadId: ThreadId,
      mode: Schema.Literals(["agent", "chat"]),
    }),
  ),
});
const Conversation = Schema.Struct({
  id: Schema.String,
  environmentId: EnvironmentId,
  instanceId: ProviderInstanceId,
  model: Schema.String,
  updatedAt: Schema.Number,
  turns: Schema.Array(Turn),
});
export type Conversation = typeof Conversation.Type;
export type AssistantTurn = typeof Turn.Type;
const valid = Schema.is(Conversation);

function clip(text: string) {
  return text.slice(0, 4000).replace(/[\uD800-\uDBFF]$/u, "");
}

export function promptHistory(conversation: Conversation | null): AssistantRequest["history"] {
  if (!conversation) return [];
  return conversation.turns
    .slice(-ASSISTANT_MAX_HISTORY)
    .flatMap((turn) => [
      { role: "user" as const, text: clip(turn.request) },
      ...(turn.answer ? [{ role: "assistant" as const, text: clip(turn.answer) }] : []),
    ])
    .slice(-ASSISTANT_MAX_HISTORY);
}

type History = {
  readonly conversations: readonly Conversation[];
  readonly ready: boolean;
  readonly saveFailed: boolean;
};
const storage = new SQLiteStorage("agentdock-assistant.db");
const subscribers = new Set<() => void>();
let state: History = { conversations: [], ready: false, saveFailed: false };
let loading: Promise<void> | undefined;
let writes = Promise.resolve();

function subscribe(fn: () => void) {
  subscribers.add(fn);
  loading ??= loadHistory().catch(() => publish({ ...state, ready: true, saveFailed: true }));
  return () => {
    subscribers.delete(fn);
  };
}

function publish(value: History) {
  state = value;
  for (const fn of subscribers) fn();
}

async function loadHistory() {
  const keys = await storage.getAllKeysAsync();
  const rows = await Promise.all(
    keys.map(async (key) => {
      const value = await storage.getItemAsync(key);
      if (!value) return null;
      try {
        const parsed: unknown = JSON.parse(value);
        return valid(parsed) && parsed.id === key && parsed.turns.length ? parsed : null;
      } catch {
        return null;
      }
    }),
  );
  publish({
    conversations: rows.filter((c) => c !== null).sort((a, b) => b.updatedAt - a.updatedAt),
    ready: true,
    saveFailed: rows.some((c) => c === null),
  });
}

function persist(write: () => Promise<unknown>) {
  writes = writes.then(write).then(
    () => undefined,
    () => publish({ ...state, saveFailed: true }),
  );
}

export function saveAssistantTurn(
  host: Pick<Conversation, "environmentId" | "instanceId" | "model">,
  conversation: Conversation | null,
  turn: Omit<AssistantTurn, "id"> & { readonly id?: string },
): Conversation {
  const current = conversation && state.conversations.find((c) => c.id === conversation.id);
  const next: Conversation = {
    id: current?.id ?? uuidv4(),
    environmentId: host.environmentId,
    instanceId: host.instanceId,
    model: host.model,
    updatedAt: Date.now(),
    turns: [...(current?.turns ?? []), { ...turn, id: turn.id ?? uuidv4() }],
  };
  publish({
    ...state,
    conversations: [next, ...state.conversations.filter((c) => c.id !== next.id)],
  });
  persist(() => storage.setItemAsync(next.id, JSON.stringify(next)));
  return next;
}

export function removeAssistantConversation(id: string) {
  publish({ ...state, conversations: state.conversations.filter((c) => c.id !== id) });
  persist(() => storage.removeItemAsync(id));
}

export function useAssistantHistory() {
  return useSyncExternalStore(subscribe, () => state);
}
