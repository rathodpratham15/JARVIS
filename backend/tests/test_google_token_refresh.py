from datetime import datetime, timedelta, timezone

import pytest
from google.oauth2.credentials import Credentials

from jarvis.services.google.token_store import GoogleTokenStore, _parse_expiry


@pytest.fixture()
def store(tmp_path):
    return GoogleTokenStore(str(tmp_path / "auth.db"))


@pytest.fixture()
def refresh_calls(monkeypatch):
    calls = []

    def fake_refresh(self, request):
        calls.append(1)
        self.token = "fresh-token"
        self.expiry = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=1)

    monkeypatch.setattr(Credentials, "refresh", fake_refresh)
    return calls


def _iso(delta):
    return (datetime.now(timezone.utc).replace(tzinfo=None) + delta).isoformat()


def test_expired_access_token_is_refreshed(store, refresh_calls):
    store.save("u1", "old", "refresh", _iso(timedelta(minutes=-30)), ["calendar"])
    creds = store.get_credentials("u1", "cid", "secret")
    assert refresh_calls and creds.token == "fresh-token"


def test_valid_access_token_is_not_refreshed(store, refresh_calls):
    store.save("u1", "good", "refresh", _iso(timedelta(minutes=45)), ["calendar"])
    creds = store.get_credentials("u1", "cid", "secret")
    assert not refresh_calls and creds.token == "good"


def test_unknown_expiry_forces_a_refresh(store, refresh_calls):
    store.save("u1", "old", "refresh", None, ["calendar"])
    store.get_credentials("u1", "cid", "secret")
    assert refresh_calls


def test_failed_refresh_reports_disconnected(store, monkeypatch):
    def boom(self, request):
        raise RuntimeError("invalid_grant")
    monkeypatch.setattr(Credentials, "refresh", boom)
    store.save("u1", "old", "refresh", _iso(timedelta(minutes=-30)), ["calendar"])
    assert store.get_credentials("u1", "cid", "secret") is None


def test_parse_expiry_handles_aware_and_garbage():
    assert _parse_expiry("2026-12-11T10:00:00+00:00") == datetime(2026, 12, 11, 10, 0)
    assert _parse_expiry("2026-12-11T05:00:00-05:00") == datetime(2026, 12, 11, 10, 0)
    assert _parse_expiry("nonsense") is None and _parse_expiry(None) is None


def test_unreadable_tokens_report_disconnected_with_a_reason(tmp_path, monkeypatch):
    from cryptography.fernet import Fernet

    monkeypatch.setenv("JARVIS_ENCRYPTION_KEY", Fernet.generate_key().decode())
    store = GoogleTokenStore(str(tmp_path / "auth.db"))
    store.save("u1", "access", "refresh", _iso(timedelta(minutes=30)), ["calendar"])
    assert store.get_credentials("u1", "cid", "secret") is not None

    # a redeploy regenerates the key -> the stored secrets can no longer be read
    monkeypatch.setenv("JARVIS_ENCRYPTION_KEY", Fernet.generate_key().decode())
    assert store.get_credentials("u1", "cid", "secret") is None
    assert "decrypt" in store.last_refresh_error["u1"].lower()
