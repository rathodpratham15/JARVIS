#!/bin/sh
# Build SAKHA.app and SAKHA.dmg.   Usage: SAKHA_DEFAULT_SERVER=https://api.example.com sh desktop/build_mac.sh
# Optional signing/notarization (needs an Apple Developer account):
#   PYTHON=/path/to/python (default python3; needs desktop/requirements.txt installed)
#   CODESIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)"
#   APPLE_ID, APPLE_TEAM_ID, APPLE_APP_PASSWORD  (app-specific password) for notarization
set -e
cd "$(dirname "$0")"
PY="${PYTHON:-python3}"
"$PY" make_icons.py
if [ -n "$SAKHA_DEFAULT_SERVER" ]; then printf '{"server": "%s"}\n' "$SAKHA_DEFAULT_SERVER" > desktop_defaults.json; fi
"$PY" -m PyInstaller --noconfirm --distpath dist --workpath build sakha_desktop.spec
APP="dist/SAKHA.app"
test -d "$APP" || { echo "build failed: $APP missing"; exit 1; }
"$APP/Contents/MacOS/SAKHA" --selftest
if [ -n "$CODESIGN_IDENTITY" ]; then
  codesign --force --deep --options runtime --timestamp --sign "$CODESIGN_IDENTITY" "$APP"
  codesign --verify --deep --strict "$APP"
else
  echo "NOTE: not signed (no CODESIGN_IDENTITY). Gatekeeper will warn; right-click > Open to run it."
fi
rm -rf dist/dmg && mkdir -p dist/dmg && cp -R "$APP" dist/dmg/ && ln -s /Applications dist/dmg/Applications
hdiutil create -volname "SAKHA" -srcfolder dist/dmg -ov -format UDZO dist/SAKHA.dmg
if [ -n "$CODESIGN_IDENTITY" ] && [ -n "$APPLE_ID" ]; then
  codesign --force --timestamp --sign "$CODESIGN_IDENTITY" dist/SAKHA.dmg
  xcrun notarytool submit dist/SAKHA.dmg --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_PASSWORD" --wait
  xcrun stapler staple dist/SAKHA.dmg
fi
echo "Built desktop/dist/SAKHA.dmg"
