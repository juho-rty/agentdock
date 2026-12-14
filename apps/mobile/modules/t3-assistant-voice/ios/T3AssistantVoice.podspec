Pod::Spec.new do |s|
  s.name = 'T3AssistantVoice'
  s.version = '1.0.0'
  s.summary = 'On-device dictation and read-aloud for the AgentDock Assistant.'
  s.description = 'Live speech recognition with SFSpeechRecognizer and speech synthesis with AVSpeechSynthesizer. Needs only the microphone and speech recognition purpose strings, no entitlements, so it works in lite and Personal Team builds.'
  s.author = 'T3 Tools'
  s.homepage = 'https://t3tools.com'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.frameworks = 'AVFoundation', 'NaturalLanguage', 'Speech'
end
