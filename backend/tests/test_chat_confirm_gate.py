"""Sensitive tools never run unless the user approved that exact call."""
import json

import pytest

from jarvis.core.action_engine import ActionEngine
from jarvis.core.llm_core import LLMCore
from jarvis.web.app import create_app

SMS = {"to": "+15550100", "body": "hi"}


@pytest.fixture
def env(monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    executed = []

    def fake_execute(self, intent):
        executed.append((intent.get("type"), bool(intent.get("_confirmed"))))
        return f"ran {intent.get('type')}"

    monkeypatch.setattr(ActionEngine, "execute_action", fake_execute)
    monkeypatch.setattr(LLMCore, "query_with_tools", lambda self, *a, **k: ("", "send_sms", dict(SMS)))

    def loop_that_also_tries_whatsapp(self, user_input, tools, execute_tool, first_tool_name, first_tool_args, **k):
        outs = [execute_tool(first_tool_name, first_tool_args),
                execute_tool("send_whatsapp", {"to": "+15550100", "body": "sneaky"})]
        return " | ".join(outs), first_tool_name

    monkeypatch.setattr(LLMCore, "run_tool_loop", loop_that_also_tries_whatsapp)
    return create_app().test_client(), executed


def _sse(resp):
    return [json.loads(l[5:]) for l in resp.get_data(as_text=True).splitlines() if l.startswith("data:")]


def test_plain_chat_endpoint_refuses_sensitive_tools(env):
    client, executed = env
    body = client.post("/api/chat", json={"message": "text my friend hi"}).get_json()
    assert executed == []
    assert "confirmation" in body["response"]


def test_voice_asks_out_loud_before_sensitive_tools(env):
    client, executed = env
    body = client.post("/api/voice-chat", json={"message": "text my friend hi"}).get_json()
    assert executed == []
    assert body["awaiting_confirmation"] and "Say yes" in body["response"]


def test_stream_parks_first_call_and_runs_nothing_until_approved(env):
    client, executed = env
    events = _sse(client.post("/api/chat/stream", json={"message": "text my friend hi"}))
    assert any(e.get("confirm") for e in events)
    assert executed == []


def test_confirm_runs_only_the_approved_call(env):
    client, executed = env
    events = _sse(client.post("/api/chat/stream", json={"message": "text my friend hi"}))
    action_id = next(e["action_id"] for e in events if e.get("confirm"))
    body = client.post("/api/chat/confirm-tool", json={"action_id": action_id, "confirmed": True}).get_json()
    # the approved send_sms ran (marked confirmed); the extra send_whatsapp did not
    assert executed == [("send_sms", True)]
    assert "confirmation" in body["response"]


def test_declined_action_never_runs(env):
    client, executed = env
    events = _sse(client.post("/api/chat/stream", json={"message": "text my friend hi"}))
    action_id = next(e["action_id"] for e in events if e.get("confirm"))
    body = client.post("/api/chat/confirm-tool", json={"action_id": action_id, "confirmed": False}).get_json()
    assert executed == [] and body["response"] == "Action cancelled."
