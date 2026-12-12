import pytest

from jarvis.web.app import create_app


def test_diagnose_without_google_configured(monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    body = create_app().test_client().get("/api/google/diagnose").get_json()
    assert body["ok"] is False
    assert body["steps"] and not body["steps"][0]["ok"]
    assert "token" not in str(body).lower().replace("token stored", "")
