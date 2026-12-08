"""Short-lived signed URLs for assets that <img> tags must load without headers."""

from __future__ import annotations

import hashlib
import hmac
import time
from typing import Optional

_key: bytes = b""

DEFAULT_TTL_SECONDS = 12 * 3600


def configure(secret: str | bytes) -> None:
    """Set the signing key (derived per purpose; the raw secret is never used directly)."""
    raw = secret.encode() if isinstance(secret, str) else secret
    global _key
    _key = hmac.new(raw, b"jarvis-signed-url-v1", hashlib.sha256).digest()


def _mac(kind: str, namespace: str, name: str, exp: int) -> str:
    msg = f"{kind}\n{namespace}\n{name.lower()}\n{exp}".encode()
    return hmac.new(_key, msg, hashlib.sha256).hexdigest()[:32]


def sign(kind: str, namespace: str, name: str, ttl: int = DEFAULT_TTL_SECONDS) -> Optional[dict]:
    """Return ``{"exp", "sig"}`` query values, or None if signing isn't configured."""
    if not _key:
        return None
    exp = int(time.time()) + ttl
    return {"exp": str(exp), "sig": _mac(kind, namespace, name, exp)}


def verify(kind: str, namespace: str, name: str, exp: str, sig: str) -> bool:
    if not _key or not namespace or not name or not exp or not sig:
        return False
    try:
        exp_i = int(exp)
    except ValueError:
        return False
    if exp_i < time.time():
        return False
    return hmac.compare_digest(_mac(kind, namespace, name, exp_i), sig)
