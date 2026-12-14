"""Computer Use approval: native prompt, focus restore, first answer wins."""
import threading
import time

from jarvis.core import computer_use as cu
from jarvis.services import os_control as osc


def _task():
    return cu.ComputerUseTask(id="t1", goal="g", status="running", created_at="now")


def _mgr(monkeypatch, prompt_cls, frontmost="WhatsApp"):
    calls = []
    monkeypatch.setattr(osc, "frontmost_app", lambda: frontmost)
    monkeypatch.setattr(osc, "activate_app", lambda n: calls.append(n) or True)
    monkeypatch.setattr(osc, "NativePrompt", prompt_cls)
    import types
    monkeypatch.setattr(cu, "time", types.SimpleNamespace(sleep=lambda s: None, time=time.time))
    m = cu.ComputerUseManager.__new__(cu.ComputerUseManager)
    m._lock = threading.RLock()
    m._tasks = {}
    task = _task()
    m._tasks["t1"] = task
    m.get = lambda tid, uid=None: m._tasks.get(tid)
    return m, task, calls


class _Instant:
    verdict = True

    def __init__(self, message, on_result, **kw):
        self.cancelled = False
        self.on_result = on_result

    def start(self):
        threading.Timer(0.05, lambda: self.on_result(type(self).verdict)).start()
        return True

    def cancel(self):
        self.cancelled = True


class _Silent(_Instant):
    def start(self):
        return False


def test_native_approve_restores_focus(monkeypatch):
    _Instant.verdict = True
    m, task, calls = _mgr(monkeypatch, _Instant)
    assert m._await_confirmation(task, {"action": "key", "key": "enter", "reason": "send"}) is True
    assert calls == ["WhatsApp"]


def test_native_deny(monkeypatch):
    _Instant.verdict = False
    m, task, calls = _mgr(monkeypatch, _Instant)
    assert m._await_confirmation(task, {"action": "key", "key": "enter"}) is False
    assert task.status == "failed" and calls == []


def test_web_answer_wins_and_cancels_dialog(monkeypatch):
    m, task, calls = _mgr(monkeypatch, _Silent)
    threading.Timer(0.1, lambda: m.confirm("t1", True)).start()
    assert m._await_confirmation(task, {"action": "key", "key": "enter"}) is True
    assert calls == ["WhatsApp"]


def test_no_prev_app_still_approves(monkeypatch):
    m, task, calls = _mgr(monkeypatch, _Silent, frontmost=None)
    threading.Timer(0.1, lambda: m.confirm("t1", True)).start()
    assert m._await_confirmation(task, {"action": "key", "key": "enter"}) is True
    assert calls == []


def test_non_macos_is_noop(monkeypatch):
    monkeypatch.setattr(osc.sys, "platform", "linux")
    assert osc.frontmost_app() is None
    assert osc.activate_app("X") is False
    assert osc.NativePrompt("m", lambda ok: None).start() is False


def test_dialog_output_parsing(monkeypatch):
    monkeypatch.setattr(osc.sys, "platform", "darwin")
    results = []

    class P:
        returncode = 0
        def __init__(self, *a, **k): pass
        def communicate(self): return ("button returned:Approve, gave up:false\n", "")
        def poll(self): return 0

    monkeypatch.setattr(osc.subprocess, "Popen", P)
    p = osc.NativePrompt("m", results.append)
    assert p.start()
    time.sleep(0.2)
    assert results == [True]
