"""Link between the hosted SAKHA backend and a user's own computer.

A hosted server has no screen, so Computer Use cannot run on it directly. Instead the user
installs the small SAKHA desktop agent (``jarvis.desktop_agent``) which connects *out* to the
server. The server keeps running the task loop (it holds the LLM keys); the agent is a dumb
executor that takes screenshots, performs actions and shows the approval dialog on the user's
machine.

    task loop (server)  ──RemoteDesktop──▶  DesktopHub  ──poll/result──▶  agent (user's computer)

Pieces in this module:
  * ``AgentStore``   - paired agents (hashed tokens) and short-lived pairing codes
  * ``DesktopHub``   - per-user command queue + request/response matching
  * ``LocalDesktop`` - the server's own screen (self-hosted / development)
  * ``RemoteDesktop``- the user's paired computer, via the hub

State for pairing codes and the command queues lives in memory, so the backend must run as a
single process (the default gunicorn setup uses one worker with threads).
"""

from __future__ import annotations

import hashlib
import logging
import queue
import secrets
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional

logger = logging.getLogger(__name__)

CONSENT_VERSION = "2026-12"  # bump when the screen-sharing notice changes; users must accept again
CONSENT_TEXT = (
    "While SAKHA is using your computer, screenshots of your screen are sent to SAKHA's server and to the "
    "AI provider it is configured with, so the AI can see what to do next. SAKHA can then move the mouse, "
    "type and press keys on this computer. It asks for your approval before risky actions such as sending "
    "messages or deleting things. Anything visible on your screen during a task, including private messages "
    "or passwords, may be captured. Task screenshots are kept only in memory for your task history until "
    "you delete the task or the server restarts, and the AI provider's own privacy terms apply to what it "
    "receives. You can stop at any time by pressing Disconnect or closing the app."
)
PAIR_CODE_TTL = 600          # seconds a pairing code stays valid
ONLINE_WINDOW = 15           # an agent that polled within this many seconds is "online"
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O/1/I


class DesktopOffline(RuntimeError):
    """The user's computer is not connected."""


