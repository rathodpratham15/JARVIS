"""Desktop app: sign-in without a code, consent, autostart plist, Windows helpers."""
import threading
import time
from types import SimpleNamespace

import pytest
import requests
from werkzeug.serving import make_server

from jarvis import desktop_app
from jarvis.core.desktop_link import CONSENT_TEXT
from jarvis.services import os_control as osc
from jarvis.web.app import create_app


@pytest.fixture
def server(monkeypatch, tmp_path):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "true")
    monkeypatch.setenv("JARVIS_AUTH_DB", str(tmp_path / "auth.db"))
    monkeypatch.setenv("JARVIS_DESKTOP_DB", str(tmp_path / "agents.db"))
    monkeypatch.setenv("SAKHA_MAC_DOWNLOAD_URL", "https://dl.example/SAKHA.dmg")
    app = create_app()
    srv = make_server("127.0.0.1", 0, app, threaded=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    r = requests.post(f"{base}/api/auth/signup", json={"username": "alice", "password": "correct horse 9!", "email": "a@example.com"}, timeout=10)
    assert r.status_code in (200, 201), r.text
    yield base
    srv.shutdown()


def _ctl(tmp_path):
    return desktop_app.DesktopController(config_path=tmp_path / "cfg" / "agent.json")


def test_sign_in_pairs_without_a_code_and_the_agent_comes_online(server, tmp_path):
    ctl = _ctl(tmp_path)
    ctl.sign_in(server, "alice", "correct horse 9!", consent=True)
    assert ctl.is_paired() and ctl.server() == server
    # the stored token works for the agent endpoints
    from jarvis import desktop_agent
    cfg = ctl._cfg()
    agent = desktop_agent.Agent(cfg["server"], cfg["token"])
    assert agent.poll(wait=0.1) is None                       # authenticated, nothing queued
    login = requests.post(f"{server}/api/auth/login", json={"username": "alice", "password": "correct horse 9!"}, timeout=10).json()
    st = requests.get(f"{server}/api/desktop/status", headers={"Authorization": f"Bearer {login['access_token']}"}, timeout=10).json()
    assert st["online"] is True and st["consented"] is True
    assert st["downloads"]["mac"] == "https://dl.example/SAKHA.dmg"
    assert st["consent_text"] == CONSENT_TEXT


def test_sign_in_requires_consent_and_valid_credentials(server, tmp_path):
    ctl = _ctl(tmp_path)
    with pytest.raises(desktop_app.AppError, match="accept"):
        ctl.sign_in(server, "alice", "correct horse 9!", consent=False)
    with pytest.raises(desktop_app.AppError, match="(invalid|credentials)"):
        ctl.sign_in(server, "alice", "wrong", consent=True)
    assert not ctl.is_paired()


def test_server_refuses_pairing_without_consent(server):
    login = requests.post(f"{server}/api/auth/login", json={"username": "alice", "password": "correct horse 9!"}, timeout=10).json()
    h = {"Authorization": f"Bearer {login['access_token']}"}
    r = requests.post(f"{server}/api/desktop/pair-code", headers=h, timeout=10)
    assert r.status_code == 403 and r.json()["consent_required"] is True
    r = requests.post(f"{server}/api/desktop/enroll", headers=h, json={}, timeout=10)
    assert r.status_code == 403
    assert requests.post(f"{server}/api/desktop/consent", headers=h, json={"accept": True}, timeout=10).ok
    assert requests.post(f"{server}/api/desktop/pair-code", headers=h, timeout=10).status_code == 200


def test_unreachable_server_gives_a_readable_error(tmp_path):
    with pytest.raises(desktop_app.AppError, match="Could not reach"):
        _ctl(tmp_path).sign_in("http://127.0.0.1:1", "a", "b", consent=True)


def test_sign_out_forgets_the_pairing(server, tmp_path, monkeypatch):
    monkeypatch.setattr(desktop_app.DesktopController, "set_autostart", lambda self, on: None)
    ctl = _ctl(tmp_path)
    ctl.sign_in(server, "alice", "correct horse 9!", consent=True)
    ctl.sign_out()
    assert not ctl.is_paired() and ctl.status == "signed_out"


def test_default_server_comes_from_the_bundled_file(tmp_path, monkeypatch):
    monkeypatch.delenv("SAKHA_DEFAULT_SERVER", raising=False)
    monkeypatch.setattr(desktop_app, "_bundled_defaults", lambda: {"server": "https://api.example.com/"})
    assert _ctl(tmp_path).default_server() == "https://api.example.com"


def test_launchd_plist_runs_the_app_in_the_background():
    plist = desktop_app._launchd_plist(["/Applications/SAKHA.app/Contents/MacOS/SAKHA", "--background"], "/log")
    assert "<string>--background</string>" in plist and "RunAtLoad" in plist


def test_selftest_prints_version(capsys):
    assert desktop_app.main(["--selftest"]) == 0
    assert "SAKHA desktop" in capsys.readouterr().out


# ── Windows helpers, with a fake user32 ─────────────────────────────────────
class FakeUser32:
    def __init__(self):
        self.calls = []
        self.iconic = True

    def GetForegroundWindow(self):
        return 4242

    def IsIconic(self, h):
        return self.iconic

    def ShowWindow(self, h, cmd):
        self.calls.append(("show", h, cmd))

    def keybd_event(self, *a):
        self.calls.append(("key", a[0], a[2]))

    def SetForegroundWindow(self, h):
        self.calls.append(("fg", h))
        return 1

    def MessageBoxW(self, hwnd, text, title, flags):
        self.calls.append(("box", title, flags))
        return 1  # OK

    def FindWindowW(self, cls, title):
        return 99

    def PostMessageW(self, h, msg, w, l):
        self.calls.append(("close", h, msg))


def test_windows_frontmost_and_activate_round_trip():
    u = FakeUser32()
    token = osc._win_frontmost(u)
    assert token == "win:4242"
    assert osc._win_activate(u, token) is True
    assert ("fg", 4242) in u.calls and ("show", 4242, 9) in u.calls
    assert osc._win_activate(u, "win:notanumber") is False


def test_windows_prompt_approve_and_cancel():
    u = FakeUser32()
    got = []
    p = osc.NativePrompt("send it?", got.append, timeout=5)
    assert p._start_windows(user32=u)
    time.sleep(0.3)
    assert got == [True]                                   # OK = approve
    assert any(c[0] == "box" and c[2] & 0x40000 for c in u.calls)   # topmost
    p2 = osc.NativePrompt("x", got.append, timeout=5)
    p2._start_windows(user32=FakeUser32())
    p2.cancel()
    assert p2._cancelled
