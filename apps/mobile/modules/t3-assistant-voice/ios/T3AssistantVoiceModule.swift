import AVFoundation
import ExpoModulesCore
import NaturalLanguage
import Speech

/// With silence detection on, how long to wait for the first words before giving up.
private let noSpeechTimeout: TimeInterval = 8
/// How long to wait for the recognizer's final result after the microphone stops.
private let finalResultTimeout: TimeInterval = 2

/// Dictation and read-aloud for the Assistant's voice mode. Everything runs on the main queue.
public final class T3AssistantVoiceModule: Module {
  private var dictation: Dictation?
  private var synthesizer: AVSpeechSynthesizer?
  private var utterances: [(utterance: AVSpeechUtterance, promise: Promise)] = []
  private let audioSession = AssistantAudioSession()
  private var observers: [NSObjectProtocol] = []
  private lazy var speechDelegate = SpeechDelegate { [weak self] utterance in
    self?.finishSpeaking(utterance)
  }

  public func definition() -> ModuleDefinition {
    Name("T3AssistantVoice")
    Events("onDictationPartial")

    OnCreate {
      self.observeAudioSession()
    }

    OnDestroy {
      DispatchQueue.main.async { self.tearDown() }
    }

    OnAppEntersBackground {
      // Lite and Personal Team builds have no background audio mode, so iOS would cut both off
      // anyway; every build ends voice mode the same way.
      DispatchQueue.main.async { self.interrupt() }
    }

    Function("isAvailable") {
      hasPurposeStrings()
    }

    AsyncFunction("requestPermissions") { (promise: Promise) in
      requestVoicePermissions { promise.resolve($0 ? "granted" : "denied") }
    }.runOnQueue(.main)

    AsyncFunction("startDictation") { (id: Int, locale: String, endOnSilenceMs: Double, promise: Promise) in
      self.startDictation(id: id, locale: locale, endOnSilenceMs: endOnSilenceMs, promise: promise)
    }.runOnQueue(.main)

    Function("stopDictation") { (id: Int) in
      DispatchQueue.main.async {
        if let session = self.dictation, session.id == id { self.stop(session) }
      }
    }

    Function("cancelDictation") { (id: Int) in
      DispatchQueue.main.async {
        if let session = self.dictation, session.id == id { self.finish(session, .cancelled) }
      }
    }

    AsyncFunction("speak") { (text: String, locale: String, promise: Promise) in
      self.speak(text, locale: locale, promise: promise)
    }.runOnQueue(.main)

    Function("stopSpeaking") {
      DispatchQueue.main.async { self.stopSpeaking() }
    }
  }

  // MARK: - Dictation

