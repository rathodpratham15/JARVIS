"""User-facing settings: a flat key/value store in JSON."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

from jarvis.core import secret_box

_DEFAULTS: dict[str, Any] = {
    "theme": "dark",
    "voice_enabled": False,
    "auto_speak_responses": False,
    "default_language": "en",
    "preferred_language": "auto",
    "ha_url": "",
    "ha_token": "",
    "llm_model": "",
}

# Keys that configure the shared server (one LLM process).
# Everything else is a personal preference and is stored per user.
SERVER_WIDE_KEYS = frozenset({"llm_model"})
# Credential values encrypted at rest (see jarvis.core.secret_box).
SECRET_KEYS = frozenset({"ha_token", "twilio_auth_token"})
_USERS_KEY = "users"


class SettingsStore:
    """Flat JSON settings. Personal preferences are stored per user; the
    server-wide keys (SERVER_WIDE_KEYS) are shared. With no ``user_id`` (auth
    disabled) everything lives at the top level, as before."""

    def __init__(self, path: str | Path = "data/settings.json") -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        if not self.path.exists():
            self._write(_DEFAULTS)
        else:
            self._encrypt_legacy_secrets()

    @staticmethod
    def _encrypt_map(d: dict) -> bool:
        changed = False
        for k in SECRET_KEYS:
            v = d.get(k)
            if isinstance(v, str) and v and not secret_box.is_encrypted(v):
                d[k] = secret_box.encrypt(v)
                changed = True
        return changed

    def _encrypt_legacy_secrets(self) -> None:
        """One-time upgrade: encrypt any credentials saved in plaintext."""
        with self._lock:
            raw = self._read()
            changed = self._encrypt_map(raw)
            for user_settings in (raw.get(_USERS_KEY) or {}).values():
                if isinstance(user_settings, dict):
                    changed = self._encrypt_map(user_settings) or changed
            if changed:
                self._write(raw)

    def _write(self, data: dict) -> None:
        with self.path.open("w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2)

    def _read(self) -> dict:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else dict(_DEFAULTS)
        except (json.JSONDecodeError, FileNotFoundError):
            return dict(_DEFAULTS)

    def get_all(self, user_id: str | None = None) -> dict:
        """Settings visible to a user: global values overlaid with their own
        preferences. The per-user map is never exposed."""
        with self._lock:
            raw = self._read()
            users = raw.pop(_USERS_KEY, {}) or {}
            if user_id:
                for k, v in (users.get(user_id) or {}).items():
                    if k not in SERVER_WIDE_KEYS:
                        raw[k] = v
            for k in SECRET_KEYS:
                if k in raw:
                    raw[k] = secret_box.decrypt(raw[k])
            return raw

    def get(self, key: str, default=None, user_id: str | None = None):
        return self.get_all(user_id).get(key, default)

    def update(self, user_id: str | None = None, **values) -> dict:
        with self._lock:
            raw = self._read()
            values = {k: (secret_box.encrypt(v) if k in SECRET_KEYS and isinstance(v, str) else v)
                      for k, v in values.items()}
            if user_id:
                users = raw.setdefault(_USERS_KEY, {})
                mine = users.setdefault(user_id, {})
                for k, v in values.items():
                    if k == _USERS_KEY:
                        continue
                    (raw if k in SERVER_WIDE_KEYS else mine)[k] = v
            else:
                for k, v in values.items():
                    if k != _USERS_KEY:
                        raw[k] = v
            self._write(raw)
        return self.get_all(user_id)
