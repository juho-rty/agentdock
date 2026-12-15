import { useSyncExternalStore } from "react";

const drafts = new Map<string, string>();
const listenersByKey = new Map<string, Set<() => void>>();

function notify(key: string): void {
  const listeners = listenersByKey.get(key);
  if (!listeners) return;
  for (const listener of listeners) listener();
}

function getAssistantDraftText(key: string): string {
  return drafts.get(key) ?? "";
}

export function setAssistantDraftText(
  key: string,
  next: string | ((current: string) => string),
): void {
  const current = drafts.get(key) ?? "";
  const resolved = typeof next === "function" ? next(current) : next;
  if (resolved === current) return;
  if (resolved.length === 0) drafts.delete(key);
  else drafts.set(key, resolved);
  notify(key);
}

export function restoreAssistantDraftText(key: string, text: string): void {
  if (!text) return;
  setAssistantDraftText(key, (current) => (current.trim() ? `${text}\n\n${current}` : text));
}

function subscribeAssistantDraftText(key: string, listener: () => void): () => void {
  let listeners = listenersByKey.get(key);
  if (!listeners) {
    listeners = new Set();
    listenersByKey.set(key, listeners);
  }
  listeners.add(listener);
  return () => {
    const active = listenersByKey.get(key);
    if (!active) return;
    active.delete(listener);
    if (active.size === 0) listenersByKey.delete(key);
  };
}

/** Subscribes a single composer to its Assistant draft without re-rendering the parent feed. */
export function useAssistantDraftText(key: string): string {
  return useSyncExternalStore(
    (listener) => subscribeAssistantDraftText(key, listener),
    () => getAssistantDraftText(key),
    () => "",
  );
}

export function resetAssistantDraftStoreForTests(): void {
  const activeKeys = [...listenersByKey.keys()];
  drafts.clear();
  for (const key of activeKeys) notify(key);
}
