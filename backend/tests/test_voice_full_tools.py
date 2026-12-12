"""Voice has every tool chat has, including background and computer tasks."""
import pytest

from jarvis.core.action_engine import ActionEngine
from jarvis.core.llm_core import LLMCore
from jarvis.core.task_manager import TaskManager
from jarvis.core.tool_definitions import BACKGROUND_TASK_TOOL, COMPUTER_TASK_TOOL, TOOLS
from jarvis.web.app import create_app


@pytest.fixture
def voice(monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    seen = {}
    executed = []
    attached = []

    def fake_query(self, user_input, tools=None, **k):
        seen["tools"] = {t["function"]["name"] for t in tools}
        if "research" in user_input:
            return "", BACKGROUND_TASK_TOOL, {"goal": "find roles"}
        return "", COMPUTER_TASK_TOOL, {"goal": "open whatsapp"}

    def fake_loop(self, user_input, tools, execute_tool, first_tool_name, first_tool_args, **k):
        seen["loop_tools"] = {t["function"]["name"] for t in tools}
        return execute_tool(first_tool_name, first_tool_args), first_tool_name

    monkeypatch.setattr(LLMCore, "query_with_tools", fake_query)
    monkeypatch.setattr(LLMCore, "run_tool_loop", fake_loop)
    monkeypatch.setattr(
        ActionEngine, "execute_action",
        lambda self, intent: executed.append((intent.get("type"), bool(intent.get("_confirmed")))) or "started",
    )
    monkeypatch.setattr(TaskManager, "attach_conversation", lambda self, tid, cid: attached.append((tid, cid)))
    return create_app().test_client(), seen, executed, attached


def test_voice_offers_all_tools(voice):
    client, seen, *_ = voice
    client.post("/api/voice-chat", json={"message": "research roles"})
    assert seen["tools"] == {t["function"]["name"] for t in TOOLS}


def test_voice_computer_task_needs_spoken_yes(voice):
    client, seen, executed, _ = voice
    r = client.post("/api/voice-chat", json={"message": "open whatsapp"}).get_json()
    assert r["awaiting_confirmation"] and executed == []
    client.post("/api/voice-chat", json={"message": "yes"})
    assert executed == [("computer_task", True)]
    assert COMPUTER_TASK_TOOL in seen["loop_tools"]


def test_voice_background_task_is_attached_to_the_voice_turn(voice, monkeypatch):
    from flask import g

    client, _, _, attached = voice

    def start(self, intent):
        g.background_task_id = "task-1"
        return "started"

    monkeypatch.setattr(ActionEngine, "execute_action", start)
    r = client.post("/api/voice-chat", json={"message": "research roles"}).get_json()
    assert attached == [("task-1", r["id"])]
