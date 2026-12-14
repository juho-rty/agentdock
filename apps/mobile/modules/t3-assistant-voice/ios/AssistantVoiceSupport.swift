import Foundation

/// The running transcript of one dictation session.
///
/// Since iOS 17 the recognizer can start over after a pause and report only the new utterance.
/// A result with metadata ends an utterance, so its text is kept and later results are appended,
/// unless a later result repeats the kept text, in which case it already holds everything.
/// An empty result, which can follow a pause or `endAudio()`, never erases what was heard.
struct AssistantTranscript {
  private var finished = ""
  private var current = ""
  private(set) var text = ""

  /// Applies one recognition result and reports whether the transcript changed.
  mutating func apply(_ result: String, endsUtterance: Bool) -> Bool {
    let trimmed = result.trimmingCharacters(in: .whitespacesAndNewlines)
    let latest = trimmed.isEmpty ? current : trimmed
    let kept = transcriptTokens(finished)
    if !kept.isEmpty, transcriptTokens(trimmed).starts(with: kept) {
      finished = ""
    }
    if endsUtterance {
      finished = joined(finished, latest)
      current = ""
    } else {
      current = latest
    }
    let next = joined(finished, current)
    guard next != text else { return false }
    text = next
    return true
  }
}

/// Lowercased words without punctuation; scripts written without spaces give one token per character.
func transcriptTokens(_ text: String) -> [String] {
  var tokens: [String] = []
  var word = ""
  func endWord() {
    if !word.isEmpty { tokens.append(word) }
    word = ""
  }
  for character in text.lowercased() {
    guard character.isLetter || character.isNumber else {
      endWord()
      continue
    }
    if character.unicodeScalars.contains(where: isWrittenWithoutSpaces) {
      endWord()
      tokens.append(String(character))
    } else {
      word.append(character)
    }
  }
  endWord()
  return tokens
}

/// Han, kana and Thai.
private func isWrittenWithoutSpaces(_ scalar: Unicode.Scalar) -> Bool {
  scalar.properties.isIdeographic || (0x3040...0x30FF).contains(scalar.value)
    || (0x0E00...0x0E7F).contains(scalar.value)
}

private func joined(_ head: String, _ tail: String) -> String {
  head.isEmpty ? tail : tail.isEmpty ? head : "\(head) \(tail)"
}

/// The supported locale closest to `identifier`: the same language, preferring the same region,
/// then the language's usual region, then the same script.
func closestLocale(to identifier: String, in supported: [Locale]) -> Locale? {
  let wanted = Locale.Language(identifier: Locale.Language(identifier: identifier).maximalIdentifier)
  guard let code = wanted.languageCode else { return nil }
  let usual = Locale.Language(
    identifier: [code.identifier, wanted.script?.identifier].compactMap { $0 }.joined(separator: "-")
  ).maximalIdentifier
  let candidates = supported
    .filter { $0.language.languageCode == code }
    .sorted { $0.identifier < $1.identifier }
  func maximal(_ locale: Locale) -> String { locale.language.maximalIdentifier }
  return candidates.first { maximal($0) == wanted.maximalIdentifier }
    ?? candidates.first { maximal($0) == usual }
    ?? candidates.first { Locale.Language(identifier: maximal($0)).script == wanted.script }
    ?? candidates.first
}
