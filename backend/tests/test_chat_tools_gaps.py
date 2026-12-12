from types import SimpleNamespace

import pytest

from jarvis.core.agent import ReActAgent
from jarvis.core.chat_tools import build_handlers
from jarvis.core.reminders import RemindersStore
from jarvis.core.tool_definitions import (
    CHAT_ONLY_TOOLS,
    COMPUTER_TASK_TOOL,
    TOOLS,
    TOOLS_WITHOUT_BACKGROUND,
    tool_call_to_intent,
)
from jarvis.dashboard.notes import NotesStore

NEW_TOOLS = {
    "list_notes", "list_reminders", "cancel_reminder", "remember_fact",
    "recall_memories", "forget_memory", "lookup_my_contacts", COMPUTER_TASK_TOOL,
}


def _names(tools):
    return {t["function"]["name"] for t in tools}


@pytest.fixture
def h(tmp_path):
    started = []
    handlers = build_handlers(
        notes=NotesStore(db_path=tmp_path / "n.db"),
        reminders=RemindersStore(db_path=tmp_path / "r.db"),
        enrolled_people=lambda: [
            {"name": "Dhruv Prajapati", "profession": "Engineer", "organization": "Acme", "additional_data": {}},
            {"name": "Andrew Smith", "profession": "", "organization": "", "additional_data": {"city": "Boston"}},
        ],
        start_computer_task=lambda goal, uid: started.append((goal, uid)) or "started",
    )
    handlers["_started"] = started
    return handlers


U = {"_user_id": "u1"}


def test_every_new_tool_is_offered_and_maps_to_a_handler(h):
    assert NEW_TOOLS <= _names(TOOLS)
    for name in NEW_TOOLS:
        intent = tool_call_to_intent(name, {"query": "x", "fact": "y", "goal": "z"})
        assert intent["type"] in h, name


def test_agent_and_voice_never_get_chat_only_tools():
    assert not (_names(TOOLS_WITHOUT_BACKGROUND) & CHAT_ONLY_TOOLS)
    agent = ReActAgent(llm=SimpleNamespace(client=None, model="m"), actions=None)
    assert not (_names(agent.tools) & CHAT_ONLY_TOOLS)
    assert COMPUTER_TASK_TOOL in CHAT_ONLY_TOOLS


def test_notes_list_and_search(h, tmp_path):
    # save through the same store the handlers use via the public tool: add directly
    store = NotesStore(db_path=tmp_path / "n2.db")
    handlers = build_handlers(notes=store, reminders=RemindersStore(db_path=tmp_path / "r2.db"),
                              enrolled_people=lambda: [], start_computer_task=lambda g, u: "")
    assert "no saved notes" in handlers["list_notes"]({**U}).lower()
    store.add(content="buy oat milk", user_id="u1")
    store.add(content="call the dentist", user_id="u1")
    store.add(content="someone else's note", user_id="u2")
    out = handlers["list_notes"]({**U})
    assert "oat milk" in out and "dentist" in out and "someone else" not in out
    assert "dentist" in handlers["list_notes"]({**U, "query": "dentist"})
    assert "oat milk" not in handlers["list_notes"]({**U, "query": "dentist"})
    assert "No notes found" in handlers["list_notes"]({**U, "query": "zebra"})


def test_reminders_list_and_cancel(tmp_path):
    rem = RemindersStore(db_path=tmp_path / "r.db")
    handlers = build_handlers(notes=NotesStore(db_path=tmp_path / "n.db"), reminders=rem,
                              enrolled_people=lambda: [], start_computer_task=lambda g, u: "")
    assert "no pending reminders" in handlers["list_reminders"]({**U}).lower()
    rem.add("call the dentist", user_id="u1")
    rem.add("call mom", user_id="u1")
    rem.add("other user's reminder", user_id="u2")
    listing = handlers["list_reminders"]({**U})
    assert "dentist" in listing and "call mom" in listing and "other user" not in listing
    assert "More than one" in handlers["cancel_reminder"]({**U, "query": "call"})
    assert "Cancelled" in handlers["cancel_reminder"]({**U, "query": "dentist"})
    assert "dentist" not in handlers["list_reminders"]({**U})
    assert "couldn't find" in handlers["cancel_reminder"]({**U, "query": "zebra"})
    # cannot cancel another user's reminder
    assert "couldn't find" in handlers["cancel_reminder"]({**U, "query": "other user"})