  private func startDictation(id: Int, locale: String, endOnSilenceMs: Double, promise: Promise) {
    if let current = dictation {
      finish(current, current.stopping ? .completed : .cancelled)
    }
    stopSpeaking()
    guard hasPurposeStrings() else {
      return promise.reject(voiceException("ERR_ASSISTANT_VOICE_UNAVAILABLE", "Voice input isn't available in this build."))
    }
    guard SFSpeechRecognizer.authorizationStatus() == .authorized,
      AVAudioApplication.shared.recordPermission == .granted
    else {
      return promise.reject(voiceException(
        "ERR_ASSISTANT_VOICE_PERMISSION",
        "Allow microphone and speech recognition access in Settings to use voice input."
      ))
    }
    guard let recognizer = SFSpeechRecognizer(locale: recognitionLocale(locale)), recognizer.isAvailable else {
      return promise.reject(voiceException("ERR_ASSISTANT_VOICE_UNAVAILABLE", "Speech recognition isn't available right now."))
    }
    recognizer.queue = .main
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    request.addsPunctuation = true
    request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition

    do {
      try audioSession.begin(.listening)
    } catch {
      return promise.reject(voiceException("ERR_ASSISTANT_VOICE_FAILED", error.localizedDescription))
    }
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      audioSession.end(.listening)
      return promise.reject(voiceException("ERR_ASSISTANT_VOICE_UNAVAILABLE", "No microphone is available."))
    }
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      request.append(buffer)
    }
    engine.prepare()
    do {
      try engine.start()
    } catch {
      input.removeTap(onBus: 0)
      audioSession.end(.listening)
      return promise.reject(voiceException("ERR_ASSISTANT_VOICE_FAILED", error.localizedDescription))
    }

    let session = Dictation(
      id: id,
      promise: promise,
      recognizer: recognizer,
      request: request,
      engine: engine,
      endOnSilence: endOnSilenceMs > 0 ? endOnSilenceMs / 1000 : nil
    )
    dictation = session
    // A new route or input format stops the engine; keep what was heard so far.
    session.engineObserver = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
    ) { [weak self, weak session] _ in
      guard let self, let session else { return }
      self.stop(session)
    }
    session.task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      self?.handle(id: id, result: result, error: error)
    }
    armSilenceTimer(session)
  }

  private func handle(id: Int, result: SFSpeechRecognitionResult?, error: Error?) {
    guard let session = dictation, session.id == id else { return }
    if let result {
      let endsUtterance = result.isFinal || result.speechRecognitionMetadata != nil
      if session.transcript.apply(result.bestTranscription.formattedString, endsUtterance: endsUtterance) {
        sendEvent("onDictationPartial", ["id": id, "text": session.transcript.text])
        armSilenceTimer(session)
      }
      if result.isFinal {
        return finish(session, .completed)
      }
    }
    guard let error else { return }
    if session.stopping || !session.transcript.text.isEmpty || isNoSpeech(error) {
      finish(session, .completed)
    } else {
      finish(session, .failed(error))
    }
  }

  private func armSilenceTimer(_ session: Dictation) {
    guard let silence = session.endOnSilence, !session.stopping else { return }
    session.timer?.cancel()
    let timer = DispatchWorkItem { [weak self, weak session] in
      guard let self, let session else { return }
      self.stop(session)
    }
    session.timer = timer
    let delay = session.transcript.text.isEmpty ? max(silence, noSpeechTimeout) : silence
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: timer)
  }

  /// Stops the microphone and waits briefly for the recognizer's final result.
  private func stop(_ session: Dictation) {
    guard dictation === session, !session.stopping else { return }
    session.stopping = true
    session.timer?.cancel()
    releaseMicrophone(session)
    session.request.endAudio()
    let timer = DispatchWorkItem { [weak self, weak session] in
      guard let self, let session else { return }
      self.finish(session, .completed)
    }
    session.timer = timer
    DispatchQueue.main.asyncAfter(deadline: .now() + finalResultTimeout, execute: timer)
  }

  private func finish(_ session: Dictation, _ outcome: DictationOutcome) {
    guard dictation === session else { return }
    dictation = nil
    session.timer?.cancel()
    releaseMicrophone(session)
    session.task?.cancel()
    switch outcome {
    case .completed:
      session.promise.resolve(session.transcript.text)
    case .cancelled:
      session.promise.resolve("")
    case .interrupted:
      session.promise.reject(voiceException("ERR_ASSISTANT_VOICE_INTERRUPTED", "Listening was interrupted."))
    case .failed(let error):
      session.promise.reject(voiceException("ERR_ASSISTANT_VOICE_FAILED", error.localizedDescription))
    }
  }

  private func releaseMicrophone(_ session: Dictation) {
    guard session.listening else { return }
    session.listening = false
    session.engine.stop()
    session.engine.inputNode.removeTap(onBus: 0)
    if let observer = session.engineObserver {
      NotificationCenter.default.removeObserver(observer)
      session.engineObserver = nil
    }
    audioSession.end(.listening)
  }

  private func recognitionLocale(_ requested: String) -> Locale {
    let supported = Array(SFSpeechRecognizer.supportedLocales())
    let candidates = (requested.isEmpty ? [] : [requested]) + Locale.preferredLanguages + ["en-US"]
    for candidate in candidates {
      if let locale = closestLocale(to: candidate, in: supported) { return locale }
    }
    return Locale(identifier: "en-US")
  }

  // MARK: - Speech

  private func speak(_ text: String, locale: String, promise: Promise) {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return promise.resolve() }
    // The microphone would otherwise transcribe the voice.
    if let session = dictation { stop(session) }
    do {
      try audioSession.begin(.speaking)
    } catch {
      return promise.reject(voiceException("ERR_ASSISTANT_VOICE_FAILED", error.localizedDescription))
    }
    let utterance = AVSpeechUtterance(string: text)
    utterance.voice = speechVoice(locale: locale, text: text)
    utterance.prefersAssistiveTechnologySettings = true
    utterances.append((utterance, promise))
    (synthesizer ?? makeSynthesizer()).speak(utterance)
  }

  private func makeSynthesizer() -> AVSpeechSynthesizer {
    let synthesizer = AVSpeechSynthesizer()
    synthesizer.delegate = speechDelegate
    self.synthesizer = synthesizer
    return synthesizer
  }

  private func finishSpeaking(_ utterance: AVSpeechUtterance) {
    guard let index = utterances.firstIndex(where: { $0.utterance === utterance }) else { return }
    utterances.remove(at: index).promise.resolve()
    if utterances.isEmpty { audioSession.end(.speaking) }
  }

  private func stopSpeaking(interrupted: Bool = false) {
    guard !utterances.isEmpty else { return }
    let pending = utterances
    utterances.removeAll()
    // A synthesizer that was just stopped can drop the next utterance, so the next one is new.
    synthesizer?.stopSpeaking(at: .immediate)
    synthesizer = nil
    let error = interrupted ? voiceException("ERR_ASSISTANT_VOICE_INTERRUPTED", "Reading aloud was interrupted.") : nil
    for entry in pending {
      if let error { entry.promise.reject(error) } else { entry.promise.resolve() }
    }
    audioSession.end(.speaking)
  }

  /// The best installed voice for `locale`, or for the text's language when no locale is given.
  private func speechVoice(locale: String, text: String) -> AVSpeechSynthesisVoice? {
    let voices = AVSpeechSynthesisVoice.speechVoices().filter {
      !$0.voiceTraits.contains(.isNoveltyVoice) && !$0.voiceTraits.contains(.isPersonalVoice)
    }
    let wanted = locale.isEmpty ? spokenLanguage(of: text) : locale
    guard let match = closestLocale(to: wanted, in: voices.map { Locale(identifier: $0.language) }) else {
      return nil
    }
    return voices
      .filter { Locale(identifier: $0.language).identifier == match.identifier }
      .max { $0.quality.rawValue < $1.quality.rawValue }
  }

  private func spokenLanguage(of text: String) -> String {
    let preferred = Locale.preferredLanguages.first ?? "en-US"
    let recognizer = NLLanguageRecognizer()
    recognizer.processString(text)
    guard let (language, confidence) = recognizer.languageHypotheses(withMaximum: 1).first,
      confidence >= 0.5,
      Locale.Language(identifier: language.rawValue).languageCode != Locale.Language(identifier: preferred).languageCode
    else { return preferred }
    return language.rawValue
  }

  // MARK: - Interruptions

  private func observeAudioSession() {
    let center = NotificationCenter.default
    observers = [
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] notification in
        guard let rawType = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
          AVAudioSession.InterruptionType(rawValue: rawType) == .began
        else { return }
        self?.interrupt()
      },
      center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
        guard let self else { return }
        self.audioSession.reset()
        self.interrupt()
        self.synthesizer = nil
      },
    ]
  }

  private func interrupt() {
    if let session = dictation { finish(session, .interrupted) }
    stopSpeaking(interrupted: true)
  }

  private func tearDown() {
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    if let session = dictation { finish(session, .cancelled) }
    stopSpeaking()
  }
}

