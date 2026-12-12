"""Simple SQLite-backed notes store for the NotesManager frontend."""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Optional

_SCHEMA = """
CREATE TABLE IF NOT EXISTS notes (
    id          TEXT PRIMARY KEY,
    content     TEXT NOT NULL,
    title       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_created ON notes(created_at);
"""

_MIGRATIONS = [
    ("user_id", "TEXT"),
    ("category", "TEXT"),
    ("importance", "TEXT"),
    ("priority", "TEXT"),
    ("tags", "TEXT"),
    ("completed", "INTEGER"),
    # 'note' | 'memory'. Legacy rows keep NULL and are visible to both views.
    ("kind", "TEXT"),
]

_PRIORITIES = {"routine": "Routine", "high": "High", "critical": "Critical"}


def _norm_priority(value: Optional[str]) -> str:
    return _PRIORITIES.get(str(value or "").strip().lower(), "Routine")


def _norm_tags(value) -> list[str]:
    if isinstance(value, str):
        value = [t for t in (x.strip() for x in value.split(",")) if t]
    if not isinstance(value, (list, tuple)):
        return []
    return [str(t).strip() for t in value if str(t).strip()]


def _row_to_dict(row) -> dict:
    d = dict(row)
    try:
        tags = json.loads(d.get("tags") or "[]")
    except (TypeError, ValueError):
        tags = []
    d["tags"] = tags if isinstance(tags, list) else []
    d["priority"] = _norm_priority(d.get("priority"))
    d["completed"] = bool(d.get("completed"))
    return d


def _kind_clause(kind: Optional[str]) -> str:
    if kind == "note":
        return " AND (kind IS NULL OR kind = 'note')"
    if kind == "memory":
        return " AND (kind IS NULL OR kind = 'memory')"
    return ""


class NotesStore:
    def __init__(self, db_path: str | Path = "data/notes.db") -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        with self._connect() as conn:
            conn.executescript(_SCHEMA)
            for col, typ in _MIGRATIONS:
                try:
                    conn.execute(f"ALTER TABLE notes ADD COLUMN {col} {typ}")
                except Exception:
                    pass
            conn.commit()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
        finally:
            conn.close()

    def add(self, content: str, title: Optional[str] = None, user_id: Optional[str] = None,
            category: Optional[str] = None, importance: Optional[str] = None,
            priority: Optional[str] = None, tags=None, completed: bool = False,
            kind: str = "note") -> dict:
        note_id = str(uuid.uuid4())
        now = datetime.now(timezone.utc).isoformat()
        tag_list = _norm_tags(tags)
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO notes (id, content, title, created_at, updated_at, user_id, category, importance, "
                "priority, tags, completed, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (note_id, content, title, now, now, user_id,
                 category or "Personal", importance or "Medium",
                 _norm_priority(priority), json.dumps(tag_list), 1 if completed else 0, kind),
            )
            conn.commit()
        return {"id": note_id, "content": content, "title": title,
                "created_at": now, "updated_at": now, "user_id": user_id,
                "category": category or "Personal", "importance": importance or "Medium",
                "priority": _norm_priority(priority), "tags": tag_list,
                "completed": bool(completed), "kind": kind}

    def list(self, user_id: Optional[str] = None, kind: Optional[str] = None) -> list[dict]:
        clause = _kind_clause(kind)
        with self._lock, self._connect() as conn:
            if user_id is not None:
                rows = conn.execute(
                    f"SELECT * FROM notes WHERE user_id = ?{clause} ORDER BY created_at DESC",
                    (user_id,),
                ).fetchall()
            else:
                rows = conn.execute(
                    f"SELECT * FROM notes WHERE 1=1{clause} ORDER BY created_at DESC"
                ).fetchall()
        return [_row_to_dict(r) for r in rows]

    def update(self, note_id: str, title: Optional[str] = None,
               content: Optional[str] = None, user_id: Optional[str] = None,
               priority: Optional[str] = None, tags=None,
               completed: Optional[bool] = None) -> Optional[dict]:
        now = datetime.now(timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            if user_id is not None:
                row = conn.execute(
                    "SELECT * FROM notes WHERE id = ? AND user_id = ?", (note_id, user_id)
                ).fetchone()
            else:
                row = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
            if row is None:
                return None
            cur = _row_to_dict(row)
            new_title = title if title is not None else row["title"]
            new_content = content if content is not None else row["content"]
            new_priority = _norm_priority(priority) if priority is not None else cur["priority"]
            new_tags = _norm_tags(tags) if tags is not None else cur["tags"]
            new_completed = bool(completed) if completed is not None else cur["completed"]
            conn.execute(
                "UPDATE notes SET title = ?, content = ?, updated_at = ?, priority = ?, tags = ?, completed = ? "
                "WHERE id = ?",
                (new_title, new_content, now, new_priority, json.dumps(new_tags),
                 1 if new_completed else 0, note_id),
            )
            conn.commit()
        return {"id": note_id, "title": new_title, "content": new_content,
                "created_at": row["created_at"], "updated_at": now,
                "category": cur.get("category"), "importance": cur.get("importance"),
                "priority": new_priority, "tags": new_tags, "completed": new_completed}

    def delete(self, note_id: str, user_id: Optional[str] = None) -> bool:
        with self._lock, self._connect() as conn:
            if user_id is not None:
                cursor = conn.execute(
                    "DELETE FROM notes WHERE id = ? AND user_id = ?", (note_id, user_id)
                )
            else:
                cursor = conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
            conn.commit()
            return cursor.rowcount > 0

    def count_unowned(self) -> int:
        """Notes with no owner (saved before user scoping reached every code path)."""
        with self._lock, self._connect() as conn:
            return conn.execute("SELECT COUNT(*) FROM notes WHERE user_id IS NULL OR user_id = ''").fetchone()[0]

    def assign_unowned(self, user_id: str) -> int:
        """Give every ownerless note (and memory) to ``user_id``; returns how many moved."""
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "UPDATE notes SET user_id = ? WHERE user_id IS NULL OR user_id = ''", (user_id,)
            )
            conn.commit()
            return cur.rowcount

    def count(self, user_id: Optional[str] = None) -> int:
        with self._lock, self._connect() as conn:
            if user_id is not None:
                return conn.execute(
                    "SELECT COUNT(*) FROM notes WHERE user_id = ?", (user_id,)
                ).fetchone()[0]
            return conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0]
