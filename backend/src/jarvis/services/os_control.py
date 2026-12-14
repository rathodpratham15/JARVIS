"""OS-level desktop automation via pyautogui.

Provides mouse, keyboard, and screenshot control. All operations are
no-ops when pyautogui is not installed, returning a descriptive string
instead of raising.

pyautogui on macOS requires Accessibility permissions for mouse/keyboard
control (System Settings → Privacy & Security → Accessibility). Screenshots
work without that permission.

Usage::

    from jarvis.services.os_control import screenshot_b64, perform_action
    img = screenshot_b64()              # {"image": "<base64>", "width": 1440, "height": 900}
    perform_action("click", x=100, y=200)
    perform_action("type", text="hello world")
    perform_action("hotkey", keys=["command", "c"])
"""

from __future__ import annotations

import base64
import io
import logging
import os
import subprocess
import sys
from typing import Any, Optional

logger = logging.getLogger(__name__)

try:
    import pyautogui

    pyautogui.FAILSAFE = False  # don't abort when mouse hits top-left corner
    _AVAILABLE = True
except ImportError:
    pyautogui = None  # type: ignore[assignment]
    _AVAILABLE = False
    logger.warning("pyautogui not installed — OS control features will be unavailable")


def available() -> bool:
    return _AVAILABLE


HOSTED_MESSAGE = (
    "Computer Use needs a computer to control, and this server has no screen. "
    "Install the SAKHA desktop app on your own computer and connect it "
    "(Computer Use page, 'Connect this computer'), or run SAKHA locally."
)


def unavailable_reason() -> Optional[str]:
    """Why this machine cannot be remote-controlled, or None when it can.

    A hosted server (Railway, Render, ...) has no display, and usually no pyautogui.
    """
    if not _AVAILABLE:
        return HOSTED_MESSAGE
    if sys.platform.startswith("linux") and not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        return HOSTED_MESSAGE
    return None


def screenshot_b64() -> dict:
    """Capture the full screen and return it as a base64-encoded PNG dict."""
    if not _AVAILABLE:
        return {"error": HOSTED_MESSAGE}

    try:
        img = pyautogui.screenshot()
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        encoded = base64.b64encode(buf.getvalue()).decode()
        width, height = img.size
        return {"image": encoded, "width": width, "height": height}
    except Exception as exc:
        logger.exception("Screenshot failed")
        return {"error": str(exc)}


def screenshot_for_llm(max_width: int = 1280, quality: int = 70) -> dict:
    """Capture the screen downscaled to ``max_width`` as a JPEG for a vision model.

    Full-resolution PNGs (several MB on a Retina display) dominate the latency
    of every computer-use step. Returns the image plus both its own size and
    the real (logical) screen size so callers can map model coordinates back.
    """
    if not _AVAILABLE:
        return {"error": HOSTED_MESSAGE}
    try:
        img = pyautogui.screenshot()
        logical_w, logical_h = pyautogui.size()
        if img.width > max_width:
            ratio = max_width / img.width
            img = img.resize((max_width, max(1, int(img.height * ratio))))
        buf = io.BytesIO()
        img.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=False)
        return {
            "image": base64.b64encode(buf.getvalue()).decode(),
            "mime": "image/jpeg",
            "width": img.width,
            "height": img.height,
            "screen_width": int(logical_w),
            "screen_height": int(logical_h),
        }
    except Exception as exc:
        logger.exception("Screenshot failed")
        return {"error": str(exc)}


def get_screen_size() -> dict:
    if not _AVAILABLE:
        return {"error": "pyautogui not installed"}
    try:
        w, h = pyautogui.size()
        return {"width": w, "height": h}
    except Exception as exc:
        return {"error": str(exc)}


# ── action dispatcher ──────────────────────────────────────────────────────

_ALLOWED_KEYS = {
    "enter", "return", "escape", "esc", "tab", "space", "backspace", "delete",
    "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
    "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12",
    "command", "ctrl", "control", "alt", "option", "shift", "win",
    "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m",
    "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z",
    "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
}


