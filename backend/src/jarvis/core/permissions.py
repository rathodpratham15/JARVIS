"""JARVIS capability permissions.

Persists to data/settings.json under the "permissions" key.
Provides is_granted() checks used by ActionEngine and exposed via API.
"""
from __future__ import annotations

import json
import threading
import time
import uuid
from collections import deque
from enum import Enum
from pathlib import Path
from typing import Optional


class Permission(str, Enum):
    SYSTEM_CONTROL = "system_control"   # app control, volume, brightness, notifications
    FILE_ACCESS    = "file_access"      # notes, memory, documents
    WEB_ACCESS     = "web_access"       # web search, research, URL fetching
    CAMERA_VISION  = "camera_vision"    # webcam, face recognition, scene analysis
    SCHEDULER      = "scheduler"        # create/manage autonomous scheduled tasks
    COMPUTER_USE   = "computer_use"     # mouse/keyboard automation, screen capture
    REMINDERS      = "reminders"        # reminders and calendar events


_DEFAULTS: dict[Permission, bool] = {
    Permission.SYSTEM_CONTROL: True,
    Permission.FILE_ACCESS:    True,
    Permission.WEB_ACCESS:     True,
    Permission.CAMERA_VISION:  False,
    Permission.SCHEDULER:      True,
    Permission.COMPUTER_USE:   False,
    Permission.REMINDERS:      True,
}

PERMISSION_META: dict[Permission, dict] = {
    Permission.SYSTEM_CONTROL: {
        "label": "System Control",
        "desc":  "Control apps, volume, brightness, media playback, and system notifications.",
        "risk":  "medium",
    },
    Permission.FILE_ACCESS: {
        "label": "File & Data Access",
        "desc":  "Read and write notes, memory, and documents on your device.",
        "risk":  "low",
    },
    Permission.WEB_ACCESS: {
        "label": "Web & Research",
        "desc":  "Search the web, fetch URLs, and perform research tasks.",
        "risk":  "low",
    },
    Permission.CAMERA_VISION: {
        "label": "Camera & Vision",
        "desc":  "Access webcam for face recognition, emotion analysis, and scene description.",
        "risk":  "high",
    },
    Permission.SCHEDULER: {
        "label": "Autonomous Scheduler",
        "desc":  "Create and manage recurring background tasks that run without interaction.",
        "risk":  "medium",
    },
    Permission.COMPUTER_USE: {
        "label": "Computer Use",
        "desc":  "Control mouse, keyboard, and automate screen interactions.",
        "risk":  "high",
    },
    Permission.REMINDERS: {
        "label": "Reminders & Calendar",
        "desc":  "Set, read, and delete reminders and calendar events.",
        "risk":  "low",
    },
}


