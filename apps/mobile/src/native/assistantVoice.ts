import { createAssistantVoice } from "./assistantVoiceClient";

// Only iOS has the native module (assistantVoice.ios.ts); elsewhere voice input reports unavailable.
export const {
  isAssistantVoiceAvailable,
  requestAssistantVoicePermissions,
  startAssistantDictation,
  speakAssistantText,
  stopAssistantSpeech,
} = createAssistantVoice(null);