def _validate_keys(keys: list[str]) -> list[str] | None:
    """Return lowercased keys if all valid, else None."""
    lowered = [k.lower() for k in keys]
    invalid = [k for k in lowered if k not in _ALLOWED_KEYS]
    if invalid:
        return None
    return lowered


def perform_action(action: str, **kwargs: Any) -> str:
    """Execute a desktop action. Returns a human-readable result string.

    Supported actions:
        click       — left/right/middle click at (x, y)
        double_click — double-click at (x, y)
        move        — move mouse to (x, y)
        scroll      — scroll at (x, y) by `clicks` ticks
        type        — type `text` with natural key intervals
        press       — press a single named `key`
        hotkey      — press a chord of `keys` (list of key names)
        screenshot  — capture screen (returns dict via screenshot_b64)
    """
    if not _AVAILABLE:
        return "OS control unavailable: install pyautogui and pillow, then restart."

    try:
        if action == "click":
            x, y = int(kwargs.get("x", 0)), int(kwargs.get("y", 0))
            button = kwargs.get("button", "left")
            if button not in ("left", "right", "middle"):
                return f"Unknown button '{button}'. Use left, right, or middle."
            pyautogui.click(x, y, button=button)
            return f"Clicked {button} at ({x}, {y})."

        if action == "double_click":
            x, y = int(kwargs.get("x", 0)), int(kwargs.get("y", 0))
            pyautogui.doubleClick(x, y)
            return f"Double-clicked at ({x}, {y})."

        if action == "move":
            x, y = int(kwargs.get("x", 0)), int(kwargs.get("y", 0))
            pyautogui.moveTo(x, y, duration=0.15)
            return f"Mouse moved to ({x}, {y})."

        if action == "scroll":
            x, y = int(kwargs.get("x", 0)), int(kwargs.get("y", 0))
            clicks = int(kwargs.get("clicks", 3))
            pyautogui.scroll(clicks, x=x, y=y)
            direction = "up" if clicks > 0 else "down"
            return f"Scrolled {direction} {abs(clicks)} ticks at ({x}, {y})."

        if action == "type":
            text = str(kwargs.get("text", ""))
            if not text:
                return "No text provided."
            pyautogui.write(text, interval=0.04)
            return f"Typed: {text!r}"

        if action == "press":
            key = str(kwargs.get("key", "")).lower()
            if key not in _ALLOWED_KEYS:
                return f"Unknown key '{key}'."
            pyautogui.press(key)
            return f"Pressed key: {key}."

        if action == "hotkey":
            raw_keys = kwargs.get("keys") or []
            if isinstance(raw_keys, str):
                raw_keys = [k.strip() for k in raw_keys.split("+")]
            keys = _validate_keys(raw_keys)
            if keys is None:
                return f"Invalid keys in hotkey: {raw_keys}."
            pyautogui.hotkey(*keys)
            return f"Hotkey: {'+'.join(keys)}."

        return f"Unknown action '{action}'."

    except Exception as exc:
        logger.exception("OS action %r failed", action)
        return f"Action failed: {exc}"


# ── Focus helpers (macOS) ────────────────────────────────────────────────────
# Computer Use pauses to ask the user before risky steps. The user approves in a browser tab,
# which pulls the browser to the front, and the next key press would land in the wrong app.
# These remember the app that was in front, and show the question on top of it instead.

def _osascript(script: str, timeout: float = 5.0) -> Optional[str]:
    if sys.platform != "darwin":
        return None
    try:
        out = subprocess.run(
            ["osascript", "-e", script], capture_output=True, text=True, timeout=timeout
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return out.stdout.strip() if out.returncode == 0 else None


def _as_quoted(text: str) -> str:
    """AppleScript string literal."""
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


# ── Windows (user32 calls are passed in so they can be tested off-Windows) ──
_WIN_PREFIX = "win:"
_WIN_PROMPT_TITLE = "SAKHA needs your approval"


def _win_user32():
    import ctypes

    return ctypes.windll.user32  # type: ignore[attr-defined]


def _win_frontmost(user32) -> Optional[str]:
    hwnd = user32.GetForegroundWindow()
    return f"{_WIN_PREFIX}{int(hwnd)}" if hwnd else None


def _win_activate(user32, token: str) -> bool:
    try:
        hwnd = int(token[len(_WIN_PREFIX):])
    except ValueError:
        return False
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, 9)  # SW_RESTORE
    # Windows only lets the foreground process switch windows; a synthetic Alt press lifts that lock.
    user32.keybd_event(0x12, 0, 0, 0)
    user32.keybd_event(0x12, 0, 2, 0)
    return bool(user32.SetForegroundWindow(hwnd))


