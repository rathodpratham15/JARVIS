"""SAKHA desktop app - the friendly wrapper around the desktop agent.

Double-click, sign in with your SAKHA account, accept the screen-sharing notice, done. No
Terminal and no pairing code (a code is still accepted for accounts that sign in with Google).

    SAKHA.app / SAKHA.exe            open the window
    SAKHA --background               run the agent without a window (used by "start at login")
    SAKHA --selftest                 print the version and exit (used to check a build)

All behaviour lives in ``DesktopController`` (testable without a display); ``run_gui`` is a thin
tkinter shell around it.
"""

from __future__ import annotations

import json
import logging
import os
import platform
import subprocess
import sys
import threading
from pathlib import Path
from typing import Callable, Optional

from jarvis import desktop_agent
from jarvis.core.desktop_link import CONSENT_TEXT

logger = logging.getLogger("sakha.app")

APP_NAME = "SAKHA"
APP_VERSION = "1.0.0"
AUTOSTART_LABEL = "com.sakha.desktop"


class AppError(Exception):
    """A problem that can be shown to the user as is."""


def _bundled_defaults() -> dict:
    """``desktop_defaults.json`` shipped next to the app by the build (holds the server address)."""
    roots = [Path(getattr(sys, "_MEIPASS", "")), Path(__file__).resolve().parent, Path(sys.executable).parent]
    for root in roots:
        try:
            return json.loads((root / "desktop_defaults.json").read_text())
        except (OSError, ValueError):
            continue
    return {}


