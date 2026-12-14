import { useEffect, useRef, useState } from "react";

import type { TextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  advanceAssistantVoice,
  assistantSpeechChunks,
  assistantSpeechLang,
  latestAssistantRowId,
  type AssistantFeedRow,
  type AssistantVoiceState,
} from "./assistantPage.logic";

/** Microphone levels (0–1): above the first the user is talking, below the second they paused. */
const SPEAKING_LEVEL = 0.15;
const QUIET_LEVEL = 0.06;
const PAUSE_ENDS_MESSAGE_MS = 1_500;

function canSpeakAloud(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/**
 * Hands-free conversation on top of the composer's dictation: listen until the user pauses,
 * send the transcript, read the Assistant's reply aloud, then listen again until ended.
 */
export function useAssistantVoiceMode(input: {
  readonly speech: TextFieldSpeech;
  readonly rows: ReadonlyArray<AssistantFeedRow>;
  readonly busy: boolean;
  readonly waitingOnUser: boolean;
  readonly locale: string;
  readonly onSend: (text: string) => Promise<boolean>;
}) {
  const { speech } = input;
  const [voice, setVoice] = useState<AssistantVoiceState>({ phase: "off" });
  const next = advanceAssistantVoice(voice, {
    rows: input.rows,
    busy: input.busy,
    waitingOnUser: input.waitingOnUser,
    canSpeak: canSpeakAloud(),
    captureFailed: !speech.available || speech.state.phase === "error",
  });
  if (next !== voice) setVoice(next);

  const sendSpokenMessage = useStableCallback(() => {
    if (voice.phase !== "listening") return;
    const turn = voice.turn;
    const after = latestAssistantRowId(input.rows);
    setVoice({ phase: "sending", turn });
    speech.submitAfterDictation((text) => {
      const message = text.trim();
      setVoice((current) =>
        current.phase !== "sending" || current.turn !== turn
          ? current
          : message
            ? { phase: "waiting", turn, after, sawBusy: false }
            : { phase: "listening", turn: turn + 1 },
      );
      if (!message) return;
      void input.onSend(message).then((sent) => {
        if (!sent) setVoice({ phase: "off" });
      });
    });
  });

  const listeningTurn = voice.phase === "listening" ? voice.turn : null;
  const startCapture = speech.start;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- turns the microphone on each time voice mode listens again
  useEffect(() => {
    if (listeningTurn !== null) void startCapture();
  }, [listeningTurn, startCapture]);

  const pauseTimer = useRef<number | null>(null);
  const heardSpeech = useRef(false);
  const recording = voice.phase === "listening" && speech.state.phase === "recording";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends a spoken message after a pause, read from the live microphone level
  useEffect(() => {
    const clearPause = () => {
      if (pauseTimer.current !== null) window.clearTimeout(pauseTimer.current);
      pauseTimer.current = null;
    };
    if (!recording) {
      heardSpeech.current = false;
      clearPause();
      return;
    }
    if (speech.level >= SPEAKING_LEVEL) {
      heardSpeech.current = true;
      clearPause();
    } else if (heardSpeech.current && speech.level <= QUIET_LEVEL && pauseTimer.current === null) {
      pauseTimer.current = window.setTimeout(() => {
        pauseTimer.current = null;
        sendSpokenMessage();
      }, PAUSE_ENDS_MESSAGE_MS);
    }
  }, [recording, speech.level, sendSpokenMessage]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops a pending pause timer when the composer goes away
  useEffect(
    () => () => {
      if (pauseTimer.current !== null) window.clearTimeout(pauseTimer.current);
    },
    [],
  );

  const speakingKey = voice.phase === "speaking" ? `${voice.turn}:${voice.replyId}` : null;
  const speakingText = voice.phase === "speaking" ? voice.text : "";
  const { locale } = input;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the reply aloud with the browser's speech synthesis, then listens again
  useEffect(() => {
    if (speakingKey === null) return;
    const synth = window.speechSynthesis;
    let active = true;
    const finished = () => {
      if (!active) return;
      active = false;
      setVoice((current) =>
        current.phase === "speaking" ? { phase: "listening", turn: current.turn + 1 } : current,
      );
    };
    // Chrome drops a `speak` that directly follows an idle `cancel`.
    if (synth.speaking || synth.pending) synth.cancel();
    const lang = assistantSpeechLang(speakingText, locale);
    const chunks = assistantSpeechChunks(speakingText);
    // Held here so Chrome cannot collect an utterance before its end event fires.
    const utterances = chunks.map((chunk, index) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.lang = lang;
      utterance.addEventListener("error", finished);
      if (index === chunks.length - 1) utterance.addEventListener("end", finished);
      return utterance;
    });
    for (const utterance of utterances) synth.speak(utterance);
    return () => {
      active = false;
      utterances.length = 0;
      synth.cancel();
    };
  }, [speakingKey, speakingText, locale]);

  return {
    voice,
    active: voice.phase !== "off",
    recording,
    start: () => {
      speech.cancel();
      setVoice({ phase: "listening", turn: 1 });
    },
    end: () => {
      setVoice({ phase: "off" });
      speech.cancel();
      if (canSpeakAloud()) window.speechSynthesis.cancel();
    },
    sendNow: sendSpokenMessage,
  };
}
