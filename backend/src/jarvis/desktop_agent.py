"""SAKHA desktop agent - lets the hosted SAKHA control *this* computer.

Install and pair once, then leave it running:

    pip install "jarvis[agent]"            # or: pip install pyautogui pillow requests
    sakha-agent pair ABCD-EFGH --server https://your-sakha-backend.example.com
    sakha-agent run

The agent only makes outbound HTTPS requests. It takes screenshots, performs mouse/keyboard
actions and shows the Approve / Deny dialog when the server asks. It never runs shell commands.
Use ``sakha-agent unpair`` (or remove it on the Computer Use page) to disconnect.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import platform
import sys
import threading
import time
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger("sakha.agent")

CONFIG_PATH = Path(os.environ.get("SAKHA_AGENT_CONFIG", Path.home() / ".sakha" / "agent.json"))
_ALLOWED_ACTIONS = {"click", "double_click", "type", "press", "hotkey", "scroll"}


def _load() -> dict:
    try:
        return json.loads(CONFIG_PATH.read_text())
    except (OSError, ValueError):
        return {}


def _save(cfg: dict) -> None:
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps(cfg))
    try:
        CONFIG_PATH.chmod(0o600)
    except OSError:
        pass


class Agent:
    def __init__(self, server: str, token: str, session: Any = None) -> None:
        import requests

        self.server = server.rstrip("/")
        self.http = session or requests.Session()
        self.http.headers["Authorization"] = f"Bearer {token}"
        self._prompt = None
        self._prompt_lock = threading.Lock()

    # ── transport ────────────────────────────────────────────────────────
    def _url(self, path: str) -> str:
        return f"{self.server}/api/desktop/agent/{path}"

    def poll(self, wait: float = 3.0) -> Optional[dict]:
        r = self.http.get(self._url("poll"), params={"wait": wait}, timeout=wait + 15)
        if r.status_code == 401:
            raise PermissionError("This computer is no longer paired. Run `sakha-agent pair` again.")
        r.raise_for_status()
        return (r.json() or {}).get("command")

    def post(self, path: str, body: dict) -> None:
        self.http.post(self._url(path), json=body, timeout=30)

    # ── commands ─────────────────────────────────────────────────────────
    def handle(self, cmd: dict) -> Optional[dict]:
        """Run one command. Returns the result to send back, or None for fire-and-forget ones."""
        from jarvis.services import os_control as osc

        kind = cmd.get("type")
        if kind == "screenshot":
            return osc.screenshot_for_llm(
                max_width=int(cmd.get("max_width", 1280)), quality=int(cmd.get("quality", 70))
            )
        if kind == "perform":
            name = str(cmd.get("name", ""))
            if name not in _ALLOWED_ACTIONS:
                return {"error": f"action not allowed: {name}"}
            return {"result": osc.perform_action(name, **(cmd.get("kwargs") or {}))}
        if kind == "frontmost":
            return {"app": osc.frontmost_app()}
        if kind == "activate":
            return {"ok": bool(osc.activate_app(cmd.get("app")))}
        if kind == "prompt_start":
            self._start_prompt(cmd)
            return None
        if kind == "prompt_cancel":
            with self._prompt_lock:
                if self._prompt is not None:
                    self._prompt.cancel()
                    self._prompt = None
            return None
        return {"error": f"unknown command: {kind}"}

    def _start_prompt(self, cmd: dict) -> None:
        from jarvis.services.os_control import NativePrompt

        pid = cmd.get("prompt_id")

        def _answered(approved: bool) -> None:
            try:
                self.post("prompt-answer", {"prompt_id": pid, "approved": approved})
            except Exception as exc:  # noqa: BLE001
                logger.warning("could not send the approval answer: %s", exc)

        with self._prompt_lock:
            if self._prompt is not None:
                self._prompt.cancel()
            self._prompt = NativePrompt(str(cmd.get("message", "SAKHA needs your approval")), _answered)
            if not self._prompt.start():
                # No native dialog available here: tell the user to answer on the website.
                print("Approval needed - open SAKHA in your browser and approve or deny there.")

    # ── main loop ────────────────────────────────────────────────────────
    def run_once(self) -> bool:
        cmd = self.poll()
        if not cmd:
            return False
        try:
            result = self.handle(cmd)
        except Exception as exc:  # noqa: BLE001 - report instead of dying
            logger.exception("command failed")
            result = {"error": str(exc)}
        if result is not None:
            self.post("result", {"id": cmd.get("id"), "result": result})
        return True

    def run_forever(self) -> None:
        backoff = 1.0
        while True:
            try:
                self.run_once()
                backoff = 1.0
            except PermissionError:
                raise
            except Exception as exc:  # noqa: BLE001 - network blips
                logger.warning("connection problem (%s); retrying in %.0fs", exc, backoff)
                time.sleep(backoff)
                backoff = min(30.0, backoff * 2)


def _pair(args: argparse.Namespace) -> int:
    import requests

    server = args.server.rstrip("/")
    r = requests.post(
        f"{server}/api/desktop/agent/register",
        json={"code": args.code, "name": args.name or platform.node() or "My computer"},
        timeout=30,
    )
    if r.status_code != 200:
        print(r.json().get("error", f"Pairing failed ({r.status_code})"))
        return 1
    _save({"server": server, "token": r.json()["token"]})
    print("Paired. Start the agent with:  sakha-agent run")
    return 0


def _run(_: argparse.Namespace) -> int:
    from jarvis.services import os_control as osc

    cfg = _load()
    if not cfg.get("token"):
        print("Not paired yet. Run:  sakha-agent pair CODE --server https://...")
        return 1
    why = osc.unavailable_reason()
    if why:
        print("This computer cannot be controlled: install pyautogui and pillow, and run in a desktop session.")
        return 1
    agent = Agent(cfg["server"], cfg["token"])
    print(f"SAKHA desktop agent connected to {cfg['server']}. Press Ctrl+C to stop.")
    try:
        agent.run_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    except PermissionError as exc:
        print(exc)
        return 1
    return 0


def _unpair(_: argparse.Namespace) -> int:
    try:
        CONFIG_PATH.unlink()
    except OSError:
        pass
    print("Disconnected from this computer. (You can also remove it on the Computer Use page.)")
    return 0


def main(argv: Optional[list[str]] = None) -> int:
    logging.basicConfig(level=logging.WARNING, format="%(message)s")
    p = argparse.ArgumentParser(prog="sakha-agent", description="Let SAKHA control this computer.")
    sub = p.add_subparsers(dest="cmd")
    pp = sub.add_parser("pair", help="connect this computer using the code from the website")
    pp.add_argument("code")
    pp.add_argument("--server", required=True, help="your SAKHA backend URL")
    pp.add_argument("--name", help="a name for this computer")
    pp.set_defaults(fn=_pair)
    sub.add_parser("run", help="start the agent (default)").set_defaults(fn=_run)
    sub.add_parser("unpair", help="forget this pairing").set_defaults(fn=_unpair)
    args = p.parse_args(argv)
    return (args.fn if getattr(args, "fn", None) else _run)(args)


if __name__ == "__main__":
    sys.exit(main())