class DesktopController:
    """Sign-in, pairing, the background agent thread and start-at-login."""

    def __init__(self, config_path: Optional[Path] = None, http=None) -> None:
        import requests

        self._requests = http or requests
        self.config_path = Path(config_path) if config_path else desktop_agent.CONFIG_PATH
        self.status = "signed_out"       # signed_out | connecting | online | reconnecting | error
        self.detail = ""
        self._agent: Optional[desktop_agent.Agent] = None
        self._thread: Optional[threading.Thread] = None
        self.on_change: Optional[Callable[[], None]] = None

    # ── config ───────────────────────────────────────────────────────────
    def _cfg(self) -> dict:
        try:
            return json.loads(self.config_path.read_text())
        except (OSError, ValueError):
            return {}

    def _save(self, cfg: dict) -> None:
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        self.config_path.write_text(json.dumps(cfg))
        try:
            self.config_path.chmod(0o600)
        except OSError:
            pass

    def default_server(self) -> str:
        return (os.environ.get("SAKHA_DEFAULT_SERVER") or self._cfg().get("server")
                or _bundled_defaults().get("server") or "").rstrip("/")

    def is_paired(self) -> bool:
        return bool(self._cfg().get("token"))

    def server(self) -> str:
        return self._cfg().get("server", "")

    # ── network helpers ──────────────────────────────────────────────────
    def _post(self, server: str, path: str, body: dict, token: str = "") -> dict:
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        try:
            r = self._requests.post(f"{server}{path}", json=body, headers=headers, timeout=30)
        except Exception as exc:  # noqa: BLE001
            raise AppError(f"Could not reach {server}. Check the address and your internet connection.") from exc
        try:
            data = r.json()
        except ValueError:
            data = {}
        if r.status_code >= 400:
            raise AppError(data.get("error") or f"The server said no ({r.status_code}).")
        return data

    def consent_text(self, server: str = "") -> str:
        """The notice the server currently wants shown (falls back to the built-in copy)."""
        server = (server or self.default_server()).rstrip("/")
        if server:
            try:
                r = self._requests.get(f"{server}/api/desktop/agent/consent", timeout=10)
                if r.status_code == 200:
                    return r.json().get("text") or CONSENT_TEXT
            except Exception:  # noqa: BLE001
                pass
        return CONSENT_TEXT

    # ── pairing ──────────────────────────────────────────────────────────
    def sign_in(self, server: str, username: str, password: str, consent: bool, name: str = "") -> None:
        server = server.strip().rstrip("/")
        if not server:
            raise AppError("Enter your SAKHA address.")
        if not consent:
            raise AppError("Please read and accept the screen-sharing notice to continue.")
        if not username.strip() or not password:
            raise AppError("Enter your username and password.")
        login = self._post(server, "/api/auth/login", {"username": username.strip(), "password": password})
        access = login.get("access_token") or login.get("token")
        if not access:
            raise AppError("Sign-in worked but the server returned no session. Try again.")
        out = self._post(server, "/api/desktop/enroll",
                         {"name": name or platform.node() or "My computer", "consent": True}, token=access)
        self._save({"server": server, "token": out["token"]})

    def pair_with_code(self, server: str, code: str, name: str = "") -> None:
        server = server.strip().rstrip("/")
        if not server or not code.strip():
            raise AppError("Enter your SAKHA address and the pairing code from the website.")
        out = self._post(server, "/api/desktop/agent/register",
                         {"code": code.strip(), "name": name or platform.node() or "My computer"})
        self._save({"server": server, "token": out["token"]})

    def sign_out(self) -> None:
        self.stop()
        try:
            self.config_path.unlink()
        except OSError:
            pass
        self.set_autostart(False)
        self._set("signed_out", "")

    # ── agent thread ─────────────────────────────────────────────────────
    def _set(self, status: str, detail: str = "") -> None:
        self.status, self.detail = status, detail
        if self.on_change:
            try:
                self.on_change()
            except Exception:  # noqa: BLE001
                pass

    def start(self) -> None:
        cfg = self._cfg()
        if not cfg.get("token"):
            raise AppError("This computer is not connected yet.")
        if self._thread and self._thread.is_alive():
            return
        why = _screen_control_problem()
        if why:
            self._set("error", why)
            return
        agent = desktop_agent.Agent(cfg["server"], cfg["token"])
        agent.on_status = lambda s: self._set("online" if s == "online" else "reconnecting")
        self._agent = agent
        self._set("connecting")

        def _loop() -> None:
            try:
                agent.run_forever()
            except PermissionError:
                self._set("error", "This computer was disconnected from your account. Sign in again.")
                try:
                    self.config_path.unlink()
                except OSError:
                    pass
            except Exception as exc:  # noqa: BLE001
                self._set("error", str(exc))

        self._thread = threading.Thread(target=_loop, daemon=True, name="sakha-agent")
        self._thread.start()

    def stop(self) -> None:
        if self._agent:
            self._agent.stop()
        self._agent = None
        self._thread = None
        if self.status in ("online", "connecting", "reconnecting"):
            self._set("stopped" if self.is_paired() else "signed_out")

    # ── start at login ───────────────────────────────────────────────────
    @staticmethod
    def launch_command() -> list[str]:
        """The command that starts this app in the background."""
        if getattr(sys, "frozen", False):
            return [sys.executable, "--background"]
        return [sys.executable, "-m", "jarvis.desktop_app", "--background"]

    def autostart_enabled(self) -> bool:
        if sys.platform == "darwin":
            return _launch_agent_path().exists()
        if sys.platform == "win32":
            return _win_run_key_get() is not None
        return False

    def set_autostart(self, enabled: bool) -> None:
        cmd = self.launch_command()
        if sys.platform == "darwin":
            path = _launch_agent_path()
            if enabled:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(_launchd_plist(cmd, str(self.config_path.parent / "app.log"),
                                               str(Path(__file__).resolve().parents[1])))
                uid = str(os.getuid())
                subprocess.run(["launchctl", "bootout", f"gui/{uid}/{AUTOSTART_LABEL}"], capture_output=True)
                res = subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", str(path)], capture_output=True)
                if res.returncode != 0:
                    subprocess.run(["launchctl", "load", "-w", str(path)], capture_output=True)
            else:
                subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{AUTOSTART_LABEL}"], capture_output=True)
                try:
                    path.unlink()
                except OSError:
                    pass
        elif sys.platform == "win32":
            _win_run_key_set(subprocess.list2cmdline(cmd) if enabled else None)


def _screen_control_problem() -> Optional[str]:
    from jarvis.services import os_control

    if os_control.unavailable_reason() is None:
        return None
    return "This computer cannot be controlled (screen control is unavailable in this session)."


