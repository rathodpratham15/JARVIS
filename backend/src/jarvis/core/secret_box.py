"""Encryption at rest for third-party credentials (Home Assistant / Twilio / Spotify / Google).

Values are stored as ``enc:v1:<fernet token>``. Anything without that prefix is
treated as legacy plaintext and returned unchanged, so existing installs keep
working and get re-encrypted the next time the value is written.

Key: ``JARVIS_ENCRYPTION_KEY`` (a Fernet key) if set, otherwise a key generated
once and kept in ``data/secret_box.key`` (mode 0600). Losing the key makes the
stored credentials unreadable — users would simply reconnect the integration.
"""

from __future__ import annotations

import logging
import os
import threading
from pathlib import Path
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken

logger = logging.getLogger(__name__)

PREFIX = "enc:v1:"
_lock = threading.Lock()
_cache: dict[str, Fernet] = {}


def _fernet() -> Fernet:
    env_key = os.getenv("JARVIS_ENCRYPTION_KEY", "").strip()
    path = Path(os.getenv("JARVIS_SECRET_KEY_FILE", "data/secret_box.key"))
    cache_id = env_key or str(path.resolve())
    with _lock:
        if cache_id in _cache:
            return _cache[cache_id]
        if env_key:
            f = Fernet(env_key.encode())
        else:
            if path.exists():
                key = path.read_bytes().strip()
            else:
                key = Fernet.generate_key()
                path.parent.mkdir(parents=True, exist_ok=True)
                fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "wb") as fh:
                    fh.write(key)
            f = Fernet(key)
        _cache[cache_id] = f
        return f


def is_encrypted(value: object) -> bool:
    return isinstance(value, str) and value.startswith(PREFIX)


def encrypt(value: Optional[str]) -> str:
    """Encrypt a string. Empty values and already-encrypted values pass through."""
    if not value or is_encrypted(value):
        return value or ""
    return PREFIX + _fernet().encrypt(value.encode()).decode()


def decrypt(value: Optional[str]) -> str:
    """Decrypt a stored value. Legacy plaintext is returned as-is; an
    undecryptable value (wrong/lost key) yields '' so callers treat it as unset."""
    if not value:
        return ""
    if not is_encrypted(value):
        return value
    try:
        return _fernet().decrypt(value[len(PREFIX):].encode()).decode()
    except (InvalidToken, ValueError):
        logger.error("Could not decrypt a stored credential (encryption key changed or lost?)")
        return ""
