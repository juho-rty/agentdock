#!/usr/bin/env bash
# Builds the AgentDock iPhone app from this checkout, signs it for App Store distribution with the
# owner's paid team (Xcode cloud signing through an App Store Connect API key), and uploads it to
# TestFlight. Internal testers then get it through the TestFlight app from anywhere.
#
# The API key stays outside the repo: ~/.appstoreconnect/agentdock.json holds
# {"keyId", "issuerId", "keyPath"}. Caches and archives go to AGENTDOCK_TESTFLIGHT_WORK_DIR.
#
#   scripts/ios-testflight.sh                # build and upload
#   scripts/ios-testflight.sh --export-only  # build and export an .ipa without uploading
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/share/vite-plus/bin:$PATH"
export LANG="${LANG:-en_US.UTF-8}"
export LC_ALL="${LC_ALL:-en_US.UTF-8}"

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MOBILE_DIR="$REPO_ROOT/apps/mobile"
WORK_DIR="${AGENTDOCK_TESTFLIGHT_WORK_DIR:-/Volumes/LAB_SSD/Caches/ios-testflight}"
# The Mac mini's internal disk is small: keep temp files and tool caches on the SSD.
export TMPDIR="${AGENTDOCK_TESTFLIGHT_TMPDIR:-/Volumes/LAB_SSD/t}"
export CP_CACHE_DIR="${CP_CACHE_DIR:-/Volumes/LAB_SSD/Caches/CocoaPods}"
export npm_config_cache="${npm_config_cache:-/Volumes/LAB_SSD/Caches/npm}"
mkdir -p "$TMPDIR"
CONFIG="${AGENTDOCK_ASC_CONFIG:-$HOME/.appstoreconnect/agentdock.json}"
UPLOAD=1
[[ "${1:-}" == "--export-only" ]] && UPLOAD=0

read -r KEY_ID ISSUER_ID KEY_PATH < <(
  python3 - "$CONFIG" <<'PY'
import json, os, sys
config = json.load(open(sys.argv[1]))
print(config["keyId"], config["issuerId"], os.path.expanduser(config["keyPath"]))
PY
)
AUTH=(
  -allowProvisioningUpdates
  -authenticationKeyPath "$KEY_PATH"
  -authenticationKeyID "$KEY_ID"
  -authenticationKeyIssuerID "$ISSUER_ID"
)

export APP_VARIANT=production
# The owner's bundle ID and the lite entitlements the App ID is registered with.
export T3CODE_IOS_PERSONAL_TEAM=1
export T3CODE_IOS_TEAM_ID="${T3CODE_IOS_TEAM_ID:-W8L2W3HW34}"
export T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID="${T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID:-kr.ac.snu.jeongjuho.agentdock}"
# TestFlight delivers updates, so the app shows no Wi-Fi update banner or 7-day signing expiry.
export AGENTDOCK_IOS_TESTFLIGHT=1
unset AGENTDOCK_PROVISIONING_EXPIRES_AT
export EXPO_NO_GIT_STATUS=1
# The Assistant runs on the Mac mini.
export EXPO_PUBLIC_AGENTDOCK_ASSISTANT_ENVIRONMENT="${EXPO_PUBLIC_AGENTDOCK_ASSISTANT_ENVIRONMENT-532b65e4-23d5-40af-9d07-df89c585ce47}"

# App Store versions are up to three dot-separated integers: v0.1.64-local.3 ships as 0.1.64.
RELEASE_TAG="$(git -C "$REPO_ROOT" describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)"
VERSION="${RELEASE_TAG#v}"
VERSION="${VERSION%%-*}"
[[ -n "$VERSION" ]] && export T3CODE_MOBILE_VERSION="$VERSION"
# YYMMDD.HHMM keeps each integer small and every later build higher.
BUILD_NUMBER="${AGENTDOCK_BUILD_NUMBER:-$(date +%y%m%d).$((10#$(date +%H%M)))}"
COMMIT="$(git -C "$REPO_ROOT" rev-parse --short HEAD)"

