"""JWT-based authentication for JARVIS.

Primary flow  — Google OAuth 2.0 (recommended):
    Set GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET in .env.
    Frontend sends a Google ID token to POST /api/auth/google.
    Backend verifies it, creates/finds the user, returns a JWT.

Fallback flow — username/password (local/offline use):
    Bootstrap admin once from JARVIS_ADMIN_PASSWORD env var.
    POST /api/auth/login with {username, password}.

Access control:
    JARVIS_ALLOWED_EMAILS  comma-separated list of Google emails that may
                           log in. If unset, any verified Google account is
                           accepted (not recommended for public deployments).

Secret management:
    JARVIS_AUTH_SECRET     optional; auto-generated and persisted to
                           data/auth_secret.key on first run if not provided.
                           Users never need to set this manually.
"""

from __future__ import annotations

import contextlib
import logging
import os
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import bcrypt as _bcrypt_lib
import jwt

logger = logging.getLogger(__name__)


def _hash_password(password: str) -> str:
    return _bcrypt_lib.hashpw(password.encode(), _bcrypt_lib.gensalt()).decode()


def _verify_password(password: str, hashed: str) -> bool:
    try:
        return _bcrypt_lib.checkpw(password.encode(), hashed.encode())
    except Exception:
        return False


_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id              TEXT PRIMARY KEY,
    username        TEXT NOT NULL UNIQUE,
    email           TEXT,
    password        TEXT,
    role            TEXT NOT NULL DEFAULT 'user',
    google_sub      TEXT,
    microsoft_sub   TEXT,
    saml_name_id    TEXT,
    saml_idp        TEXT,
    scim_external_id TEXT,
    scim_active     INTEGER NOT NULL DEFAULT 1,
    created_at      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS refresh_tokens (
    token       TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    expires_at  TEXT NOT NULL
);
"""

# Migrate older databases that lack the new columns (idempotent)
_MIGRATIONS = [
    "ALTER TABLE users ADD COLUMN microsoft_sub TEXT",
    "ALTER TABLE users ADD COLUMN saml_name_id TEXT",
    "ALTER TABLE users ADD COLUMN saml_idp TEXT",
    "ALTER TABLE users ADD COLUMN scim_external_id TEXT",
    "ALTER TABLE users ADD COLUMN scim_active INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE users ADD COLUMN display_name TEXT",
    "ALTER TABLE users ADD COLUMN onboarding_complete INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN use_case TEXT",
    "ALTER TABLE users ADD COLUMN onboarding_step INTEGER NOT NULL DEFAULT 0",
]

_ACCESS_EXPIRE_MINUTES = 60
_REFRESH_EXPIRE_DAYS   = 30


class AuthManager:
    def __init__(
        self,
        db_path: str = "data/auth.db",
        secret: str = "",
        secret_file: str = "data/auth_secret.key",
    ) -> None:
        self._db_path = db_path
        self.db_path = Path(db_path).resolve()  # absolute path, for diagnostics
        self._secret = self._load_or_create_secret(secret, secret_file)
        self._init_db()

    # ── public API ─────────────────────────────────────────────────────────

    def ensure_admin(self, username: str = "admin", password: str = "") -> None:
        """Create the admin user if no users exist yet (password login bootstrap)."""
        with self._connect() as conn:
            count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if count == 0:
            if not password:
                password = secrets.token_urlsafe(12)
                logger.warning("No admin password set — generated one-time password: %s", password)
            self.create_user(username, password, role="admin")
            logger.info("Admin user %r bootstrapped", username)

    def create_user(self, username: str, password: str, role: str = "user", email: str = "") -> dict:
        uid = str(uuid.uuid4())
        hashed = _hash_password(password) if password else None
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO users (id, username, email, password, role, created_at) VALUES (?,?,?,?,?,?)",
                (uid, username, email or None, hashed, role, now),
            )
        return self.get_user_by_id(uid) or {"id": uid, "username": username, "email": email or None, "role": role}

    def _sso_user_record(self, row, name: str) -> dict:
        """Full user record for an existing SSO user.

        Must include the onboarding fields: ``create_tokens`` reads them, and a
        record without them signs the user in as "onboarding not complete" on
        every login even though the database says otherwise.
        """
        user = self.get_user_by_id(row["id"]) or {
            "id": row["id"], "username": row["username"], "email": row["email"], "role": row["role"]}
        user["display_name"] = name or row["display_name"]
        return user

    def create_or_get_google_user(self, email: str, name: str, google_sub: str) -> dict:
        """Find existing user by Google sub or email; create one if new."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, username, email, role, display_name FROM users WHERE google_sub = ? OR email = ?",
                (google_sub, email),
            ).fetchone()
        if row:
            # Update google_sub and display_name each login (name may change)
            with self._connect() as conn:
                conn.execute(
                    "UPDATE users SET google_sub = ?, display_name = COALESCE(?, display_name) WHERE id = ?",
                    (google_sub, name or None, row["id"]),
                )
            return self._sso_user_record(row, name)

        uid = str(uuid.uuid4())
        username = email.split("@")[0]
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO users (id, username, email, role, google_sub, display_name, created_at) VALUES (?,?,?,?,?,?,?)",
                (uid, username, email, "user", google_sub, name or None, now),
            )
        logger.info("New user created via Google OAuth: %s", email)
        return self.get_user_by_id(uid) or {
            "id": uid, "username": username, "email": email, "role": "user", "display_name": name or None}

    def create_or_get_saml_user(self, email: str, name: str, name_id: str, idp: str) -> dict:
        """Find or create a user authenticated via SAML 2.0 SSO."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, username, email, role, display_name FROM users WHERE saml_name_id = ? OR email = ?",
                (name_id, email),
            ).fetchone()
        if row:
            with self._connect() as conn:
                conn.execute(
                    "UPDATE users SET saml_name_id = ?, saml_idp = ?, display_name = COALESCE(?, display_name) WHERE id = ?",
                    (name_id, idp, name or None, row["id"]),
                )
            return self._sso_user_record(row, name)

        uid = str(uuid.uuid4())
        username = email.split("@")[0]
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO users (id, username, email, role, saml_name_id, saml_idp, display_name, created_at) VALUES (?,?,?,?,?,?,?,?)",
                (uid, username, email, "user", name_id, idp, name or None, now),
            )
        logger.info("New user created via SAML SSO: %s (IdP: %s)", email, idp)
        return self.get_user_by_id(uid) or {
            "id": uid, "username": username, "email": email, "role": "user", "display_name": name or None}

    def create_or_get_microsoft_user(self, email: str, name: str, microsoft_sub: str) -> dict:
        """Find or create a user authenticated via Microsoft OIDC."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, username, email, role, display_name FROM users WHERE microsoft_sub = ? OR email = ?",
                (microsoft_sub, email),
            ).fetchone()
        if row:
            with self._connect() as conn:
                conn.execute(
                    "UPDATE users SET microsoft_sub = ?, display_name = COALESCE(?, display_name) WHERE id = ?",
                    (microsoft_sub, name or None, row["id"]),
                )
            return self._sso_user_record(row, name)

        uid = str(uuid.uuid4())
        username = email.split("@")[0]
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO users (id, username, email, role, microsoft_sub, display_name, created_at) VALUES (?,?,?,?,?,?,?)",
                (uid, username, email, "user", microsoft_sub, name or None, now),
            )
        logger.info("New user created via Microsoft OIDC: %s", email)
        return self.get_user_by_id(uid) or {
            "id": uid, "username": username, "email": email, "role": "user", "display_name": name or None}

    # ── SCIM 2.0 user management ───────────────────────────────────────────

    def scim_list_users(self, start_index: int = 1, count: int = 100,
                        filter_attr: str = "", filter_val: str = "") -> tuple[list[dict], int]:
        """Return (resources, totalResults) for SCIM ListResponse."""
        with self._connect() as conn:
            if filter_attr == "userName":
                rows = conn.execute(
                    "SELECT * FROM users WHERE username = ?", (filter_val,)
                ).fetchall()
            elif filter_attr in ("emails.value", "email"):
                rows = conn.execute(
                    "SELECT * FROM users WHERE email = ?", (filter_val,)
                ).fetchall()
            elif filter_attr == "externalId":
                rows = conn.execute(
                    "SELECT * FROM users WHERE scim_external_id = ?", (filter_val,)
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM users").fetchall()
            total = len(rows)
            page = rows[start_index - 1: start_index - 1 + count]
        return [self._to_scim_user(r) for r in page], total

    def scim_get_user(self, user_id: str) -> Optional[dict]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return self._to_scim_user(row) if row else None

    def scim_provision_user(self, payload: dict) -> dict:
        """Create a user from a SCIM User resource payload."""
        username = payload.get("userName", "").strip()
        if not username:
            raise ValueError("userName is required")
        email = ""
        for e in payload.get("emails", []):
            if e.get("primary") or not email:
                email = e.get("value", "")
        display_name = payload.get("displayName", username)
        external_id = payload.get("externalId", "")
        active = payload.get("active", True)

        uid = str(uuid.uuid4())
        now = datetime.now(timezone.utc).isoformat()
        try:
            with self._connect() as conn:
                conn.execute(
                    "INSERT INTO users (id, username, email, role, scim_external_id, scim_active, created_at) VALUES (?,?,?,?,?,?,?)",
                    (uid, username, email or None, "user", external_id or None, int(active), now),
                )
        except Exception as exc:
            raise ValueError(f"userName already taken: {exc}") from exc
        return self._to_scim_user_dict(uid, username, email, True, external_id)

    def scim_replace_user(self, user_id: str, payload: dict) -> Optional[dict]:
        """Full replace (PUT) of a SCIM User resource."""
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            return None
        username = payload.get("userName", row["username"]).strip()
        email = row["email"] or ""
        for e in payload.get("emails", []):
            if e.get("primary") or not email:
                email = e.get("value", "")
        active = payload.get("active", True)
        external_id = payload.get("externalId", row["scim_external_id"] or "")
        with self._connect() as conn:
            conn.execute(
                "UPDATE users SET username=?, email=?, scim_active=?, scim_external_id=? WHERE id=?",
                (username, email or None, int(active), external_id or None, user_id),
            )
        return self._to_scim_user_dict(user_id, username, email, active, external_id)

    def scim_patch_user(self, user_id: str, operations: list[dict]) -> Optional[dict]:
        """Apply RFC 7644 PATCH operations to a user."""
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not row:
            return None

        updates: dict[str, object] = {}
        for op in operations:
            op_type = (op.get("op") or "").lower()
            path = (op.get("path") or "").lower()
            value = op.get("value")

            if op_type in ("replace", "add"):
                if path == "active" or path == "":
                    # value may be a dict {"active": false} or a bool
                    if isinstance(value, dict):
                        if "active" in value:
                            updates["scim_active"] = int(bool(value["active"]))
                        if "userName" in value:
                            updates["username"] = value["userName"]
                        if "externalId" in value:
                            updates["scim_external_id"] = value["externalId"]
                        emails = value.get("emails", [])
                        if emails:
                            updates["email"] = emails[0].get("value", "")
                    elif isinstance(value, bool):
                        updates["scim_active"] = int(value)
                elif path == "username":
                    updates["username"] = str(value)
                elif path == "externalid":
                    updates["scim_external_id"] = str(value)
            elif op_type == "remove":
                if path == "active":
                    updates["scim_active"] = 1  # re-enable (RFC says remove → default)

        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates)
            with self._connect() as conn:
                conn.execute(
                    f"UPDATE users SET {set_clause} WHERE id = ?",
                    [*updates.values(), user_id],
                )

        return self.scim_get_user(user_id)

    def scim_deprovision_user(self, user_id: str) -> bool:
        """Hard-delete a SCIM-provisioned user. Returns True if found."""
        with self._connect() as conn:
            changed = conn.execute("DELETE FROM users WHERE id = ?", (user_id,)).rowcount
        return changed > 0

    def _to_scim_user(self, row) -> dict:  # row is sqlite3.Row
        return self._to_scim_user_dict(
            user_id=row["id"],
            username=row["username"],
            email=row["email"] or "",
            active=bool(row["scim_active"]) if "scim_active" in row.keys() else True,
            external_id=row["scim_external_id"] if "scim_external_id" in row.keys() else "",
        )

    @staticmethod
    def _to_scim_user_dict(user_id: str, username: str, email: str,
                            active: bool, external_id: str) -> dict:
        resource: dict = {
            "schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"],
            "id": user_id,
            "userName": username,
            "displayName": username,
            "active": active,
            "meta": {
                "resourceType": "User",
                "location": f"/scim/v2/Users/{user_id}",
            },
        }
        if email:
            resource["emails"] = [{"value": email, "type": "work", "primary": True}]
        if external_id:
            resource["externalId"] = external_id
        return resource

    def update_display_name(self, user_id: str, display_name: str) -> Optional[dict]:
        """Update the user's display name and return the updated user dict."""
        with self._connect() as conn:
            conn.execute(
                "UPDATE users SET display_name = ? WHERE id = ?",
                (display_name.strip(), user_id),
            )
        return self.get_user_by_id(user_id)

    def get_user_by_id(self, user_id: str) -> Optional[dict]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, username, email, role, display_name, onboarding_complete, use_case, onboarding_step FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
        if row is None:
            return None
        return {
            "id": row["id"], "username": row["username"], "email": row["email"],
            "role": row["role"], "display_name": row["display_name"],
            "onboarding_complete": bool(row["onboarding_complete"]) if row["onboarding_complete"] is not None else False,
            "use_case": row["use_case"],
            "onboarding_step": int(row["onboarding_step"] or 0),
        }

    def save_onboarding_step(self, user_id: str, step: int, display_name: Optional[str] = None, use_case: Optional[str] = None) -> Optional[dict]:
        with self._connect() as conn:
            if display_name and use_case:
                conn.execute("UPDATE users SET onboarding_step=?, display_name=?, use_case=? WHERE id=?", (step, display_name, use_case, user_id))
            elif display_name:
                conn.execute("UPDATE users SET onboarding_step=?, display_name=? WHERE id=?", (step, display_name, user_id))
            elif use_case:
                conn.execute("UPDATE users SET onboarding_step=?, use_case=? WHERE id=?", (step, use_case, user_id))
            else:
                conn.execute("UPDATE users SET onboarding_step=? WHERE id=?", (step, user_id))
        return self.get_user_by_id(user_id)

    def update_profile(
        self,
        user_id: str,
        display_name: Optional[str] = None,
        use_case: Optional[str] = None,
        onboarding_step: Optional[int] = None,
        onboarding_complete: Optional[bool] = None,
    ) -> Optional[dict]:
        """Partial profile update; only provided fields change."""
        sets, vals = [], []
        if display_name is not None:
            sets.append("display_name = ?"); vals.append(display_name.strip())
        if use_case is not None:
            sets.append("use_case = ?"); vals.append(use_case.strip())
        if onboarding_step is not None:
            sets.append("onboarding_step = ?"); vals.append(int(onboarding_step))
        if onboarding_complete is not None:
            sets.append("onboarding_complete = ?"); vals.append(1 if onboarding_complete else 0)
        if sets:
            with self._connect() as conn:
                conn.execute(f"UPDATE users SET {', '.join(sets)} WHERE id = ?", [*vals, user_id])
        return self.get_user_by_id(user_id)

    def complete_onboarding(self, user_id: str, display_name: str, use_case: str = "") -> Optional[dict]:
        with self._connect() as conn:
            conn.execute(
                "UPDATE users SET display_name = ?, use_case = ?, onboarding_complete = 1 WHERE id = ?",
                (display_name.strip(), use_case.strip(), user_id),
            )
        return self.get_user_by_id(user_id)

    def verify_password(self, username: str, password: str) -> Optional[dict]:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT id, username, email, password, role FROM users WHERE username = ?",
                (username,),
            ).fetchone()
        if row is None or not row["password"]:
            return None
        if not _verify_password(password, row["password"]):
            return None
        return self.get_user_by_id(row["id"]) or {
            "id": row["id"], "username": row["username"], "email": row["email"], "role": row["role"],
        }

    def create_tokens(self, user: dict) -> dict:
        now = datetime.now(timezone.utc)
        access_payload = {
            "sub": user["id"],
            "username": user["username"],
            "display_name": user.get("display_name") or None,
            "email": user.get("email"),
            "role": user["role"],
            "onboarding_complete": bool(user.get("onboarding_complete", False)),
            "use_case": user.get("use_case"),
            "onboarding_step": int(user.get("onboarding_step", 0)),
            "exp": now + timedelta(minutes=_ACCESS_EXPIRE_MINUTES),
            "type": "access",
        }
        access_token = jwt.encode(access_payload, self._secret, algorithm="HS256")

        refresh_token = secrets.token_urlsafe(48)
        expires_at = (now + timedelta(days=_REFRESH_EXPIRE_DAYS)).isoformat()
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO refresh_tokens (token, user_id, expires_at) VALUES (?,?,?)",
                (refresh_token, user["id"], expires_at),
            )
        return {
            "access_token": access_token,
            "refresh_token": refresh_token,
            "token_type": "bearer",
            "expires_in": _ACCESS_EXPIRE_MINUTES * 60,
        }

    def create_scanner_token(
        self,
        organizer_id: str,
        event_name: str = "",
        duration_hours: int = 8,
    ) -> str:
        """Issue a short-lived JWT that only permits face identify calls.

        The token carries type="scanner" so _check_auth can restrict it to
        /api/face/identify and /api/camera/recognize — no other endpoints.
        """
        now = datetime.now(timezone.utc)
        payload = {
            "sub": organizer_id,
            "type": "scanner",
            "scope": "identify",
            "event": event_name,
            "exp": now + timedelta(hours=duration_hours),
            "iat": now,
        }
        return jwt.encode(payload, self._secret, algorithm="HS256")

    def decode_access_token(self, token: str) -> Optional[dict]:
        try:
            return jwt.decode(token, self._secret, algorithms=["HS256"])
        except jwt.ExpiredSignatureError:
            return None
        except jwt.InvalidTokenError:
            return None

    def refresh_access_token(self, refresh_token: str) -> Optional[dict]:
        now = datetime.now(timezone.utc).isoformat()
        with self._connect() as conn:
            row = conn.execute(
                "SELECT user_id, expires_at FROM refresh_tokens WHERE token = ?",
                (refresh_token,),
            ).fetchone()
        if row is None or row["expires_at"] < now:
            return None
        with self._connect() as conn:
            user_row = conn.execute(
                "SELECT id, username, email, role FROM users WHERE id = ?",
                (row["user_id"],),
            ).fetchone()
        if user_row is None:
            return None
        user = self.get_user_by_id(user_row["id"]) or {
            "id": user_row["id"], "username": user_row["username"],
            "email": user_row["email"], "role": user_row["role"],
        }
        tokens = self.create_tokens(user)
        tokens["user"] = user
        return tokens

    def revoke_refresh_token(self, refresh_token: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM refresh_tokens WHERE token = ?", (refresh_token,))

    # ── internal ───────────────────────────────────────────────────────────

    @staticmethod
    def _load_or_create_secret(provided: str, secret_file: str) -> str:
        if provided:
            return provided
        path = Path(secret_file)
        if path.exists():
            return path.read_text().strip()
        secret = secrets.token_hex(32)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(secret)
        logger.info("Auth secret auto-generated and saved to %s", path)
        return secret

    def _init_db(self) -> None:
        import os as _os
        Path(self._db_path).parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.executescript(_SCHEMA)
            for stmt in _MIGRATIONS:
                try:
                    conn.execute(stmt)
                except Exception:
                    pass  # column already exists
            # Promote a specific email to admin via env var (safe on every restart)
            admin_email = _os.getenv("JARVIS_ADMIN_EMAIL", "").strip()
            if admin_email:
                conn.execute(
                    "UPDATE users SET role='admin' WHERE email=? AND role != 'admin'",
                    (admin_email,),
                )

    @contextlib.contextmanager
    def _connect(self):
        conn = sqlite3.connect(self._db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()
