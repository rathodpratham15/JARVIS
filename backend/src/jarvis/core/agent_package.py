"""Download bundle and one-line installer for the SAKHA desktop agent.

End users should not need the repository or ``pip install`` of the whole backend. The backend
serves a tiny zip (four small files) plus an install script that sets everything up under
``~/.sakha`` and starts the agent at login.
"""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

_PKG = Path(__file__).resolve().parents[1]  # .../jarvis
_FILES = ("services/os_control.py", "desktop_agent.py")

_INIT = '"""SAKHA desktop agent bundle."""\n'


def build_zip() -> bytes:
    """The agent as a zip that unpacks to a ``jarvis/`` package (no heavy imports)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("jarvis/__init__.py", _INIT)
        z.writestr("jarvis/services/__init__.py", "")
        for rel in _FILES:
            z.write(_PKG / rel, f"jarvis/{rel}")
    return buf.getvalue()


def install_script(server: str) -> str:
    """POSIX shell installer (macOS / Linux). ``server`` is baked in; the pairing code is $1."""
    server = server.rstrip("/")
    return f'''#!/bin/sh
# SAKHA desktop agent installer.  Usage:  curl -fsSL {server}/api/desktop/agent/install.sh | sh -s -- ABCD-EFGH
set -e
CODE="$1"
SERVER="{server}"
if [ -z "$CODE" ]; then
  echo "Usage: curl -fsSL $SERVER/api/desktop/agent/install.sh | sh -s -- YOUR-PAIRING-CODE"
  exit 1
fi
command -v python3 >/dev/null 2>&1 || {{ echo "Python 3.9+ is required: https://www.python.org/downloads/"; exit 1; }}
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' || {{ echo "Python 3.9 or newer is required."; exit 1; }}

DIR="$HOME/.sakha"
mkdir -p "$DIR"
echo "Setting up the SAKHA desktop agent in $DIR ..."
python3 -m venv "$DIR/venv"
"$DIR/venv/bin/python" -m pip install -q --upgrade pip
"$DIR/venv/bin/python" -m pip install -q requests pyautogui pillow
curl -fsSL "$SERVER/api/desktop/agent/package" -o "$DIR/agent.zip"
rm -rf "$DIR/app"
"$DIR/venv/bin/python" -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$DIR/agent.zip" "$DIR/app"

cat > "$DIR/sakha-agent" <<LAUNCH
#!/bin/sh
PYTHONPATH="$DIR/app" exec "$DIR/venv/bin/python" -m jarvis.desktop_agent "\\$@"
LAUNCH
chmod +x "$DIR/sakha-agent"

"$DIR/sakha-agent" pair "$CODE" --server "$SERVER"
"$DIR/sakha-agent" install-service || true
echo
echo "Done. If macOS asks, allow Python under System Settings > Privacy & Security:"
echo "  Screen Recording and Accessibility. Then open SAKHA and ask it to do something."
echo "Run it by hand with: $DIR/sakha-agent run     Remove it with: $DIR/sakha-agent unpair"
'''