mkdir -p "$WORK_DIR/archives"
echo "==> AgentDock $COMMIT, build $BUILD_NUMBER, team $T3CODE_IOS_TEAM_ID (upload: $UPLOAD)"

echo "==> Expo prebuild (clean)"
(cd "$MOBILE_DIR" && npx expo prebuild --clean --platform ios)

# Expo reads this file twice. Keep the exact compiler selected by CocoaPods.
cat >>"$MOBILE_DIR/ios/.xcode.env.local" <<'ENV'

if [[ -n "${HERMES_CLI_PATH:-}" && -z "${AGENTDOCK_HERMESC:-}" ]]; then
  export AGENTDOCK_HERMESC="$HERMES_CLI_PATH"
  export HERMES_CLI_PATH="$SRCROOT/../../../scripts/ios-hermesc.sh"
fi
ENV

WORKSPACE="$(find "$MOBILE_DIR/ios" -maxdepth 1 -name '*.xcworkspace' | head -n 1)"
SCHEME="$(basename "$WORKSPACE" .xcworkspace)"
PLIST="$MOBILE_DIR/ios/$SCHEME/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$PLIST"
if [[ -n "$VERSION" ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$PLIST"
fi

ARCHIVE="$WORK_DIR/archives/AgentDock-$BUILD_NUMBER.xcarchive"
echo "==> Archive"
xcodebuild \
  -workspace "$WORKSPACE" \
  -scheme "$SCHEME" \
  -configuration Release \
  -destination "generic/platform=iOS" \
  -derivedDataPath "$WORK_DIR/DerivedData" \
  -archivePath "$ARCHIVE" \
  "${AUTH[@]}" \
  DEVELOPMENT_TEAM="$T3CODE_IOS_TEAM_ID" \
  CODE_SIGN_STYLE=Automatic \
  archive | tail -n 30

EXPORT_OPTIONS="$WORK_DIR/ExportOptions.plist"
cat >"$EXPORT_OPTIONS" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>$T3CODE_IOS_TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST

EXPORT_DIR="$WORK_DIR/export-$BUILD_NUMBER"
echo "==> Export"
rm -rf "$EXPORT_DIR"
xcodebuild \
  -exportArchive \
  -archivePath "$ARCHIVE" \
  -exportOptionsPlist "$EXPORT_OPTIONS" \
  -exportPath "$EXPORT_DIR" \
  "${AUTH[@]}" | tail -n 30
IPA="$(find "$EXPORT_DIR" -maxdepth 1 -name '*.ipa' | head -n 1)"
[[ -n "$IPA" ]] || { echo "No .ipa in $EXPORT_DIR" >&2; exit 1; }

# xcodebuild's own upload signs with one token, so an upload slower than its lifetime fails
# ("Account credentials have expired"). altool holds the key and signs each request.
if [[ "$UPLOAD" -eq 1 ]]; then
  uploaded=0
  for attempt in 1 2 3; do
    echo "==> Upload (attempt $attempt)"
    if output="$(xcrun altool --upload-package "$IPA" --api-key "$KEY_ID" --api-issuer "$ISSUER_ID" --p8-file-path "$KEY_PATH" 2>&1)"; then
      echo "$output" | tail -n 5
      uploaded=1
      break
    fi
    echo "$output" | tail -n 15
    # An earlier attempt that did reach App Store Connect makes the retry a duplicate.
    if grep -qiE "redundant binary|previously uploaded|already been uploaded" <<<"$output"; then
      uploaded=1
      break
    fi
  done
  [[ "$uploaded" -eq 1 ]] || { echo "Upload failed after 3 attempts" >&2; exit 1; }
  rm -rf "$EXPORT_DIR"
fi

# Keep the three newest archives for symbolication and rollback.
ls -1dt "$WORK_DIR"/archives/*.xcarchive 2>/dev/null | tail -n +4 | while read -r old; do rm -rf "$old"; done

echo "==> Done: build $BUILD_NUMBER from $COMMIT (upload: $UPLOAD)"
