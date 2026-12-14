# SAKHA desktop app

Double-click app that lets the hosted SAKHA use *your* computer (Computer Use). Sign in with your
SAKHA account, accept the screen-sharing notice, done. Works on macOS and Windows. Phones and tablets
cannot be controlled.

```
backend/src/jarvis/desktop_app.py     window + controller (sign in, agent thread, start at login)
backend/src/jarvis/desktop_agent.py   the agent loop (also usable from the command line)
desktop/                              PyInstaller spec, build scripts, Windows installer, CI helpers
```

## Build locally
macOS:   `pip install -r desktop/requirements.txt && SAKHA_DEFAULT_SERVER=https://<backend> PYTHON=$(which python) sh desktop/build_mac.sh`
Windows: `pip install -r desktop\requirements.txt; $env:SAKHA_DEFAULT_SERVER="https://<backend>"; powershell -File desktop\build_windows.ps1` (needs Inno Setup)

Or run the **Build desktop app** workflow on GitHub (Actions tab); push a `desktop-v1.0.0` tag to publish a release.

## Publish the download links
Set these on the backend (Railway) so the website's Computer Use page shows the buttons:
`SAKHA_MAC_DOWNLOAD_URL`, `SAKHA_WINDOWS_DOWNLOAD_URL` (e.g. the GitHub release asset URLs).

## First launch of an unsigned build
- macOS: the app is blocked with "Apple could not verify ... is free of malware". Click **Done** (not Move to Trash),
  then System Settings > Privacy & Security > Security > **Open Anyway** (once). Terminal alternative:
  `xattr -dr com.apple.quarantine /Applications/SAKHA.app`. (Right-click > Open no longer works on current macOS.)
- Windows: "Windows protected your PC" > **More info** > **Run anyway**.

## Signing (so users don't see scary warnings)
Unsigned builds work, but macOS Gatekeeper and Windows SmartScreen warn on first run.
- macOS: Apple Developer Program ($99/yr) -> Developer ID Application certificate -> set the `APPLE_*` and
  `CODESIGN_IDENTITY` secrets listed in `.github/workflows/build-desktop.yml`; the build then signs and notarizes.
- Windows: a code-signing certificate (OV/EV) -> set `WINDOWS_CERT_PFX_BASE64` and `WINDOWS_CERT_PASSWORD`.

## What is verified
The controller, sign-in, consent, start-at-login plist and the Windows window-focus / approval-dialog logic are
unit tested (`backend/tests/test_desktop_app.py`; the Windows calls use a fake `user32`). The macOS `.app` build and
`--selftest` are exercised by `build_mac.sh`. The Windows build and real Windows behaviour can only be checked on a
Windows machine (the CI workflow builds it and runs `--selftest`).
