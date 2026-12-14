import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  isAssistantVoiceAvailable,
  speakAssistantText,
  startAssistantDictation,
  stopAssistantSpeech,
} from "../../native/assistantVoice";
import { getComposerDraftSnapshot, setComposerDraftText } from "../../state/use-composer-drafts";
import { assistantSpokenReply } from "./assistantSpeech";

type VoiceState =
  | { readonly phase: "off" }
  | { readonly phase: "listening" }
  | { readonly phase: "sending"; readonly transcript: string }
  | { readonly phase: "waiting"; readonly messageId: string }
  | { readonly phase: "speaking"; readonly text: string };

export type AssistantVoicePhase = "off" | "listening" | "waiting" | "speaking";

const OFF: VoiceState = { phase: "off" };
const LISTENING: VoiceState = { phase: "listening" };
/** Voice mode sends once the speaker has paused this long. */
const VOICE_PAUSE_MS = 1_500;

/** What to tell the user when voice stops on an error; null when there is nothing to say. */
function voiceErrorMessage(error: unknown, gt: ReturnType<typeof useGT>): string | null {
  const code =
    typeof error === "object" && error !== null && "code" in error ? String(error.code) : null;
  // A call, Siri or leaving the app interrupts listening; that needs no message.
  if (code === "ERR_ASSISTANT_VOICE_INTERRUPTED") return null;
  if (code === "ERR_ASSISTANT_VOICE_PERMISSION") {
    return gt("Allow microphone and speech recognition access in Settings to use voice.");
  }
  if (code === "ERR_ASSISTANT_VOICE_UNAVAILABLE") {
    return gt("Voice isn't available for this language on this device.");
  }
  return gt("Voice stopped unexpectedly. Try again.");
}

/**
 * The composer's mic (dictation into the field) and voice mode: listen, send what was heard,
 * read the reply aloud, listen again, until the user ends it. Voice runs on the iOS module only.
 */
export function useAssistantVoice(input: {
  readonly draftKey: string;
  readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly working: boolean;
  /** An approval or question needs the screen, so voice mode ends. */
  readonly blocked: boolean;
  readonly send: (text: string) => Promise<string | null>;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const [available] = useState(isAssistantVoiceAvailable);
  const [voice, setVoice] = useState<VoiceState>(OFF);
  const [heard, setHeard] = useState("");
  const [dictating, setDictating] = useState(false);
  const dictationRef = useRef<{
    readonly stop: () => Promise<string>;
    readonly cancel: () => void;
  } | null>(null);

  const reportError = (error: unknown) => {
    const message = voiceErrorMessage(error, gt);
    if (message) input.onError(message);
  };
  const reportVoiceError = useEffectEvent(reportError);
  const sendHeard = useEffectEvent((text: string) => input.send(text));

  if (voice.phase !== "off" && input.blocked) setVoice(OFF);
  // The reply is read once its turn has finished; a reply with no words goes straight back to listening.
  const reply =
    voice.phase === "waiting" && !input.working
      ? assistantSpokenReply(input.items, voice.messageId)
      : null;
  if (voice.phase === "waiting" && reply !== null) {
    setVoice(reply ? { phase: "speaking", text: reply } : LISTENING);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs each native step of voice mode (listen, send, speak) and stops it when the phase changes
  useEffect(() => {
    let current = true;
    if (voice.phase === "listening") {
      const dictation = startAssistantDictation({
        endOnSilenceMs: VOICE_PAUSE_MS,
        onPartial: (text) => {
          if (current) setHeard(text);
        },
      });
      void dictation.done.then(
        (text) => {
          if (!current) return;
          const transcript = text.trim();
          setHeard("");
          setVoice(transcript ? { phase: "sending", transcript } : OFF);
        },
        (error: unknown) => {
          if (!current) return;
          reportVoiceError(error);
          setVoice(OFF);
        },
      );
      return () => {
        current = false;
        dictation.cancel();
      };
    }
    if (voice.phase === "sending") {
      void sendHeard(voice.transcript).then((messageId) => {
        if (current) setVoice(messageId ? { phase: "waiting", messageId } : OFF);
      });
      return () => {
        current = false;
      };
    }
    if (voice.phase === "speaking") {
      speakAssistantText(voice.text).then(
        () => {
          if (current) setVoice(LISTENING);
        },
        (error: unknown) => {
          if (!current) return;
          reportVoiceError(error);
          setVoice(OFF);
        },
      );
      return () => {
        current = false;
        stopAssistantSpeech();
      };
    }
    return undefined;
  }, [voice]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops native dictation into the field when the composer unmounts
  useEffect(() => () => dictationRef.current?.cancel(), []);

  function toggleDictation() {
    if (dictationRef.current) {
      void dictationRef.current.stop();
      return;
    }
    const before = getComposerDraftSnapshot(input.draftKey).text.trimEnd();
    const prefix = before ? `${before} ` : "";
    const dictation = startAssistantDictation({
      onPartial: (text) => setComposerDraftText(input.draftKey, prefix + text),
    });
    dictationRef.current = dictation;
    setDictating(true);
    void dictation.done
      .catch((error: unknown) => reportError(error))
      .finally(() => {
        if (dictationRef.current === dictation) dictationRef.current = null;
        setDictating(false);
      });
  }

  function start() {
    dictationRef.current?.cancel();
    setHeard("");
    setVoice(LISTENING);
  }

  return {
    available,
    dictating,
    toggleDictation,
    phase: (voice.phase === "sending" ? "waiting" : voice.phase) satisfies AssistantVoicePhase,
    heard,
    start,
    end: () => {
      setHeard("");
      setVoice(OFF);
    },
  };
}
