"""Per-user isolation of agent tasks, computer-use tasks and pending tool confirmations."""

from __future__ import annotations

import json
import time
import types

import pytest

from tests.test_ui_integration import _hdr, _make_admin, _signup, auth_client, client  # noqa: F401


@pytest.fixture
def two_users(auth_client):
    a = _signup(auth_client, "alice")
    b = _signup(auth_client, "bob")
    return auth_client, _hdr(a), _hdr(b)


def test_agent_tasks_isolated(two_users):
    c, ha, hb = two_users
    r = c.post("/api/tasks", json={"goal": "do a thing"}, headers=ha)
    assert r.status_code == 202
    tid = r.get_json()["task_id"]
    assert [t["id"] for t in c.get("/api/tasks", headers=ha).get_json()["tasks"]] == [tid]
    assert c.get("/api/tasks", headers=hb).get_json()["tasks"] == []
    assert c.get(f"/api/tasks/{tid}", headers=hb).status_code == 404
    assert c.patch(f"/api/tasks/{tid}", json={"label": "x"}, headers=hb).status_code == 404
    assert c.delete(f"/api/tasks/{tid}", headers=hb).status_code == 404
    assert c.get(f"/api/tasks/{tid}", headers=ha).status_code == 200
    assert c.patch(f"/api/tasks/{tid}", json={"label": "x"}, headers=ha).get_json()["label"] == "x"
    assert c.delete(f"/api/tasks/{tid}", headers=ha).status_code == 200


def test_agent_tasks_auth_disabled_unchanged(client):
    tid = client.post("/api/tasks", json={"goal": "g"}).get_json()["task_id"]
    assert tid in [t["id"] for t in client.get("/api/tasks").get_json()["tasks"]]
    assert client.get(f"/api/tasks/{tid}").status_code == 200
    assert client.delete(f"/api/tasks/{tid}").status_code == 200


def test_task_manager_owner_and_scheduler_tag():
    from jarvis.core.task_manager import TaskManager

    tm = TaskManager(agent=None, memory=None, sem_memory=None)
    tm._run = lambda task, max_steps: None
    tid = tm.submit("g", user_id="u1")
    assert tm.get(tid).user_id == "u1"
    assert tm.get(tid, user_id="u2") is None
    assert tm.list_all(user_id="u2") == []
    assert not tm.delete(tid, user_id="u2")
    assert tm.delete(tid)


@pytest.fixture
def stub_cu(monkeypatch):
    from jarvis.core.computer_use import ComputerUseManager

    def fake_run(self, task):
        task.status = "awaiting_confirmation"

    monkeypatch.setattr(ComputerUseManager, "_run", fake_run)


def test_computer_use_isolated(two_users, stub_cu):
    c, ha, hb = two_users
    _make_admin("alice", "bob")
    c.patch("/api/permissions", json={"id": "computer_use", "granted": True}, headers=ha)
    tid = c.post("/api/computer-use", json={"goal": "open x"}, headers=ha).get_json()["task_id"]
    time.sleep(0.1)
    assert [t["id"] for t in c.get("/api/computer-use", headers=ha).get_json()["tasks"]] == [tid]
    assert c.get("/api/computer-use", headers=hb).get_json()["tasks"] == []
    assert c.get(f"/api/computer-use/{tid}", headers=hb).status_code == 404
    assert c.post(f"/api/computer-use/{tid}/confirm", json={"approved": True}, headers=hb).status_code == 404
    assert c.delete(f"/api/computer-use/{tid}", headers=hb).status_code == 404
    assert c.delete(f"/api/computer-use/{tid}?purge=1", headers=hb).status_code == 404
    # still alive and confirmable by owner
    assert c.get(f"/api/computer-use/{tid}", headers=ha).status_code == 200
    assert c.post(f"/api/computer-use/{tid}/confirm", json={"approved": True}, headers=ha).status_code == 200
    assert c.delete(f"/api/computer-use/{tid}?purge=1", headers=ha).status_code == 200


def test_computer_use_auth_disabled_unchanged(client, stub_cu):
    client.patch("/api/permissions", json={"id": "computer_use", "granted": True})
    tid = client.post("/api/computer-use", json={"goal": "g"}).get_json()["task_id"]
    time.sleep(0.1)
    assert client.get(f"/api/computer-use/{tid}").status_code == 200
    assert client.post(f"/api/computer-use/{tid}/confirm", json={"approved": False}).status_code == 200
    assert client.delete(f"/api/computer-use/{tid}?purge=1").status_code == 200


@pytest.fixture
def park(monkeypatch):
    from jarvis.core.llm_core import LLMCore

    monkeypatch.setattr(
        LLMCore, "query_with_tools",
        lambda self, *a, **k: ("", "send_sms", {"to": "1", "body": "hi"}),
    )
    monkeypatch.setattr(LLMCore, "run_tool_loop", lambda self, *a, **k: ("done", "send_sms"))

    def _park(c, headers=None):
        r = c.post("/api/chat/stream", json={"message": "please message my brother about dinner plans"}, headers=headers or {})
        for line in r.get_data(as_text=True).splitlines():
            if line.startswith("data: ") and "action_id" in line:
                return json.loads(line[6:])["action_id"]
        raise AssertionError("no confirmation parked")

    return _park


def test_confirm_tool_owner_only(two_users, park):
    c, ha, hb = two_users
    aid = park(c, ha)
    r = c.post("/api/chat/confirm-tool", json={"action_id": aid, "confirmed": True}, headers=hb)
    assert r.status_code == 404
    assert r.get_json() == {"error": "Action not found or already resolved."}
    # B's failed attempt must not consume it
    r = c.post("/api/chat/confirm-tool", json={"action_id": aid, "confirmed": False}, headers=ha)
    assert r.status_code == 200


def test_confirm_tool_expires(two_users, park, monkeypatch):
    import jarvis.web.app as appmod

    c, ha, _ = two_users
    aid = park(c, ha)
    real = time.time
    fake = types.SimpleNamespace(time=lambda: real() + 700)
    monkeypatch.setattr(appmod, "time", types.SimpleNamespace(**{**vars(time), "time": fake.time}))
    r = c.post("/api/chat/confirm-tool", json={"action_id": aid, "confirmed": False}, headers=ha)
    assert r.status_code == 404


def test_confirm_tool_auth_disabled_unchanged(client, park):
    aid = park(client)
    r = client.post("/api/chat/confirm-tool", json={"action_id": aid, "confirmed": True})
    assert r.status_code == 200 and r.get_json()["response"] == "done"
