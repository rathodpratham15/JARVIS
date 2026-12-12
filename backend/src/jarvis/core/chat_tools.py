"""Chat-callable handlers for the app's built-in tools (notes, reminders, memory,
enrolled contacts, computer use).

Each handler takes the intent dict the chat tool loop builds (it always carries
``_user_id``) and returns the text the model should relay. They are built from
the stores in ``build_handlers`` so they can be unit tested without the web app.
"""

from __future__ import annotations

from typing import Callable, Optional

_MAX_LIST = 10


import re

_YES = re.compile(
    r"^(yes|yeah|yep|yup|yea|sure|ok|okay|confirm|confirmed|affirmative|absolutely|correct|"
    r"do it|go ahead|go for it|send it|please do|that's right|that is right)\b"
)
_NO = re.compile(
    r"^(no|nope|nah|cancel|stop|abort|never ?mind|don'?t|do not|negative|not now|"
    r"hold on|wait)\b"
)


def spoken_verdict(text: str) -> Optional[str]:
    """Classify a short spoken reply to a confirmation prompt as "yes", "no" or None.

    Only short, clearly affirmative/negative utterances count. Anything longer
    ("yes but change the subject to ...") is treated as a new request, never as consent.
    """
    t = re.sub(r"[^\w' ]", " ", (text or "").lower())
    t = " ".join(t.split())
    if not t or len(t.split()) > 5:
        return None
    if _NO.match(t):
        return "no"
    if _YES.match(t):
        return "yes"
    return None


def _norm(s: str) -> str:
    return " ".join((s or "").lower().split())


def _matches(query: str, *fields: Optional[str]) -> bool:
    q = _norm(query)
    if not q:
        return True
    hay = _norm(" ".join(f or "" for f in fields))
    return q in hay or all(word in hay for word in q.split())


def _short(text: str, n: int = 140) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= n else text[: n - 1] + "…"


def _numbered(lines: list[str], total: int) -> str:
    out = "\n".join(f"{i}. {line}" for i, line in enumerate(lines, 1))
    if total > len(lines):
        out += f"\n…and {total - len(lines)} more."
    return out


