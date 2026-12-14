import Foundation

func check(_ passed: Bool, _ message: String) {
  if !passed {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
  }
}

func transcript(_ results: [(String, Bool)]) -> String {
  var transcript = AssistantTranscript()
  for (text, endsUtterance) in results {
    _ = transcript.apply(text, endsUtterance: endsUtterance)
  }
  return transcript.text
}

// A recognizer that starts over after a pause keeps the earlier utterance.
check(
  transcript([("Hello", false), ("Hello world.", true), ("How", false), ("How are you", false)])
    == "Hello world. How are you",
  "a restarted utterance is appended"
)

// A recognizer that keeps reporting everything is not doubled, even when punctuation changes.
check(
  transcript([("Hello world.", true), ("Hello world, how", false), ("Hello world, how are you?", true)])
    == "Hello world, how are you?",
  "a cumulative result replaces the kept text"
)

// A new utterance that merely starts with the same letters is still new.
check(transcript([("No.", true), ("Nothing else", false)]) == "No. Nothing else", "prefix words, not letters")

// Scripts without spaces compare per character.
check(transcript([("你好", true), ("你好世界", false)]) == "你好世界", "cumulative Chinese is not doubled")
check(transcript([("你好", true), ("世界", false)]) == "你好 世界", "a restarted Chinese utterance is appended")

// The final result after a pause may be empty or repeat the last utterance.
check(transcript([("Hello world.", true), ("", true)]) == "Hello world.", "an empty final keeps the text")
check(transcript([("Hello world.", true), ("Hello world.", true)]) == "Hello world.", "a repeated final is not doubled")

// An empty result never erases what was heard.
check(transcript([("Hello", false), ("", false)]) == "Hello", "an empty partial keeps the text")
check(transcript([("Hello", false), ("", true)]) == "Hello", "an empty final keeps the last partial")

var changes = AssistantTranscript()
check(changes.apply("Hi", endsUtterance: false), "the first words change the transcript")
check(!changes.apply(" Hi ", endsUtterance: false), "the same words do not")

let supported = ["en-US", "en-GB", "en-AU", "ko-KR", "zh-CN", "zh-TW", "yue-CN", "fr-FR", "fr-CA", "pt-BR"]
  .map { Locale(identifier: $0) }

func closest(_ identifier: String) -> String? {
  closestLocale(to: identifier, in: supported)?.identifier
}

check(closest("en-GB") == "en-GB", "exact match")
check(closest("en") == "en-US", "a bare language picks its usual region")
check(closest("en-KR") == "en-US", "an unsupported region falls back to the usual one")
check(closest("ko") == "ko-KR", "Korean")
check(closest("zh-Hans-CN") == "zh-CN", "Simplified Chinese")
check(closest("zh-Hant") == "zh-TW", "Traditional Chinese")
check(closest("fr-BE") == "fr-FR", "French outside France and Canada")
check(closest("pt-PT") == "pt-BR", "the only Portuguese")
check(closest("de-DE") == nil, "unsupported language")
check(closest("") == nil, "empty identifier")

print("assistant voice tests passed")
