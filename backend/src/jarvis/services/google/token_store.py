"""SQLite-backed store for Google OAuth tokens (one row per JARVIS user)."""
from __future__ import annotations
import contextlib, json, logging, sqlite3
from datetime import datetime, timezone
from typing import Optional

from jarvis.core import secret_box

logger = logging.getLogger(__name__)

_SCHEMA = """
CREATE TABLE IF NOT EXISTS google_tokens (
    user_id              TEXT PRIMARY KEY,
    access_token         TEXT,
    refresh_token        TEXT NOT NULL,
    token_expiry         TEXT,
    scopes               TEXT,
    connected_email      TEXT,
    connected_name       TEXT,
    updated_at           TEXT NOT NULL
);
"""

_MIGRATIONS = [
    "ALTER TABLE google_tokens ADD COLUMN connected_email TEXT",
    "ALTER TABLE google_tokens ADD COLUMN connected_name TEXT",
]


def _parse_expiry(value: Optional[str]) -> Optional[datetime]:
    """Stored ISO timestamp -> the naive-UTC datetime google-auth expects."""
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value)
    except ValueError:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


class GoogleTokenStore:
    def __init__(self, db_path: str = "data/auth.db") -> None:
        self._db_path = db_path
        self.last_refresh_error: dict[str, str] = {}   # user_id -> why the last refresh failed
        with self._connect() as conn:
            conn.executescript(_SCHEMA)
        self._run_migrations()
        self._encrypt_legacy_tokens()

    def _encrypt_legacy_tokens(self) -> None:
        """One-time upgrade: encrypt OAuth tokens that were stored in plaintext."""
        try:
            with self._connect() as conn:
                rows = conn.execute(
                    "SELECT user_id, access_token, refresh_token FROM google_tokens "
                    "WHERE (access_token IS NOT NULL AND access_token NOT LIKE 'enc:v1:%') "
                    "OR refresh_token NOT LIKE 'enc:v1:%'"
                ).fetchall()
                for r in rows:
                    conn.execute(
                        "UPDATE google_tokens SET access_token = ?, refresh_token = ? WHERE user_id = ?",
                        (secret_box.encrypt(r["access_token"] or ""), secret_box.encrypt(r["refresh_token"] or ""), r["user_id"]),
                    )
        except Exception as exc:  # never block startup on the upgrade
            logger.warning("Could not encrypt legacy Google tokens: %s", exc)

    def _run_migrations(self) -> None:
        with self._connect() as conn:
            for sql in _MIGRATIONS:
                try:
                    conn.execute(sql)
                except Exception:
                    pass  # column already exists

    @contextlib.contextmanager
    def _connect(self):
        conn = sqlite3.connect(self._db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def save(self, user_id: str, access_token: str, refresh_token: str,
             token_expiry: Optional[str], scopes: list[str],
             connected_email: Optional[str] = None) -> None:
        now = datetime.now(timezone.utc).isoformat()
        access_token = secret_box.encrypt(access_token or "")
        refresh_token = secret_box.encrypt(refresh_token or "")
        with self._connect() as conn:
            if connected_email is not None:
                conn.execute(
                    """INSERT OR REPLACE INTO google_tokens
                       (user_id, access_token, refresh_token, token_expiry, scopes, connected_email, updated_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    (user_id, access_token, refresh_token, token_expiry,
                     json.dumps(scopes), connected_email, now),
                )
            else:
                # Preserve existing connected_email on token-only refreshes
                conn.execute(
                    """INSERT INTO google_tokens
                       (user_id, access_token, refresh_token, token_expiry, scopes, updated_at)
                       VALUES (?, ?, ?, ?, ?, ?)
                       ON CONFLICT(user_id) DO UPDATE SET
                           access_token=excluded.access_token,
                           refresh_token=excluded.refresh_token,
                           token_expiry=excluded.token_expiry,
                           scopes=excluded.scopes,
                           updated_at=excluded.updated_at""",
                    (user_id, access_token, refresh_token, token_expiry,
                     json.dumps(scopes), now),
                )

    def get_connected_email(self, user_id: str) -> Optional[str]:
        """Return the Google account email stored at OAuth time, or None."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT connected_email FROM google_tokens WHERE user_id = ?", (user_id,)
            ).fetchone()
        return row["connected_email"] if row else None

    def get_connected_name(self, user_id: str) -> Optional[str]:
        """Return the Google account display name, or None."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT connected_name FROM google_tokens WHERE user_id = ?", (user_id,)
            ).fetchone()
        return row["connected_name"] if row else None

    def store_connected_email(self, user_id: str, email: str, name: Optional[str] = None) -> None:
        """Cache the connected Google email (and optional display name) without touching token fields."""
        with self._connect() as conn:
            conn.execute(
                "UPDATE google_tokens SET connected_email = ?, connected_name = COALESCE(?, connected_name) WHERE user_id = ?",
                (email, name or None, user_id),
            )

    def get_credentials(self, user_id: str, client_id: str, client_secret: str):
        """Return a refreshed google.oauth2.credentials.Credentials or None."""
        from google.oauth2.credentials import Credentials
        from google.auth.transport.requests import Request

        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM google_tokens WHERE user_id = ?", (user_id,)
            ).fetchone()
        if row is None:
            return None

        scopes = json.loads(row["scopes"] or "[]")
        access_token = secret_box.decrypt(row["access_token"]) or None
        refresh_token = secret_box.decrypt(row["refresh_token"]) or None
        if not refresh_token:
            # Row exists but its secret can't be read: the encryption key changed
            # or was lost (e.g. a redeploy regenerated data/secret_box.key).
            # Report "not connected" so the user reconnects, instead of handing
            # out credentials that fail later with a cryptic RefreshError.
            self.last_refresh_error[user_id] = (
                "Stored Google credentials can't be decrypted (the server's encryption key "
                "changed). Disconnect and connect Google again. To make this permanent, set "
                "JARVIS_ENCRYPTION_KEY on the server."
            )
            logger.error("Google token for user %s is unreadable (encryption key changed?)", user_id)
            return None
        creds = Credentials(
            token=access_token,
            refresh_token=refresh_token,
            token_uri="https://oauth2.googleapis.com/token",
            client_id=client_id,
            client_secret=client_secret,
            scopes=scopes,
            # Without this google-auth thinks the access token never expires,
            # so it is never refreshed and Google starts answering 401 after
            # an hour even though a refresh token is stored.
            expiry=_parse_expiry(row["token_expiry"]),
        )
        # Unknown expiry (older rows) or empty access token: refresh to be safe.
        needs_refresh = creds.expired or not creds.token or row["token_expiry"] is None
        if needs_refresh and creds.refresh_token:
            try:
                creds.refresh(Request())
                expiry_iso = creds.expiry.isoformat() if creds.expiry else None
                self.save(user_id, creds.token, creds.refresh_token, expiry_iso, scopes)
            except Exception as exc:
                logger.warning("Token refresh failed for user %s: %s", user_id, exc)
                self.last_refresh_error[user_id] = f"{type(exc).__name__}: {exc}"
                return None
        return creds

    def has_tokens(self, user_id: str) -> bool:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT 1 FROM google_tokens WHERE user_id = ?", (user_id,)
            ).fetchone()
        return row is not None

    def delete(self, user_id: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM google_tokens WHERE user_id = ?", (user_id,))