def build_handlers(
    *,
    notes,
    reminders,
    enrolled_people: Callable[[], list],
    start_computer_task: Callable[[str, Optional[str]], str],
    require_user: bool = False,
) -> dict[str, Callable[[dict], str]]:
    """Return ``{intent_type: handler}`` for the chat tools.

    With ``require_user`` (auth enabled) every handler refuses when the intent carries no
    user id: the stores treat a missing id as "all users", which must never be reachable.
    """

    # ── Notes ─────────────────────────────────────────────────────────────

    def list_notes(intent: dict) -> str:
        query = (intent.get("query") or "").strip()
        found = [
            n for n in notes.list(user_id=intent.get("_user_id"), kind="note")
            if _matches(query, n.get("title"), n.get("content"))
        ]
        if not found:
            return f"No notes found matching '{query}'." if query else "You have no saved notes."
        shown = found[:_MAX_LIST]
        lines = [_short(n.get("title") + ": " + n["content"] if n.get("title") else n["content"]) for n in shown]
        head = f"Notes matching '{query}':" if query else "Your notes (newest first):"
        return head + "\n" + _numbered(lines, len(found))

    # ── Reminders ─────────────────────────────────────────────────────────

    def _fmt_due(r: dict) -> str:
        due = r.get("due_at")
        return f" (due {due[:16].replace('T', ' ')} UTC)" if due else ""

    def list_reminders(intent: dict) -> str:
        pending = reminders.list_pending(user_id=intent.get("_user_id"))
        if not pending:
            return "You have no pending reminders."
        shown = pending[:_MAX_LIST]
        return "Pending reminders:\n" + _numbered(
            [_short(r["text"]) + _fmt_due(r) for r in shown], len(pending)
        )

    def cancel_reminder(intent: dict) -> str:
        query = (intent.get("query") or "").strip()
        if not query:
            return "Which reminder should I cancel?"
        uid = intent.get("_user_id")
        matches = [r for r in reminders.list_pending(user_id=uid) if _matches(query, r.get("text"))]
        if not matches:
            return f"I couldn't find a pending reminder matching '{query}'."
        if len(matches) > 1:
            names = "; ".join(_short(r["text"], 60) for r in matches[:5])
            return f"More than one reminder matches '{query}' ({names}). Ask the user which one."
        reminders.delete(matches[0]["id"], user_id=uid)
        return f"Cancelled the reminder: '{_short(matches[0]['text'], 80)}'."

    # ── Memory (facts JARVIS keeps about the user) ────────────────────────

    def remember_fact(intent: dict) -> str:
        fact = (intent.get("fact") or "").strip()
        if not fact:
            return "What should I remember?"
        uid = intent.get("_user_id")
        for m in notes.list(user_id=uid, kind="memory"):
            if _norm(m.get("content")) == _norm(fact):
                return "I already have that saved."
        notes.add(content=fact, user_id=uid, kind="memory")
        return f"Saved to memory: '{_short(fact, 100)}'."

    def recall_memories(intent: dict) -> str:
        query = (intent.get("query") or "").strip()
        found = [
            m for m in notes.list(user_id=intent.get("_user_id"), kind="memory")
            if _matches(query, m.get("title"), m.get("content"))
        ]
        if not found:
            return (
                f"I have nothing saved in memory matching '{query}'." if query
                else "I don't have anything saved in memory yet."
            )
        shown = found[:_MAX_LIST]
        head = f"What I remember about '{query}':" if query else "What I remember about you:"
        return head + "\n" + _numbered([_short(m["content"]) for m in shown], len(found))

    def forget_memory(intent: dict) -> str:
        query = (intent.get("query") or "").strip()
        if not query:
            return "What should I forget?"
        uid = intent.get("_user_id")
        matches = [m for m in notes.list(user_id=uid, kind="memory") if _matches(query, m.get("title"), m.get("content"))]
        if not matches:
            return f"I have no memory matching '{query}'."
        if len(matches) > 1:
            previews = "; ".join(_short(m["content"], 60) for m in matches[:5])
            return f"More than one memory matches '{query}' ({previews}). Ask the user which one to forget."
        notes.delete(matches[0]["id"], user_id=uid)
        return f"Forgot: '{_short(matches[0]['content'], 80)}'."

    # ── My Contacts (people enrolled for face recognition) ────────────────

    def lookup_my_contacts(intent: dict) -> str:
        query = (intent.get("query") or "").strip()
        people = []
        for p in enrolled_people():
            extra = p.get("additional_data") or {}
            blob = [p.get("name"), p.get("profession"), p.get("organization"),
                    *[str(v) for v in extra.values() if isinstance(v, (str, int, float))]]
            if _matches(query, *blob):
                people.append(p)
        if not people:
            return (
                f"No one in My Contacts matches '{query}'." if query
                else "My Contacts is empty. People are added there by enrolling a face in Vision."
            )
        shown = people[:_MAX_LIST]
        lines = []
        for p in shown:
            bits = [p.get("name") or "?"]
            role = " at ".join(x for x in (p.get("profession"), p.get("organization")) if x)
            if role:
                bits.append(role)
            lines.append(" - ".join(bits))
        head = f"People in My Contacts matching '{query}':" if query else "People in My Contacts:"
        return head + "\n" + _numbered(lines, len(people))

    # ── Computer use ──────────────────────────────────────────────────────

    def computer_task(intent: dict) -> str:
        goal = (intent.get("goal") or "").strip()
        if not goal:
            return "What should I do on the computer?"
        # Defence in depth: the chat endpoints ask the user to confirm the model's first
        # tool call, but later calls inside a tool loop (and /api/chat) don't. Only the
        # confirm endpoint sets ``_confirmed``.
        if not intent.get("_confirmed"):
            return (
                "Computer control needs the user's explicit confirmation and was not run. "
                "Tell the user to ask again so they can confirm it."
            )
        return start_computer_task(goal, intent.get("_user_id"))

    handlers = {
        "list_notes": list_notes,
        "list_reminders": list_reminders,
        "cancel_reminder": cancel_reminder,
        "remember_fact": remember_fact,
        "recall_memories": recall_memories,
        "forget_memory": forget_memory,
        "lookup_my_contacts": lookup_my_contacts,
        "computer_task": computer_task,
    }

    if not require_user:
        return handlers

    def _guard(fn: Callable[[dict], str]) -> Callable[[dict], str]:
        def guarded(intent: dict) -> str:
            if not intent.get("_user_id"):
                return "I can't do that without a signed-in account."
            return fn(intent)
        return guarded

    return {name: _guard(fn) for name, fn in handlers.items()}