# ── start-at-login plumbing ─────────────────────────────────────────────────
def _launch_agent_path() -> Path:
    return Path.home() / "Library" / "LaunchAgents" / f"{AUTOSTART_LABEL}.plist"


def _launchd_plist(command: list[str], log: str, pythonpath: str = "") -> str:
    args = "".join(f"<string>{a}</string>" for a in command)
    env = f"<key>EnvironmentVariables</key><dict><key>PYTHONPATH</key><string>{pythonpath}</string></dict>" if pythonpath and not getattr(sys, "frozen", False) else ""
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>{AUTOSTART_LABEL}</string>
  <key>ProgramArguments</key><array>{args}</array>
  {env}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>{log}</string>
  <key>StandardErrorPath</key><string>{log}</string>
</dict></plist>
"""


_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"


def _win_run_key_get() -> Optional[str]:
    try:
        import winreg  # type: ignore[import-not-found]

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY) as k:
            return winreg.QueryValueEx(k, APP_NAME)[0]
    except Exception:  # noqa: BLE001
        return None


def _win_run_key_set(command: Optional[str]) -> None:
    import winreg  # type: ignore[import-not-found]

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _RUN_KEY, 0, winreg.KEY_SET_VALUE) as k:
        if command:
            winreg.SetValueEx(k, APP_NAME, 0, winreg.REG_SZ, command)
        else:
            try:
                winreg.DeleteValue(k, APP_NAME)
            except FileNotFoundError:
                pass


# ── window ──────────────────────────────────────────────────────────────────
_STATUS_TEXT = {
    "signed_out": ("Not connected", "#6b7280"),
    "stopped": ("Paused", "#6b7280"),
    "connecting": ("Connecting…", "#d97706"),
    "reconnecting": ("Reconnecting…", "#d97706"),
    "online": ("Connected - SAKHA can use this computer when you ask", "#059669"),
    "error": ("Problem", "#dc2626"),
}


def run_gui(controller: Optional[DesktopController] = None) -> int:  # pragma: no cover - needs a display
    import tkinter as tk
    from tkinter import messagebox, ttk

    ctl = controller or DesktopController()
    root = tk.Tk()
    root.title(APP_NAME)
    root.geometry("460x600")
    root.minsize(420, 560)
    frame = ttk.Frame(root, padding=18)
    frame.pack(fill="both", expand=True)

    def clear() -> None:
        for w in frame.winfo_children():
            w.destroy()

    def show_signed_out() -> None:
        clear()
        ttk.Label(frame, text="SAKHA for your computer", font=("", 16, "bold")).pack(anchor="w")
        ttk.Label(frame, text="Sign in so SAKHA can help on this computer when you ask.",
                  wraplength=410).pack(anchor="w", pady=(2, 10))
        server = tk.StringVar(value=ctl.default_server())
        user, pw, code = tk.StringVar(), tk.StringVar(), tk.StringVar()
        use_code = tk.BooleanVar(value=False)
        accept = tk.BooleanVar(value=False)
        if not ctl.default_server():
            ttk.Label(frame, text="SAKHA address").pack(anchor="w")
            ttk.Entry(frame, textvariable=server).pack(fill="x", pady=(0, 6))
        slot = ttk.Frame(frame)
        slot.pack(fill="x")
        creds = ttk.Frame(slot)
        ttk.Label(creds, text="Username").pack(anchor="w")
        ttk.Entry(creds, textvariable=user).pack(fill="x", pady=(0, 6))
        ttk.Label(creds, text="Password").pack(anchor="w")
        ttk.Entry(creds, textvariable=pw, show="•").pack(fill="x", pady=(0, 6))
        codebox = ttk.Frame(slot)
        ttk.Label(codebox, text="Pairing code from the website (Computer Use page)").pack(anchor="w")
        ttk.Entry(codebox, textvariable=code).pack(fill="x", pady=(0, 6))
        creds.pack(fill="x")

        def toggle() -> None:
            if use_code.get():
                creds.pack_forget()
                codebox.pack(fill="x")
            else:
                codebox.pack_forget()
                creds.pack(fill="x")

        ttk.Checkbutton(frame, text="I sign in with Google - use a pairing code instead",
                        variable=use_code, command=toggle).pack(anchor="w", pady=(0, 8))
        ttk.Label(frame, text="Before you connect", font=("", 10, "bold")).pack(anchor="w")
        box = tk.Text(frame, height=9, wrap="word", font=("", 9))
        box.insert("1.0", ctl.consent_text(server.get()))
        box.configure(state="disabled")
        box.pack(fill="x", pady=(2, 6))
        ttk.Checkbutton(frame, text="I understand and agree", variable=accept).pack(anchor="w")
        err = ttk.Label(frame, text="", foreground="#dc2626", wraplength=410)
        err.pack(anchor="w", pady=4)

        def go() -> None:
            try:
                if use_code.get():
                    if not accept.get():
                        raise AppError("Please read and accept the screen-sharing notice to continue.")
                    ctl.pair_with_code(server.get(), code.get())
                else:
                    ctl.sign_in(server.get(), user.get(), pw.get(), accept.get())
            except AppError as exc:
                err.configure(text=str(exc))
                return
            ctl.start()
            show_connected()

        ttk.Button(frame, text="Sign in and connect", command=go).pack(fill="x", pady=(4, 0))

    status_label: dict = {}

    def show_connected() -> None:
        clear()
        ttk.Label(frame, text="SAKHA for your computer", font=("", 16, "bold")).pack(anchor="w")
        status_label["dot"] = ttk.Label(frame, text="", font=("", 11))
        status_label["dot"].pack(anchor="w", pady=(10, 2))
        status_label["detail"] = ttk.Label(frame, text="", wraplength=410, foreground="#6b7280")
        status_label["detail"].pack(anchor="w")
        ttk.Label(frame, text=f"Connected to {ctl.server()}", foreground="#6b7280",
                  wraplength=410).pack(anchor="w", pady=(10, 10))
        auto = tk.BooleanVar(value=ctl.autostart_enabled())

        def set_auto() -> None:
            ctl.set_autostart(auto.get())

        ttk.Checkbutton(frame, text="Start SAKHA when I log in", variable=auto, command=set_auto).pack(anchor="w")
        ttk.Label(frame, text="Keep this app open (or enable start at login) for SAKHA to reach this computer. "
                              "Closing it disconnects until you open it again.", wraplength=410,
                  foreground="#6b7280").pack(anchor="w", pady=10)

        def disconnect() -> None:
            if messagebox.askyesno(APP_NAME, "Disconnect this computer from SAKHA?"):
                ctl.sign_out()
                show_signed_out()

        ttk.Button(frame, text="Disconnect this computer", command=disconnect).pack(fill="x", pady=(8, 0))
        refresh()

    def refresh() -> None:
        if "dot" in status_label and status_label["dot"].winfo_exists():
            text, color = _STATUS_TEXT.get(ctl.status, (ctl.status, "#6b7280"))
            status_label["dot"].configure(text=f"● {text}", foreground=color)
            status_label["detail"].configure(text=ctl.detail)
        root.after(1000, refresh)

    if ctl.is_paired():
        ctl.start()
        show_connected()
    else:
        show_signed_out()
    root.protocol("WM_DELETE_WINDOW", lambda: (ctl.stop(), root.destroy()))
    root.mainloop()
    return 0


def run_background() -> int:  # pragma: no cover - long running
    ctl = DesktopController()
    if not ctl.is_paired():
        print("Not connected yet. Open the SAKHA app and sign in first.")
        return 1
    ctl.start()
    if ctl._thread:
        ctl._thread.join()
    return 0


def main(argv: Optional[list[str]] = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    logging.basicConfig(level=logging.WARNING, format="%(message)s")
    if "--selftest" in args:
        print(f"{APP_NAME} desktop {APP_VERSION}")
        return 0
    if "--background" in args:
        return run_background()
    return run_gui()


if __name__ == "__main__":
    sys.exit(main())
