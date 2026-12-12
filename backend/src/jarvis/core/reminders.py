"""SQLite-backed reminders store with due-time scheduling support."""

from __future__ import annotations

import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Optional

_CREATE_TABLE = """
CREATE TABLE IF NOT EXISTS reminders (
    id         TEXT PRIMARY KEY,
    text       TEXT NOT NULL,
    due_at     TEXT,
    created_at TEXT NOT NULL,
    fired      INTEGER NOT NULL DEFAULT 0,
    fired_at   TEXT
);
"""

_CREATE_INDICES = """
CREATE INDEX IF NOT EXISTS idx_reminders_due   ON reminders(due_at);
CREATE INDEX IF NOT EXISTS idx_reminders_fired ON reminders(fired);
CREATE INDEX IF NOT EXISTS idx_reminders_kind  ON reminders(kind);
"""


class RemindersStore:
    def __init__(self, db_path: str | Path = "data/reminders.db") -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        with self._connect() as conn:
            conn.executescript(_CREATE_TABLE)
            for col, definition in [
                ("kind", "TEXT NOT NULL DEFAULT 'reminder'"),
                ("user_id", "TEXT"),
                ("priority", "TEXT NOT NULL DEFAULT 'medium'"),
                ("chime", "TEXT NOT NULL DEFAULT 'Default'"),
                ("dismissed", "INTEGER NOT NULL DEFAULT 0"),
            ]:
                try:
                    conn.execute(f"ALTER TABLE reminders ADD COLUMN {col} {definition}")
                    conn.commit()
                except Exception:
                    pass
            conn.executescript(_CREATE_INDICES)
            conn.commit()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
        finally:
            conn.close()

    def add(self, text: str, due_at: Optional[datetime] = None,
            kind: str = "reminder", user_id: Optional[str] = None,
            priority: Optional[str] = None, chime: Optional[str] = None) -> dict:
        priority = (priority or "medium").strip() or "medium"
        chime = (chime or "Default").strip() or "Default"
        reminder_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc).isoformat()
        due_str = due_at.astimezone(timezone.utc).isoformat() if due_at else None
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO reminders (id, text, due_at, created_at, fired, kind, user_id, priority, chime, dismissed) "
                "VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, 0)",
                (reminder_id, text, due_str, now, kind, user_id, priority, chime),
            )
            conn.commit()
        return self._to_dict({"id": reminder_id, "text": text, "due_at": due_str,
                              "created_at": now, "fired": 0, "fired_at": None, "kind": kind,
                              "user_id": user_id, "priority": priority, "chime": chime,
                              "dismissed": 0})

    def get(self, reminder_id: str, user_id: Optional[str] = None) -> Optional[dict]:
        with self._lock, self._connect() as conn:
            if user_id is not None:
                row = conn.execute("SELECT * FROM reminders WHERE id=? AND user_id=?",
                                   (reminder_id, user_id)).fetchone()
            else:
                row = conn.execute("SELECT * FROM reminders WHERE id=?", (reminder_id,)).fetchone()
        return self._to_dict(row) if row else None

    def update(self, reminder_id: str, user_id: Optional[str] = None, *,
               dismissed: Optional[bool] = None, due_at: Optional[datetime] = None,
               priority: Optional[str] = None, chime: Optional[str] = None,
               text: Optional[str] = None) -> Optional[dict]:
        """Partial update. Dismissing marks the reminder fired; a new due_at (snooze) re-arms it."""
        current = self.get(reminder_id, user_id=user_id)
        if current is None:
            return None
        sets: list[str] = []
        vals: list = []
        if text is not None:
            sets.append("text=?"); vals.append(text)
        if priority is not None:
            sets.append("priority=?"); vals.append(priority.strip() or "medium")
        if chime is not None:
            sets.append("chime=?"); vals.append(chime.strip() or "Default")
        if due_at is not None:
            sets += ["due_at=?", "fired=0", "fired_at=NULL", "dismissed=0"]
            vals.append(due_at.astimezone(timezone.utc).isoformat())
        if dismissed is not None:
            if dismissed:
                sets += ["dismissed=1", "fired=1", "fired_at=COALESCE(fired_at, ?)"]
                vals.append(datetime.now(timezone.utc).isoformat())
            elif due_at is None:
                sets.append("dismissed=0")
        if sets:
            with self._lock, self._connect() as conn:
                conn.execute(f"UPDATE reminders SET {', '.join(sets)} WHERE id=?", [*vals, reminder_id])
                conn.commit()
        return self.get(reminder_id)

    def list_all(self, user_id: Optional[str] = None, exclude_kind: Optional[str] = None) -> list[dict]:
        clause = " AND kind != ?" if exclude_kind else ""
        extra = (exclude_kind,) if exclude_kind else ()
        with self._lock, self._connect() as conn:
            if user_id is not None:
                rows = conn.execute(
                    f"SELECT * FROM reminders WHERE user_id = ?{clause} ORDER BY created_at DESC",
                    (user_id, *extra),
                ).fetchall()
            else:
                rows = conn.execute(
                    f"SELECT * FROM reminders WHERE 1=1{clause} ORDER BY created_at DESC", extra
                ).fetchall()
        return [self._to_dict(r) for r in rows]

    def list_pending(self, user_id: Optional[str] = None) -> list[dict]:
        """All reminders that haven't fired yet."""
        with self._lock, self._connect() as conn:
            if user_id is not None:
                rows = conn.execute(
                    "SELECT * FROM reminders WHERE fired=0 AND user_id = ? ORDER BY due_at ASC NULLS LAST",
                    (user_id,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM reminders WHERE fired=0 ORDER BY due_at ASC NULLS LAST",
                ).fetchall()
        return [self._to_dict(r) for r in rows]

    def list_due(self) -> list[dict]:
        """Reminders whose due_at has passed and haven't fired yet (all users — for background poller)."""
        now = datetime.now(timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM reminders WHERE fired=0 AND due_at IS NOT NULL AND due_at <= ?",
                (now,),
            ).fetchall()
        return [self._to_dict(r) for r in rows]

    def mark_fired(self, reminder_id: str) -> bool:
        now = datetime.now(timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            cursor = conn.execute(
                "UPDATE reminders SET fired=1, fired_at=? WHERE id=?",
                (now, reminder_id),
            )
            conn.commit()
            return cursor.rowcount > 0

    def delete(self, reminder_id: str, user_id: Optional[str] = None) -> bool:
        with self._lock, self._connect() as conn:
            if user_id is not None:
                cursor = conn.execute(
                    "DELETE FROM reminders WHERE id=? AND user_id=?", (reminder_id, user_id)
                )
            else:
                cursor = conn.execute("DELETE FROM reminders WHERE id=?", (reminder_id,))
            conn.commit()
            return cursor.rowcount > 0

    def count_unowned(self) -> int:
        with self._lock, self._connect() as conn:
            return conn.execute(
                "SELECT COUNT(*) FROM reminders WHERE user_id IS NULL OR user_id = ''"
            ).fetchone()[0]

    def assign_unowned(self, user_id: str) -> int:
        """Give every ownerless reminder/timer to ``user_id``; returns how many moved."""
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "UPDATE reminders SET user_id = ? WHERE user_id IS NULL OR user_id = ''", (user_id,)
            )
            conn.commit()
            return cur.rowcount

    def count_pending(self, user_id: Optional[str] = None) -> int:
        with self._lock, self._connect() as conn:
            if user_id is not None:
                return conn.execute(
                    "SELECT COUNT(*) FROM reminders WHERE fired=0 AND user_id = ?", (user_id,)
                ).fetchone()[0]
            return conn.execute("SELECT COUNT(*) FROM reminders WHERE fired=0").fetchone()[0]

    @staticmethod
    def _to_dict(row) -> dict:
        d = dict(row)
        d["fired"] = bool(d["fired"])
        # Aliases / extras for the web UI (existing keys are never removed).
        d["title"] = d.get("text")
        d["target_time"] = d.get("due_at")
        d["priority"] = d.get("priority") or "medium"
        d["chime"] = d.get("chime") or "Default"
        d["dismissed"] = bool(d.get("dismissed"))
        return d