def test_memory_remember_recall_forget(tmp_path):
    notes = NotesStore(db_path=tmp_path / "n.db")
    handlers = build_handlers(notes=notes, reminders=RemindersStore(db_path=tmp_path / "r.db"),
                              enrolled_people=lambda: [], start_computer_task=lambda g, u: "")
    assert "nothing saved" in handlers["recall_memories"]({**U, "query": "diet"}) or "anything saved" in handlers["recall_memories"]({**U})
    assert "Saved to memory" in handlers["remember_fact"]({**U, "fact": "I am vegetarian"})
    assert "already" in handlers["remember_fact"]({**U, "fact": "i am  vegetarian"})
    handlers["remember_fact"]({**U, "fact": "My sister's birthday is June 3"})
    assert "vegetarian" in handlers["recall_memories"]({**U, "query": "vegetarian"})
    # memories are kind=memory: they don't show up as notes
    assert "vegetarian" not in handlers["list_notes"]({**U})
    assert "More than one" in handlers["forget_memory"]({**U, "query": "i"}) or "Forgot" in handlers["forget_memory"]({**U, "query": "i"})
    assert "Forgot" in handlers["forget_memory"]({**U, "query": "vegetarian"})
    assert "no memory matching" in handlers["forget_memory"]({**U, "query": "vegetarian"})
    # other users' memories are untouched
    handlers["remember_fact"]({"_user_id": "u2", "fact": "u2 secret vegetarian"})
    assert "no memory matching" in handlers["forget_memory"]({**U, "query": "secret"})


def test_my_contacts_lookup(h):
    assert "Dhruv" in h["lookup_my_contacts"]({**U, "query": "acme"})
    assert "Andrew" not in h["lookup_my_contacts"]({**U, "query": "acme"})
    assert "Andrew" in h["lookup_my_contacts"]({**U, "query": "boston"})
    both = h["lookup_my_contacts"]({**U})
    assert "Dhruv" in both and "Andrew" in both
    assert "No one" in h["lookup_my_contacts"]({**U, "query": "zebra"})


def test_computer_task_requires_confirmation(h):
    out = h["computer_task"]({**U, "goal": "open Safari"})
    assert "confirmation" in out and h["_started"] == []
    assert h["computer_task"]({**U, "goal": "open Safari", "_confirmed": True}) == "started"
    assert h["_started"] == [("open Safari", "u1")]
    assert "What should I do" in h["computer_task"]({**U, "goal": " ", "_confirmed": True})


def test_chat_asks_for_confirmation_before_computer_control(monkeypatch):
    import json

    from jarvis.core.computer_use import ComputerUseManager
    from jarvis.core.llm_core import LLMCore
    from jarvis.web.app import create_app

    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    submitted = []
    monkeypatch.setattr(ComputerUseManager, "submit", lambda self, goal, user_id=None: submitted.append(goal) or "id")
    monkeypatch.setattr(
        LLMCore, "query_with_tools",
        lambda self, *a, **k: ("", COMPUTER_TASK_TOOL, {"goal": "open Safari"}),
    )
    client = create_app().test_client()
    resp = client.post("/api/chat/stream", json={"message": "take over my screen and open Safari"})
    events = [json.loads(l[5:]) for l in resp.get_data(as_text=True).splitlines() if l.startswith("data:")]
    confirm = next(e for e in events if e.get("confirm"))
    assert confirm["tool"] == COMPUTER_TASK_TOOL and "open Safari" in confirm["description"]
    assert submitted == []  # nothing ran before the user said yes