def frontmost_app() -> Optional[str]:
    """Opaque handle for the window in front (macOS: app name, Windows: ``win:<hwnd>``), or None."""
    if sys.platform == "win32":
        try:
            return _win_frontmost(_win_user32())
        except Exception:  # noqa: BLE001
            return None
    return _osascript(
        'tell application "System Events" to get name of first application process whose frontmost is true'
    ) or None


def activate_app(name: Optional[str]) -> bool:
    """Bring what ``frontmost_app`` returned back to the front. Returns whether the OS accepted it."""
    if not name:
        return False
    if sys.platform == "win32":
        try:
            return _win_activate(_win_user32(), name)
        except Exception:  # noqa: BLE001
            return False
    return _osascript(f"tell application {_as_quoted(name)} to activate") is not None


class NativePrompt:
    """A yes/no dialog shown over whatever app is in front (macOS only; no-op elsewhere).

    ``on_result(approved)`` runs once, from a background thread, when the user clicks a button.
    A timeout, a failure to show the dialog, or ``cancel()`` never calls it.
    """

    def __init__(self, message: str, on_result, timeout: int = 110, title: str = "SAKHA needs your approval") -> None:
        self._message, self._on_result, self._timeout, self._title = message, on_result, timeout, title
        self._proc: Optional[subprocess.Popen] = None
        self._cancelled = False

    def start(self) -> bool:
        if sys.platform == "win32":
            return self._start_windows()
        if sys.platform != "darwin":
            return False
        script = (
            'tell application "System Events" to display dialog '
            f"{_as_quoted(self._message)} with title {_as_quoted(self._title)} "
            'buttons {"Deny", "Approve"} default button "Deny" with icon caution '
            f"giving up after {int(self._timeout)}"
        )
        try:
            self._proc = subprocess.Popen(
                ["osascript", "-e", script], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True
            )
        except OSError:
            return False
        import threading
        threading.Thread(target=self._wait, daemon=True, name="cu-native-prompt").start()
        return True

    def _wait(self) -> None:
        proc = self._proc
        if proc is None:
            return
        out, _ = proc.communicate()
        if self._cancelled or proc.returncode != 0:
            return
        if "gave up:true" in out:
            return
        if "button returned:Approve" in out:
            self._on_result(True)
        elif "button returned:Deny" in out:
            self._on_result(False)

    def cancel(self) -> None:
        """Close the dialog (the question was answered somewhere else)."""
        self._cancelled = True
        user32 = getattr(self, "_user32", None)
        if user32 is not None:
            hwnd = user32.FindWindowW(None, self._title)
            if hwnd:
                user32.PostMessageW(hwnd, 0x10, 0, 0)  # WM_CLOSE
        if self._proc is not None and self._proc.poll() is None:
            try:
                self._proc.terminate()
            except OSError:
                pass

    # ── Windows: a topmost message box (OK = approve, Cancel = deny) ─────────
    def _start_windows(self, user32=None) -> bool:
        import threading

        try:
            self._user32 = user32 or _win_user32()
        except Exception:  # noqa: BLE001
            return False

        def _show() -> None:
            flags = 0x1 | 0x30 | 0x100 | 0x1000 | 0x10000 | 0x40000  # OKCANCEL, warning, default Cancel, topmost
            text = f"{self._message}\n\nClick OK to approve, or Cancel to deny."
            result = self._user32.MessageBoxW(0, text, self._title, flags)
            if self._cancelled:
                return
            if result == 1:
                self._on_result(True)
            elif result == 2:
                self._on_result(False)

        threading.Thread(target=_show, daemon=True, name="cu-native-prompt").start()
        timer = threading.Timer(self._timeout, self.cancel)
        timer.daemon = True
        timer.start()
        return True
