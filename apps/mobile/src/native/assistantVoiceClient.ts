type AssistantVoicePermission = "granted" | "denied";

/** The iOS `T3AssistantVoice` module. Its errors carry a `code` (see `voiceError`). */
export interface NativeAssistantVoice {
  isAvailable(): boolean;
  requestPermissions(): Promise<AssistantVoicePermission>;
  /** Resolves with the final transcript when listening ends. */
  startDictation(id: number, locale: string, endOnSilenceMs: number): Promise<string>;
  stopDictation(id: number): void;
  cancelDictation(id: number): void;
  speak(text: string, locale: string): Promise<void>;
  stopSpeaking(): void;
  addListener(
    event: "onDictationPartial",
    listener: (event: { readonly id: number; readonly text: string }) => void,
  ): { remove(): void };
}

interface AssistantDictationOptions {
  /** A BCP 47 language tag. Defaults to the device's preferred language. */
  readonly locale?: string;
  /** Receives the whole transcript so far each time it changes, ending with the final text. */
  readonly onPartial: (text: string) => void;
  /**
   * Ends listening once the speaker has been quiet this long after saying something, or after
   * 8 seconds (or this long, if longer) when nothing is heard. Without it, listening runs until stopped.
   */
  readonly endOnSilenceMs?: number;
}

interface AssistantDictation {
  /** Stops listening and resolves with the final transcript. */
  readonly stop: () => Promise<string>;
  /** Stops listening and discards what was heard: `done` resolves with an empty string. */
  readonly cancel: () => void;
  /** The final transcript, or an empty string when nothing was heard. */
  readonly done: Promise<string>;
}

/**
 * Codes: ERR_ASSISTANT_VOICE_UNAVAILABLE (no native module, no recognizer for the language, no
 * microphone), ERR_ASSISTANT_VOICE_PERMISSION, ERR_ASSISTANT_VOICE_INTERRUPTED (a call, Siri, or
 * the app leaving the foreground) and ERR_ASSISTANT_VOICE_FAILED.
 */
const voiceError = (code: string, message: string) => Object.assign(new Error(message), { code });

const unavailable = () =>
  voiceError("ERR_ASSISTANT_VOICE_UNAVAILABLE", "Voice input isn't available on this device.");

export function createAssistantVoice(native: NativeAssistantVoice | null) {
  const available = native?.isAvailable() ?? false;
  let lastDictationId = 0;

  function startAssistantDictation(options: AssistantDictationOptions): AssistantDictation {
    if (!native) {
      const done = Promise.reject(unavailable());
      return { done, stop: () => done, cancel: () => {} };
    }
    const id = ++lastDictationId;
    let started = false;
    let stopped = false;
    let cancelled = false;
    let settled = false;
    let transcript = "";
    const report = (text: string) => {
      if (settled || cancelled || !text || text === transcript) return;
      transcript = text;
      options.onPartial(text);
    };
    const subscription = native.addListener("onDictationPartial", (event) => {
      if (event.id === id) report(event.text);
    });
    const listen = async () => {
      if ((await native.requestPermissions()) !== "granted") {
        throw voiceError(
          "ERR_ASSISTANT_VOICE_PERMISSION",
          "Allow microphone and speech recognition access in Settings to use voice input.",
        );
      }
      if (stopped || cancelled) return "";
      started = true;
      return native.startDictation(id, options.locale ?? "", options.endOnSilenceMs ?? 0);
    };
    const done = listen()
      .then(
        (text) => {
          report(text);
          return cancelled ? "" : text;
        },
        (error: unknown) => {
          if (cancelled) return "";
          throw error;
        },
      )
      .finally(() => {
        settled = true;
        subscription.remove();
      });
    return {
      done,
      stop: () => {
        if (!settled && !stopped && !cancelled) {
          stopped = true;
          if (started) native.stopDictation(id);
        }
        return done;
      },
      cancel: () => {
        if (settled || cancelled) return;
        cancelled = true;
        if (started) native.cancelDictation(id);
      },
    };
  }

  return {
    isAssistantVoiceAvailable: (): boolean => available,
    requestAssistantVoicePermissions: (): Promise<AssistantVoicePermission> =>
      native ? native.requestPermissions() : Promise.resolve("denied"),
    startAssistantDictation,
    /**
     * Reads Markdown aloud as plain prose. Resolves when it finishes or is stopped, and rejects with
     * ERR_ASSISTANT_VOICE_INTERRUPTED when a call, Siri or leaving the app cuts it off.
     */
    speakAssistantText: (text: string, options?: { readonly locale?: string }): Promise<void> => {
      if (!native) return Promise.reject(unavailable());
      const speech = speakableText(text);
      return speech ? native.speak(speech, options?.locale ?? "") : Promise.resolve();
    },
    stopAssistantSpeech: (): void => native?.stopSpeaking(),
  };
}

/** Markdown as it should sound: no code blocks, images, link targets or formatting marks. */
export function speakableText(markdown: string): string {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    if (TABLE_DIVIDER.test(line) || THEMATIC_BREAK.test(line)) continue;
    lines.push(speakableLine(line));
  }
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/;
const THEMATIC_BREAK = /^\s*([-*_])(?:\s*\1){2,}\s*$/;

function speakableLine(line: string): string {
  const text = /^\s*\|.*\|\s*$/.test(line)
    ? line
        .trim()
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join(", ")
    : line;
  return text
    .replace(/^(?:\s*>\s?)+/, "")
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/https?:\/\/([^/\s)>\]]+)[^\s)>\]]*/g, "$1")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)\*(?![\w*])/g, "$1$2")
    .replace(/(^|\W)_(?=\S)([^_\n]+?)_(?!\w)/g, "$1$2")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
