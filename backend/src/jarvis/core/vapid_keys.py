"""VAPID key pair for web push: use env vars if set, otherwise generate once and persist.

Web push needs a stable EC (P-256) key pair; subscriptions made with one public key stop working if
it changes. So the pair is created on first start and stored next to the other secrets in data/
(chmod 0600, override with JARVIS_VAPID_FILE). VAPID_PRIVATE_KEY / VAPID_PUBLIC_KEY still win.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import threading
from pathlib import Path

logger = logging.getLogger(__name__)
_lock = threading.Lock()
_cached: tuple[str, str] | None = None


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _generate() -> tuple[str, str]:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    key = ec.generate_private_key(ec.SECP256R1())
    private_raw = key.private_numbers().private_value.to_bytes(32, "big")
    public_raw = key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )
    return _b64url(private_raw), _b64url(public_raw)


def load_or_create() -> tuple[str, str]:
    """Return (private_key, public_key) as base64url strings."""
    global _cached
    env_priv = os.getenv("VAPID_PRIVATE_KEY", "").strip()
    env_pub = os.getenv("VAPID_PUBLIC_KEY", "").strip()
    if env_priv and env_pub:
        return env_priv, env_pub
    with _lock:
        if _cached:
            return _cached
        path = Path(os.getenv("JARVIS_VAPID_FILE", "data/vapid_keys.json"))
        try:
            data = json.loads(path.read_text())
            if data.get("private") and data.get("public"):
                _cached = (data["private"], data["public"])
                return _cached
        except (OSError, ValueError):
            pass
        private, public = _generate()
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as fh:
                json.dump({"private": private, "public": public}, fh)
            logger.info("Generated VAPID keys at %s", path)
        except OSError as exc:
            logger.warning("Could not persist VAPID keys (%s); they will change on restart", exc)
        _cached = (private, public)
        return _cached