private enum DictationOutcome {
  case completed
  case cancelled
  case interrupted
  case failed(Error)
}

private final class Dictation {
  let id: Int
  let promise: Promise
  let recognizer: SFSpeechRecognizer
  let request: SFSpeechAudioBufferRecognitionRequest
  let engine: AVAudioEngine
  let endOnSilence: TimeInterval?
  var task: SFSpeechRecognitionTask?
  var transcript = AssistantTranscript()
  var timer: DispatchWorkItem?
  var engineObserver: NSObjectProtocol?
  var listening = true
  var stopping = false

  init(
    id: Int,
    promise: Promise,
    recognizer: SFSpeechRecognizer,
    request: SFSpeechAudioBufferRecognitionRequest,
    engine: AVAudioEngine,
    endOnSilence: TimeInterval?
  ) {
    self.id = id
    self.promise = promise
    self.recognizer = recognizer
    self.request = request
    self.engine = engine
    self.endOnSilence = endOnSilence
  }
}

/// Sets up the shared audio session while the module listens or speaks, then restores the
/// category it found and lets other apps' audio resume.
private final class AssistantAudioSession {
  enum Use {
    case listening
    case speaking
  }

  private struct Saved {
    let category: AVAudioSession.Category
    let mode: AVAudioSession.Mode
    let options: AVAudioSession.CategoryOptions
  }

