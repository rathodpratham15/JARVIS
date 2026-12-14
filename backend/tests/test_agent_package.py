import io
import zipfile

from jarvis import desktop_agent
from jarvis.core.agent_package import build_zip, install_script


def test_zip_is_small_and_has_only_the_agent():
    names = zipfile.ZipFile(io.BytesIO(build_zip())).namelist()
    assert sorted(names) == sorted([
        "jarvis/__init__.py", "jarvis/services/__init__.py",
        "jarvis/services/os_control.py", "jarvis/desktop_agent.py"])


def test_install_script_bakes_in_server_and_pairs():
    s = install_script("https://api.example.com/")
    assert 'SERVER="https://api.example.com"' in s       # trailing slash removed
    assert "agent/package" in s and 'pair "$CODE"' in s and "install-service" in s
    assert s.startswith("#!/bin/sh")


def test_launchd_plist_runs_the_agent_at_login():
    plist = desktop_agent._launchd_plist("/py", "/app", "/log")
    assert "<string>jarvis.desktop_agent</string>" in plist and "RunAtLoad" in plist and "/app" in plist


def test_server_serves_package_and_script(monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "true")           # these must stay reachable without a login
    monkeypatch.setenv("BACKEND_URL", "https://api.example.com")
    from jarvis.web.app import create_app
    c = create_app().test_client()
    assert c.get("/api/desktop/agent/package").status_code == 200
    r = c.get("/api/desktop/agent/install.sh")
    assert r.status_code == 200 and b'SERVER="https://api.example.com"' in r.data
    assert c.get("/api/desktop/status").status_code == 401        # user endpoints still need login


def test_downloads_endpoint_is_public_and_reads_env(monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "true")
    monkeypatch.setenv("SAKHA_MAC_DOWNLOAD_URL", " https://dl.example/SAKHA.dmg ")
    monkeypatch.delenv("SAKHA_WINDOWS_DOWNLOAD_URL", raising=False)
    from jarvis.web.app import create_app
    r = create_app().test_client().get("/api/desktop/agent/downloads")   # no login
    assert r.status_code == 200
    assert r.get_json() == {"mac": "https://dl.example/SAKHA.dmg", "windows": ""}
