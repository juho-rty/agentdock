#!/bin/bash
# A headless archive can block indefinitely when macOS asks hermesc for removable
# volume access. Keep just the compiler and its bundle in the user's local temp directory.
set -euo pipefail

if [[ $# -lt 3 || "${@: -3:1}" != -out ]]; then
  echo "Expected react-native-xcode.sh to pass -out <destination> <bundle> last" >&2
  exit 1
fi
output="${@: -2:1}"
input="${@: -1}"
work="$(mktemp -d "$(/usr/bin/getconf DARWIN_USER_TEMP_DIR)/agentdock-hermes.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT

cp "${AGENTDOCK_HERMESC:?Missing CocoaPods Hermes compiler}" "$work/hermesc"
cp "$input" "$work/main.jsbundle"
(
  cd "$work"
  TMPDIR="$work" ./hermesc "${@:1:$#-3}" -out main.hbc main.jsbundle
)
cp "$work/main.hbc" "$output"
if [[ -f "$work/main.hbc.map" ]]; then
  cp "$work/main.hbc.map" "$output.map"
fi