  private var uses = Set<Use>()
  private var saved: Saved?
  private var retry: DispatchWorkItem?

  func begin(_ use: Use) throws {
    let session = AVAudioSession.sharedInstance()
    retry?.cancel()
    retry = nil
    if saved == nil {
      saved = Saved(category: session.category, mode: session.mode, options: session.categoryOptions)
    }
    do {
      switch use {
      case .listening:
        try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker, .allowBluetoothHFP])
      case .speaking:
        // Playback keeps reading aloud when the ring switch is set to silent.
        try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
      }
      try session.setActive(true)
    } catch {
      if uses.isEmpty { deactivate(attempt: 0) }
      throw error
    }
    uses.insert(use)
  }

  func end(_ use: Use) {
    guard uses.remove(use) != nil, uses.isEmpty else { return }
    deactivate(attempt: 0)
  }

  /// After a media services reset the system has already discarded the session's state.
  func reset() {
    retry?.cancel()
    retry = nil
    uses.removeAll()
    saved = nil
  }

  private func deactivate(attempt: Int) {
    guard let saved, uses.isEmpty else { return }
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setActive(false, options: .notifyOthersOnDeactivation)
    } catch where attempt < 3 {
      // Audio I/O that has just stopped can keep the session busy for a moment.
      let retry = DispatchWorkItem { [weak self] in self?.deactivate(attempt: attempt + 1) }
      self.retry = retry
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: retry)
      return
    } catch {}
    self.saved = nil
    try? session.setCategory(saved.category, mode: saved.mode, options: saved.options)
  }
}

private final class SpeechDelegate: NSObject, AVSpeechSynthesizerDelegate {
  private let onEnd: (AVSpeechUtterance) -> Void

  init(onEnd: @escaping (AVSpeechUtterance) -> Void) {
    self.onEnd = onEnd
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    DispatchQueue.main.async { self.onEnd(utterance) }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    DispatchQueue.main.async { self.onEnd(utterance) }
  }
}

/// Requesting access without the purpose string terminates the app, so the binary must carry both.
private func hasPurposeStrings() -> Bool {
  ["NSMicrophoneUsageDescription", "NSSpeechRecognitionUsageDescription"].allSatisfy {
    (Bundle.main.object(forInfoDictionaryKey: $0) as? String)?.isEmpty == false
  }
}

private func requestVoicePermissions(_ completion: @escaping (Bool) -> Void) {
  guard hasPurposeStrings() else { return completion(false) }
  requestSpeechRecognition { granted in
    guard granted else { return completion(false) }
    requestMicrophone(completion)
  }
}

private func requestSpeechRecognition(_ completion: @escaping (Bool) -> Void) {
  switch SFSpeechRecognizer.authorizationStatus() {
  case .authorized:
    completion(true)
  case .notDetermined:
    SFSpeechRecognizer.requestAuthorization { status in
      DispatchQueue.main.async { completion(status == .authorized) }
    }
  default:
    completion(false)
  }
}

private func requestMicrophone(_ completion: @escaping (Bool) -> Void) {
  switch AVAudioApplication.shared.recordPermission {
  case .granted:
    completion(true)
  case .undetermined:
    AVAudioApplication.requestRecordPermission { granted in
      DispatchQueue.main.async { completion(granted) }
    }
  default:
    completion(false)
  }
}

private func isNoSpeech(_ error: Error) -> Bool {
  let error = error as NSError
  return error.domain == "kAFAssistantErrorDomain" && error.code == 1110
}

private func voiceException(_ code: String, _ description: String) -> Exception {
  Exception(name: "AssistantVoiceException", description: description, code: code)
}
