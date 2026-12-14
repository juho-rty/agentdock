import { requireOptionalNativeModule } from "expo";

import { createAssistantVoice, type NativeAssistantVoice } from "./assistantVoiceClient";

export const {
  isAssistantVoiceAvailable,
  requestAssistantVoicePermissions,
  startAssistantDictation,
  speakAssistantText,
  stopAssistantSpeech,
} = createAssistantVoice(requireOptionalNativeModule<NativeAssistantVoice>("T3AssistantVoice"));
