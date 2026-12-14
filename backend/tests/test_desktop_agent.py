"""End to end: pair a desktop agent with a real server and drive a Computer Use task through it."""
import threading
import time

import pytest
import requests
from werkzeug.serving import make_server

from jarvis import desktop_agent
from jarvis.core import computer_use as cu
from jarvis.core.desktop_link import AgentStore, DesktopHub, DesktopOffline, RemoteDesktop
from jarvis.services import os_control as osc
from jarvis.web.app import create_app


# ── units ─────────────────────────────────────────────────────────────────────
def test_pairing_code_is_single_use_and_token_is_hashed():
    store = AgentStore(":memory:")
    code, _ = store.new_code("u1")
    out = store.redeem(code, "Mac")
    assert out and out["user_key"] == "u1"
    assert store.redeem(code, "Mac") is None            # single use
    assert store.authenticate(out["token"])["user_key"] == "u1"
    assert store.authenticate("wrong") is None
    assert out["token"] not in str(store._connect().execute("select * from agents").fetchall())


def test_expired_or_bad_code_rejected(monkeypatch):
    store = AgentStore(":memory:")
    code, _ = store.new_code("u1")
    import types
    from jarvis.core import desktop_link
    real = time.time
    monkeypatch.setattr(desktop_link, "time", types.SimpleNamespace(time=lambda: real() + 10_000))
    assert store.redeem(code, "x") is None
    assert store.redeem("NOPE-NOPE", "x") is None


def test_hub_round_trip_and_user_isolation():
    hub = DesktopHub()
    hub.touch("a")

    def agent():
        cmd = hub.poll("a", 2)
        hub.deliver("b", cmd["id"], {"hijack": True})       # another user cannot answer
        hub.deliver("a", cmd["id"], {"ok": 1})

    threading.Thread(target=agent, daemon=True).start()
    assert hub.call("a", {"type": "frontmost"}, timeout=3) == {"ok": 1}


def test_call_when_offline_raises():
    with pytest.raises(DesktopOffline):
        DesktopHub().call("nobody", {"type": "frontmost"})


# ── full stack ────────────────────────────────────────────────────────────────
@pytest.fixture
def stack(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    monkeypatch.setenv("JARVIS_DESKTOP_DB", str(tmp_path / "agents.db"))
    app = create_app()
    srv = make_server("127.0.0.1", 0, app, threaded=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    requests.post(f"{base}/api/permissions/grant-all", timeout=5)

    performed, prompts = [], []
    monkeypatch.setattr(osc, "screenshot_for_llm", lambda max_width=1280, quality=70: {
        "image": "AAAA", "width": 1000, "height": 500, "screen_width": 2000, "screen_height": 1000})
    monkeypatch.setattr(osc, "perform_action", lambda name, **kw: performed.append((name, kw)) or "did " + name)
    monkeypatch.setattr(osc, "frontmost_app", lambda: "WhatsApp")
    monkeypatch.setattr(osc, "activate_app", lambda n: True)

    class FakePrompt:
        def __init__(self, message, on_result, **kw):
            prompts.append(message)
            self.cb = on_result
        def start(self):
            threading.Timer(0.1, lambda: self.cb(True)).start()
            return True
        def cancel(self):
            pass

    monkeypatch.setattr(osc, "NativePrompt", FakePrompt)
    # skip the loop's settle delays without touching the global time.sleep (the test itself waits)
    import types
    monkeypatch.setattr(cu, "time", types.SimpleNamespace(sleep=lambda s: None, time=time.time))
    yield base, performed, prompts
    srv.shutdown()


def _pair(base, tmp_path_cfg):
    requests.post(f"{base}/api/desktop/consent", json={"accept": True}, timeout=5)
    code = requests.post(f"{base}/api/desktop/pair-code", timeout=5).json()["code"]
    r = requests.post(f"{base}/api/desktop/agent/register", json={"code": code, "name": "Test Mac"}, timeout=5)
    assert r.status_code == 200
    return r.json()["token"]


def test_task_runs_on_the_paired_computer(stack, monkeypatch):
    base, performed, prompts = stack
    script = iter([
        {"action": "click", "x": 100, "y": 50, "reason": "open"},
        {"action": "key", "key": "enter", "reason": "send the message"},   # risky -> approval
        {"action": "done", "result": "sent"},
    ])
    monkeypatch.setattr(cu.ComputerUseManager, "_ask_vision", lambda self, *a, **k: next(script))

    # behave like a hosted server: no screen of its own
    monkeypatch.setattr(osc, "unavailable_reason", lambda: osc.HOSTED_MESSAGE)
    # not paired yet: refused with guidance
    r0 = requests.post(f"{base}/api/computer-use", json={"goal": "x"}, timeout=5)
    assert r0.status_code == 409 and "desktop app" in r0.json()["error"]

    token = _pair(base, None)
    agent = desktop_agent.Agent(base, token)
    stop = threading.Event()
    threading.Thread(target=lambda: [agent.run_once() for _ in iter(stop.is_set, True)], daemon=True).start()
    time.sleep(0.5)
    assert requests.get(f"{base}/api/desktop/status", timeout=5).json()["online"] is True

    r = requests.post(f"{base}/api/computer-use", json={"goal": "text hi"}, timeout=5)
    assert r.status_code == 202, r.text
    tid = r.json()["task_id"]
    for _ in range(100):
        t = requests.get(f"{base}/api/computer-use/{tid}", timeout=5).json()
        if t["status"] in ("done", "failed"):
            break
        time.sleep(0.1)
    stop.set()
    assert t["status"] == "done", t
    # the click was scaled 2x from model space to real screen space and ran on the agent
    assert ("click", {"x": 200, "y": 100, "button": "left"}) in performed
    assert ("press", {"key": "enter"}) in performed
    assert prompts and "send the message" in prompts[0]     # approval dialog ran on the user's computer


def test_agent_endpoints_reject_bad_tokens(stack):
    base, *_ = stack
    for path, method in (("poll", "get"), ("result", "post"), ("prompt-answer", "post")):
        r = getattr(requests, method)(f"{base}/api/desktop/agent/{path}",
                                      headers={"Authorization": "Bearer nope"}, timeout=5)
        assert r.status_code == 401


def test_agent_refuses_unlisted_actions():
    agent = desktop_agent.Agent("http://x", "t")
    assert "not allowed" in agent.handle({"type": "perform", "name": "shell", "kwargs": {}})["error"]
