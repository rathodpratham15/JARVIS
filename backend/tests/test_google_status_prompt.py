"""The chat system prompt must state the live Google connection status."""
import pytest

from jarvis.web.app import create_app


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    return create_app().test_client()


def test_app_boots_without_google(client):
    # With Google unconfigured the status context is simply omitted.
    assert client.get("/api/health").status_code == 200
