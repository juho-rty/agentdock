#!/bin/bash
set -euo pipefail
module_dir=$(cd "$(dirname "$0")/.." && pwd)
output=$(mktemp -d)
trap 'rm -rf "$output"' EXIT
# The transcript and locale helpers are plain Foundation, so they build and run on the Mac.
xcrun swiftc "$module_dir/ios/AssistantVoiceSupport.swift" "$module_dir/tests/ios/main.swift" \
  -o "$output/assistant-voice-tests"
"$output/assistant-voice-tests"
