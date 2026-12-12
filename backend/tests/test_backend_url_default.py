import urllib.parse as up

import pytest

from jarvis.web.app import create_app


@pytest.fixture()
def authed_client(tmp_path, monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "true")
    monkeypatch.setenv("JARVIS_AUTH_DB", str(tmp_path / "auth.db"))
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "cid.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "secret")
    monkeypatch.delenv("BACKEND_URL", raising=False)
    client = create_app().test_client()
    r = client.post("/api/auth/signup", json={"username": "tester", "email": "t@example.com", "password": "Passw0rd!long"})
    assert r.status_code in (200, 201), r.get_json()
    token = r.get_json()["access_token"]
    return client, {"Authorization": f"Bearer {token}"}


def test_google_connect_uses_absolute_redirect_when_backend_url_unset(authed_client):
    client, headers = authed_client
    r = client.get("/api/google/connect", headers=headers)
    assert r.status_code == 200, r.get_json()
    q = dict(up.parse_qsl(up.urlparse(r.get_json()["url"]).query))
    assert q["redirect_uri"] == "http://localhost:5050/api/google/callback"