class PermissionsManager:
    """Thread-safe permission registry.

    Each user has their own grants (stored in ``permissions_users.json`` beside
    the settings file) and their own activity ledger. Calls without a
    ``user_id`` use the legacy shared grants in ``settings.json`` (auth off).
    """

    def __init__(self, settings_path: str = "data/settings.json") -> None:
        self._path = Path(settings_path)
        self._users_path = self._path.parent / "permissions_users.json"
        self._lock = threading.RLock()
        self._perms: dict[Permission, bool] = {}
        self._user_perms: dict[str, dict[Permission, bool]] = {}
        # In-memory ring buffers of recent permission events (not persisted).
        self._ledger: deque = deque(maxlen=100)
        self._user_ledgers: dict[str, deque] = {}
        self._load()
        self._load_users()

    # ── per-user helpers ────────────────────────────────────────────────

    def _grants(self, user_id: Optional[str]) -> dict[Permission, bool]:
        if not user_id:
            return self._perms
        if user_id not in self._user_perms:
            self._user_perms[user_id] = dict(_DEFAULTS)
        return self._user_perms[user_id]

    def _ledger_for(self, user_id: Optional[str]) -> deque:
        if not user_id:
            return self._ledger
        return self._user_ledgers.setdefault(user_id, deque(maxlen=100))

    # ── public API ──────────────────────────────────────────────────────

    def is_granted(self, perm: Permission, user_id: Optional[str] = None) -> bool:
        with self._lock:
            return bool(self._grants(user_id).get(perm, False))

    def record(self, action: str, status: str, user_id: Optional[str] = None) -> None:
        """Append an event to the ledger. status: allowed | blocked | revoked."""
        with self._lock:
            self._ledger_for(user_id).append({
                "id": uuid.uuid4().hex[:12],
                "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
                "action": action,
                "status": status,
            })

    def ledger(self, user_id: Optional[str] = None) -> list[dict]:
        """Most recent first."""
        with self._lock:
            return list(reversed(self._ledger_for(user_id)))

    def set(self, perm: Permission, granted: bool, user_id: Optional[str] = None) -> None:
        with self._lock:
            self._grants(user_id)[perm] = granted
        self.record(f"{'Granted' if granted else 'Revoked'} {perm.value}",
                    "allowed" if granted else "revoked", user_id)
        self._save(user_id)

    def grant_all(self, user_id: Optional[str] = None) -> None:
        with self._lock:
            self._grants(user_id).update({p: True for p in Permission})
        self.record("Granted all permissions", "allowed", user_id)
        self._save(user_id)

    def revoke_all(self, user_id: Optional[str] = None) -> None:
        with self._lock:
            self._grants(user_id).update({p: False for p in Permission})
        self.record("Revoked all permissions", "revoked", user_id)
        self._save(user_id)

    def to_dict(self, user_id: Optional[str] = None) -> dict:
        with self._lock:
            return {p.value: v for p, v in self._grants(user_id).items()}

    def to_api(self, user_id: Optional[str] = None) -> list[dict]:
        """Full metadata list for the frontend."""
        with self._lock:
            grants = self._grants(user_id)
            return [
                {
                    "id":      p.value,
                    "label":   PERMISSION_META[p]["label"],
                    "desc":    PERMISSION_META[p]["desc"],
                    "risk":    PERMISSION_META[p]["risk"],
                    "granted": grants.get(p, False),
                }
                for p in Permission
            ]

    def capability_summary(self, user_id: Optional[str] = None) -> str:
        """Compact summary injected into the agent system prompt."""
        granted = [PERMISSION_META[p]["label"] for p in Permission if self.is_granted(p, user_id)]
        denied  = [PERMISSION_META[p]["label"] for p in Permission if not self.is_granted(p, user_id)]
        lines = ["## Your active capabilities"]
        if granted:
            lines.append("Granted: " + ", ".join(granted))
        if denied:
            lines.append("Denied (do not attempt): " + ", ".join(denied))
        return "\n".join(lines)

    # ── internal ────────────────────────────────────────────────────────

    def _load(self) -> None:
        with self._lock:
            try:
                raw = json.loads(self._path.read_text()) if self._path.exists() else {}
                stored = raw.get("permissions", {})
                self._perms = {
                    p: stored.get(p.value, default)
                    for p, default in _DEFAULTS.items()
                }
            except Exception:
                self._perms = dict(_DEFAULTS)

    def _load_users(self) -> None:
        with self._lock:
            try:
                raw = json.loads(self._users_path.read_text()) if self._users_path.exists() else {}
                for uid, stored in raw.items():
                    self._user_perms[uid] = {
                        p: bool(stored.get(p.value, default)) for p, default in _DEFAULTS.items()
                    }
            except Exception:
                self._user_perms = {}

    def _save(self, user_id: Optional[str] = None) -> None:
        with self._lock:
            try:
                if user_id:
                    out = {
                        uid: {p.value: v for p, v in grants.items()}
                        for uid, grants in self._user_perms.items()
                    }
                    self._users_path.parent.mkdir(parents=True, exist_ok=True)
                    self._users_path.write_text(json.dumps(out, indent=2))
                    return
                raw: dict = {}
                if self._path.exists():
                    raw = json.loads(self._path.read_text())
                raw["permissions"] = {p.value: v for p, v in self._perms.items()}
                self._path.parent.mkdir(parents=True, exist_ok=True)
                self._path.write_text(json.dumps(raw, indent=2))
            except Exception:
                pass