class AgentStore:
    """Persistent paired agents + in-memory pairing codes."""

    def __init__(self, db_path: str = "data/desktop_agents.db") -> None:
        self._db_path = db_path
        self._lock = threading.Lock()
        self._codes: dict[str, tuple[float, str]] = {}  # code -> (expiry, user_key)
        if db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._mem = sqlite3.connect(":memory:", check_same_thread=False) if db_path == ":memory:" else None
        with self._connect() as c:
            c.execute(
                "CREATE TABLE IF NOT EXISTS agents ("
                "id TEXT PRIMARY KEY, user_key TEXT NOT NULL, name TEXT, "
                "token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL)"
            )
            c.execute(
                "CREATE TABLE IF NOT EXISTS consent ("
                "user_key TEXT PRIMARY KEY, version TEXT NOT NULL, accepted_at TEXT NOT NULL)"
            )

    def _connect(self):
        if self._mem is not None:
            return self._mem
        return sqlite3.connect(self._db_path)

    @staticmethod
    def _hash(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()

    # ── pairing ──────────────────────────────────────────────────────────
    def new_code(self, user_key: str) -> tuple[str, int]:
        code = "".join(secrets.choice(_ALPHABET) for _ in range(8))
        with self._lock:
            now = time.time()
            self._codes = {c: v for c, v in self._codes.items() if v[0] > now}
            self._codes[code] = (now + PAIR_CODE_TTL, user_key)
        return f"{code[:4]}-{code[4:]}", PAIR_CODE_TTL

    def create_agent(self, user_key: str, name: str) -> dict:
        """Issue a long-lived agent token for ``user_key`` (shown once; only its hash is stored)."""
        token = secrets.token_urlsafe(32)
        agent_id = str(uuid.uuid4())
        with self._connect() as c:
            c.execute(
                "INSERT INTO agents (id, user_key, name, token_hash, created_at) VALUES (?,?,?,?,?)",
                (agent_id, user_key, (name or "My computer")[:60], self._hash(token),
                 datetime.now(timezone.utc).isoformat()),
            )
        return {"agent_id": agent_id, "token": token, "user_key": user_key}

    def redeem(self, code: str, name: str) -> Optional[dict]:
        """Exchange a pairing code for a long-lived agent token (single use)."""
        key = (code or "").replace("-", "").replace(" ", "").upper()
        with self._lock:
            entry = self._codes.pop(key, None)
        if entry is None or entry[0] < time.time():
            return None
        return self.create_agent(entry[1], name)

    # ── consent to screen sharing ────────────────────────────────────────
    def record_consent(self, user_key: str) -> None:
        with self._connect() as c:
            c.execute(
                "INSERT INTO consent (user_key, version, accepted_at) VALUES (?,?,?) "
                "ON CONFLICT(user_key) DO UPDATE SET version=excluded.version, accepted_at=excluded.accepted_at",
                (user_key, CONSENT_VERSION, datetime.now(timezone.utc).isoformat()),
            )

    def has_consent(self, user_key: str) -> bool:
        with self._connect() as c:
            row = c.execute("SELECT version FROM consent WHERE user_key = ?", (user_key,)).fetchone()
        return bool(row and row[0] == CONSENT_VERSION)

    # ── lookup ───────────────────────────────────────────────────────────
    def authenticate(self, token: str) -> Optional[dict]:
        if not token:
            return None
        with self._connect() as c:
            row = c.execute(
                "SELECT id, user_key, name FROM agents WHERE token_hash = ?", (self._hash(token),)
            ).fetchone()
        return {"agent_id": row[0], "user_key": row[1], "name": row[2]} if row else None

    def list_for(self, user_key: str) -> list[dict]:
        with self._connect() as c:
            rows = c.execute(
                "SELECT id, name, created_at FROM agents WHERE user_key = ? ORDER BY created_at", (user_key,)
            ).fetchall()
        return [{"id": r[0], "name": r[1], "created_at": r[2]} for r in rows]

    def remove(self, agent_id: str, user_key: str) -> bool:
        with self._connect() as c:
            cur = c.execute("DELETE FROM agents WHERE id = ? AND user_key = ?", (agent_id, user_key))
            return cur.rowcount > 0


class DesktopHub:
    """Per-user command queue and request/response matching."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._queues: dict[str, queue.Queue] = {}
        self._last_seen: dict[str, float] = {}
        self._waiting: dict[str, tuple[str, threading.Event, dict]] = {}  # cmd id -> (user, event, box)
        self._prompts: dict[str, tuple[str, Callable[[bool], None]]] = {}  # prompt id -> (user, cb)

    def _q(self, user_key: str) -> queue.Queue:
        with self._lock:
            return self._queues.setdefault(user_key, queue.Queue())

    # ── agent side ───────────────────────────────────────────────────────
    def touch(self, user_key: str) -> None:
        with self._lock:
            self._last_seen[user_key] = time.time()

    def is_online(self, user_key: str) -> bool:
        with self._lock:
            return time.time() - self._last_seen.get(user_key, 0) < ONLINE_WINDOW

    def poll(self, user_key: str, wait: float) -> Optional[dict]:
        """Next command for this user's computer, or None after ``wait`` seconds."""
        self.touch(user_key)
        try:
            return self._q(user_key).get(timeout=max(0.0, wait))
        except queue.Empty:
            return None

    def deliver(self, user_key: str, cmd_id: str, result: dict) -> bool:
        with self._lock:
            entry = self._waiting.get(cmd_id)
            if entry is None or entry[0] != user_key:
                return False
            entry[2]["result"] = result
            entry[1].set()
        return True

    def answer_prompt(self, user_key: str, prompt_id: str, approved: bool) -> bool:
        with self._lock:
            entry = self._prompts.pop(prompt_id, None)
        if entry is None or entry[0] != user_key:
            return False
        entry[1](bool(approved))
        return True

    # ── server side ──────────────────────────────────────────────────────
    def send(self, user_key: str, cmd: dict) -> None:
        """Fire and forget."""
        self._q(user_key).put({"id": uuid.uuid4().hex, **cmd})

    def call(self, user_key: str, cmd: dict, timeout: float = 60.0) -> dict:
        if not self.is_online(user_key):
            raise DesktopOffline("Your computer is not connected. Open the SAKHA desktop app and try again.")
        cmd_id = uuid.uuid4().hex
        event, box = threading.Event(), {}
        with self._lock:
            self._waiting[cmd_id] = (user_key, event, box)
        try:
            self._q(user_key).put({"id": cmd_id, **cmd})
            if not event.wait(timeout):
                raise DesktopOffline("Your computer did not respond in time. Is the SAKHA desktop app still running?")
            return box["result"]
        finally:
            with self._lock:
                self._waiting.pop(cmd_id, None)

    def register_prompt(self, user_key: str, callback: Callable[[bool], None]) -> str:
        pid = uuid.uuid4().hex
        with self._lock:
            self._prompts[pid] = (user_key, callback)
        return pid

    def drop_prompt(self, prompt_id: str) -> None:
        with self._lock:
            self._prompts.pop(prompt_id, None)


# ── Desktop backends used by the Computer Use loop ──────────────────────────

class LocalDesktop:
    """The machine the backend itself runs on (self-hosted / development)."""

    def screenshot(self) -> dict:
        from jarvis.services import os_control as osc
        return osc.screenshot_for_llm()

    def perform(self, name: str, **kwargs: Any) -> str:
        from jarvis.services import os_control as osc
        return osc.perform_action(name, **kwargs)

    def frontmost(self) -> Optional[str]:
        from jarvis.services import os_control as osc
        return osc.frontmost_app()

    def activate(self, app: Optional[str]) -> bool:
        from jarvis.services import os_control as osc
        return osc.activate_app(app)

    def prompt(self, message: str, on_result: Callable[[bool], None]):
        from jarvis.services import os_control as osc
        p = osc.NativePrompt(message, on_result)
        p.start()
        return p


class _RemotePrompt:
    def __init__(self, hub: DesktopHub, user_key: str, prompt_id: str) -> None:
        self._hub, self._user, self._pid = hub, user_key, prompt_id

    def cancel(self) -> None:
        self._hub.drop_prompt(self._pid)
        try:
            self._hub.send(self._user, {"type": "prompt_cancel", "prompt_id": self._pid})
        except Exception:  # noqa: BLE001 - best effort
            pass


class RemoteDesktop:
    """A user's paired computer, reached through the hub."""

    def __init__(self, hub: DesktopHub, user_key: str) -> None:
        self._hub, self._user = hub, user_key

    def screenshot(self) -> dict:
        try:
            return self._hub.call(self._user, {"type": "screenshot", "max_width": 1280, "quality": 70})
        except DesktopOffline as exc:
            return {"error": str(exc)}

    def perform(self, name: str, **kwargs: Any) -> str:
        res = self._hub.call(self._user, {"type": "perform", "name": name, "kwargs": kwargs})
        return str(res.get("result", res.get("error", "")))

    def frontmost(self) -> Optional[str]:
        try:
            return self._hub.call(self._user, {"type": "frontmost"}, timeout=10).get("app")
        except DesktopOffline:
            return None

    def activate(self, app: Optional[str]) -> bool:
        if not app:
            return False
        try:
            return bool(self._hub.call(self._user, {"type": "activate", "app": app}, timeout=10).get("ok"))
        except DesktopOffline:
            return False

    def prompt(self, message: str, on_result: Callable[[bool], None]):
        pid = self._hub.register_prompt(self._user, on_result)
        self._hub.send(self._user, {"type": "prompt_start", "prompt_id": pid, "message": message})
        return _RemotePrompt(self._hub, self._user, pid)
