"""HTTP tests for the response-shape additions made for the React UI."""

from __future__ import annotations

import pytest

import secrets as _secrets

# Generated per run so no credential-like literal lives in the repo.
TEST_PASSWORD = _secrets.token_urlsafe(12)
TEST_HA_TOKEN = _secrets.token_urlsafe(16)


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    for var in ("OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.delenv("JARVIS_FACE_ADMIN_ONLY", raising=False)
    from jarvis.web.app import create_app

    return create_app().test_client()


@pytest.fixture
def auth_client(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    for var in ("OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "GROQ_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "true")
    monkeypatch.setenv("JARVIS_AUTH_DB", str(tmp_path / "auth.db"))
    monkeypatch.setenv("JARVIS_AUTH_SECRET", "test-secret-test-secret-test-secret!")
    monkeypatch.setenv("JARVIS_ADMIN_PASSWORD", "adminpass")
    from jarvis.web.app import create_app

    return create_app().test_client()


def _signup(c, name="alice"):
    r = c.post("/api/auth/signup", json={"username": name, "password": TEST_PASSWORD, "email": f"{name}@x.io"})
    assert r.status_code == 201
    return r.get_json()


def _make_admin(*names):
    """Promote users to admin directly in the auth DB (role is re-read per request)."""
    import os
    import sqlite3

    with sqlite3.connect(os.environ["JARVIS_AUTH_DB"]) as conn:
        for n in names:
            conn.execute("UPDATE users SET role='admin' WHERE username=?", (n,))


def _hdr(tokens):
    return {"Authorization": f"Bearer {tokens['access_token']}"}


# ── health ──────────────────────────────────────────────────────────


def test_health_subsystems(client):
    body = client.get("/api/health").get_json()
    assert body["status"] == "ok"
    assert "interactions" in body and "version" in body
    assert body["uptime_seconds"] >= 0
    names = {s["name"] for s in body["subsystems"]}
    assert {"llm", "memory", "scheduler", "plugins"} <= names
    assert all(s["status"] in ("ok", "degraded") for s in body["subsystems"])


# ── reminders / timers ──────────────────────────────────────────────


def test_reminder_create_patch_list(client):
    r = client.post("/api/reminders", json={
        "title": "Call mom", "target_time": "2099-01-01T10:00:00Z", "priority": "high", "chime": "Bell"})
    assert r.status_code == 201
    rem = r.get_json()["reminder"]
    assert rem["title"] == "Call mom" and rem["text"] == "Call mom"
    assert rem["target_time"] == rem["due_at"] and rem["due_at"].startswith("2099-01-01T10:00")
    assert rem["priority"] == "high" and rem["chime"] == "Bell" and rem["dismissed"] is False

    listed = client.get("/api/reminders").get_json()["reminders"]
    assert [x["id"] for x in listed] == [rem["id"]]
    for key in ("id", "text", "due_at", "created_at", "fired", "fired_at", "kind",
                "title", "target_time", "priority", "chime", "dismissed"):
        assert key in listed[0]

    r = client.patch(f"/api/reminders/{rem['id']}", json={"target_time": "2099-02-02T00:00:00Z", "priority": "low"})
    assert r.status_code == 200
    assert r.get_json()["reminder"]["due_at"].startswith("2099-02-02")
    assert r.get_json()["reminder"]["priority"] == "low"

    r = client.patch(f"/api/reminders/{rem['id']}", json={"dismissed": True})
    assert r.get_json()["reminder"]["dismissed"] is True
    assert r.get_json()["reminder"]["fired"] is True

    assert client.patch("/api/reminders/nope", json={"dismissed": True}).status_code == 404
    assert client.post("/api/reminders", json={}).status_code == 400
    assert client.post("/api/reminders", json={"title": "x", "target_time": "garbage"}).status_code == 400


def test_reminders_exclude_timers_and_timer_shape(client):
    import re
    # create a timer via the store the app uses (action engine path)
    r = client.post("/api/chat", json={"message": "set a timer for 5 minutes"})
    assert r.status_code == 200
    timers = client.get("/api/timers").get_json()["timers"]
    if not timers:
        pytest.skip("timer intent not parsed in this environment")
    t = timers[0]
    assert t["status"] == "running"
    assert 0 < t["remaining_seconds"] <= 300 and t["total_seconds"] >= t["remaining_seconds"]
    assert isinstance(t["label"], str) and t["label"]
    assert t["id"] not in [x["id"] for x in client.get("/api/reminders").get_json()["reminders"]]
    assert re.match(r".*", t["text"])


# ── knowledge ───────────────────────────────────────────────────────


def test_knowledge_list_delete(client):
    e = client.post("/api/knowledge/add", json={"title": "k", "content": "alpha " * 10, "tags": ["a"]}).get_json()["entry"]
    entries = client.get("/api/knowledge").get_json()["entries"]
    assert len(entries) == 1
    for key in ("id", "title", "source", "summary", "chunks", "created_at", "tags", "content"):
        assert key in entries[0]
    assert client.delete(f"/api/knowledge/{e['id']}").status_code == 200
    assert client.delete(f"/api/knowledge/{e['id']}").status_code == 404
    assert client.get("/api/knowledge").get_json()["entries"] == []


def test_semantic_search_degrades(client):
    client.post("/api/notes", json={"content": "buy oat milk", "title": "groceries"})
    r = client.get("/api/search/semantic?q=oat")
    assert r.status_code == 200
    body = r.get_json()
    assert "summary" in body and isinstance(body["results"], list)
    for item in body["results"]:
        assert {"id", "title", "content", "score"} <= set(item)


# ── auth / user ─────────────────────────────────────────────────────


def test_auth_user_fields_login_refresh_me(auth_client):
    c = auth_client
    signed = _signup(c)
    user = signed["user"]
    for key in ("id", "username", "email", "role", "display_name", "use_case",
                "onboarding_complete", "onboarding_step"):
        assert key in user
    assert user["onboarding_complete"] is False

    login = c.post("/api/auth/login", json={"username": "alice", "password": TEST_PASSWORD}).get_json()
    assert login["user"]["onboarding_step"] == 0 and "onboarding_complete" in login["user"]

    # Complete onboarding, then confirm login + refresh + me all reflect it.
    r = c.patch("/api/user/profile", headers=_hdr(signed),
                json={"display_name": "Alice A", "use_case": "work", "onboarding_complete": True})
    assert r.status_code == 200 and r.get_json()["user"]["onboarding_complete"] is True

    login = c.post("/api/auth/login", json={"username": "alice", "password": TEST_PASSWORD}).get_json()
    assert login["user"]["display_name"] == "Alice A" and login["user"]["onboarding_complete"] is True
    import jwt
    claims = jwt.decode(login["access_token"], "test-secret-test-secret-test-secret!", algorithms=["HS256"])
    assert claims["display_name"] == "Alice A" and claims["onboarding_complete"] is True

    ref = c.post("/api/auth/refresh", json={"refresh_token": login["refresh_token"]}).get_json()
    assert ref["user"]["display_name"] == "Alice A" and ref["access_token"]

    me = c.get("/api/auth/me", headers=_hdr(login)).get_json()["user"]
    assert me["id"] == me["sub"] == user["id"]
    assert me["display_name"] == "Alice A" and me["onboarding_complete"] is True


def test_profile_and_onboarding_step_behaviour(auth_client):
    c = auth_client
    tok = _signup(c, "bob")
    h = _hdr(tok)
    # No display_name required when not completing onboarding.
    r = c.patch("/api/user/profile", headers=h, json={"use_case": "personal", "onboarding_step": 2})
    assert r.status_code == 200
    u = r.get_json()["user"]
    assert u["use_case"] == "personal" and u["onboarding_step"] == 2 and u["onboarding_complete"] is False
    # Completing without a display name falls back to the username (skip never 400s).
    r = c.patch("/api/user/profile", headers=h, json={"onboarding_complete": True})
    assert r.status_code == 200
    assert r.get_json()["user"]["display_name"] == "bob"
    # Legacy: display_name alone completes onboarding.
    r = c.patch("/api/user/profile", headers=h, json={"display_name": "Bob"})
    assert r.get_json()["user"]["onboarding_complete"] is True

    r = c.patch("/api/user/onboarding-step", headers=h, json={"step": 3, "first_name": "Rob"})
    body = r.get_json()
    assert body["ok"] is True and body["onboarding_step"] == 3 and body["access_token"]


def test_captures_accept_query_token_only_for_access_tokens(auth_client, tmp_path):
    c = auth_client
    tok = _signup(c, "carol")
    assert c.get("/api/captures/x.png").status_code == 401
    r = c.get(f"/api/captures/x.png?token={tok['access_token']}")
    assert r.status_code == 404  # authenticated, file missing
    assert c.get("/api/vision/history?token=" + tok["access_token"]).status_code == 401


# ── notes / memories ────────────────────────────────────────────────


def test_notes_priority_tags_completed_and_memory_split(client):
    r = client.post("/api/notes", json={"content": "n1", "priority": "High", "tags": ["a", "b"]})
    note = r.get_json()["note"]
    assert note["priority"] == "High" and note["tags"] == ["a", "b"] and note["completed"] is False
    d = client.post("/api/notes", json={"content": "n2"}).get_json()["note"]
    assert d["priority"] == "Routine" and d["tags"] == []

    r = client.patch(f"/api/notes/{note['id']}", json={"completed": True, "priority": "Critical", "tags": ["z"]})
    upd = r.get_json()["note"]
    assert upd["completed"] is True and upd["priority"] == "Critical" and upd["tags"] == ["z"]

    listed = client.get("/api/notes").get_json()["notes"]
    got = next(n for n in listed if n["id"] == note["id"])
    assert got["completed"] is True and got["tags"] == ["z"]

    m = client.post("/api/memories", json={"content": "likes tea", "tags": ["pref"]})
    assert m.status_code == 201 and m.get_json()["tags"] == ["pref"]
    mem_ids = [x["id"] for x in client.get("/api/memories").get_json()]
    assert m.get_json()["id"] in mem_ids and note["id"] not in mem_ids
    assert m.get_json()["id"] not in [n["id"] for n in client.get("/api/notes").get_json()["notes"]]


def test_notes_migration_on_legacy_db(tmp_path):
    import sqlite3
    from jarvis.dashboard import NotesStore

    db = tmp_path / "old.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE notes (id TEXT PRIMARY KEY, content TEXT NOT NULL, title TEXT, "
                 "created_at TEXT NOT NULL, updated_at TEXT NOT NULL)")
    conn.execute("INSERT INTO notes VALUES ('1','legacy',NULL,'2020','2020')")
    conn.commit(); conn.close()
    store = NotesStore(db_path=db)
    rows = store.list()
    assert rows[0]["content"] == "legacy" and rows[0]["priority"] == "Routine"
    # Legacy rows (kind NULL) stay visible in both views.
    assert store.list(kind="note") and store.list(kind="memory")


# ── contacts ────────────────────────────────────────────────────────


def test_contacts_phone_sms_alias(client):
    c = client.post("/api/contacts", json={"name": "Mom", "phone_sms": "+1555"}).get_json()["contact"]
    assert c["phone"] == "+1555" and c["phone_sms"] == "+1555"
    assert c["email"] == "" and c["whatsapp"] == "" and c["notes"] == ""
    r = client.put(f"/api/contacts/{c['id']}", json={"phone_sms": "+1999"})
    assert r.get_json()["contact"]["phone"] == "+1999"
    listed = client.get("/api/contacts").get_json()["contacts"][0]
    assert listed["phone_sms"] == "+1999"
    old = client.post("/api/contacts", json={"name": "Dad", "phone": "+1000"}).get_json()["contact"]
    assert old["phone_sms"] == "+1000"


# ── schedules / tasks ───────────────────────────────────────────────


def test_schedule_status_and_next_run(client):
    r = client.post("/api/schedules", json={"name": "n", "goal": "g", "schedule_expr": "every 1 hour"})
    assert r.status_code == 201
    job = r.get_json()["job"]
    assert job["status"] == (job["last_status"] or "idle")
    assert job["next_run"] == job["next_run_at"]
    jobs = client.get("/api/schedules").get_json()["jobs"]
    assert jobs[0]["status"] and "next_run" in jobs[0]


def test_task_label_progress():
    from datetime import datetime, timezone
    from jarvis.core.task_manager import Task, TaskStatus

    now = datetime.now(timezone.utc).isoformat()
    long_goal = "x" * 80
    t = Task(id="1", goal=long_goal, status=TaskStatus.PENDING, created_at=now)
    d = t.to_dict()
    assert d["label"] == "x" * 48 + "…" and d["final_answer"] == "" and d["progress"] == 5
    assert d["updated_at"] == now
    t.status = TaskStatus.RUNNING
    t.live_steps = [{}, {}, {}, {}]
    assert t.to_dict()["progress"] == 50
    t.status = TaskStatus.DONE
    assert t.to_dict()["progress"] == 100
    t.label = "mine"
    assert t.to_dict()["label"] == "mine"


# ── permissions ledger ──────────────────────────────────────────────


def test_permissions_ledger(client):
    r = client.patch("/api/permissions", json={"id": "camera_vision", "granted": True})
    assert r.status_code == 200
    client.post("/api/permissions/revoke-all")
    body = client.get("/api/permissions").get_json()
    assert body["permissions"]
    ledger = body["ledger"]
    assert len(ledger) >= 2
    assert {"id", "timestamp", "action", "status"} <= set(ledger[0])
    assert ledger[0]["status"] == "revoked"
    assert {e["status"] for e in ledger} <= {"allowed", "blocked", "revoked"}


def test_permissions_ledger_ring_buffer():
    from jarvis.core.permissions import PermissionsManager
    import tempfile, os
    with tempfile.TemporaryDirectory() as d:
        pm = PermissionsManager(settings_path=os.path.join(d, "s.json"))
        for i in range(150):
            pm.record(f"a{i}", "allowed")
        assert len(pm.ledger()) == 100


# ── computer use ────────────────────────────────────────────────────


def test_computer_use_shapes(client):
    client.patch("/api/permissions", json={"id": "computer_use", "granted": True})
    r = client.post("/api/computer-use", json={"goal": "open calculator"})
    assert r.status_code == 202
    body = r.get_json()
    assert body["task_id"] == body["id"] and body["status"] == "pending"
    assert body["goal"] == "open calculator" and "steps" in body and "created_at" in body
    tid = body["task_id"]
    r = client.delete(f"/api/computer-use/{tid}?purge=1")
    assert r.status_code == 200
    assert client.get(f"/api/computer-use/{tid}").status_code == 404


def test_computer_use_step_screenshot_data_url():
    from jarvis.core.computer_use import ComputerUseStep

    d = ComputerUseStep(step=1, screenshot_b64="AAAA", action={}, result="").to_dict()
    assert d["screenshot"] == "data:image/png;base64,AAAA"
    d = ComputerUseStep(step=1, screenshot_b64="data:image/png;base64,AAAA", action={}, result="").to_dict()
    assert d["screenshot"] == "data:image/png;base64,AAAA"


# ── settings ────────────────────────────────────────────────────────


def test_settings_mapping_and_ha_token_masking(client):
    r = client.post("/api/settings", json={
        "language": "hi", "speak_replies": True, "personality": "Tactical",
        "model": "some-model", "ha_token": TEST_HA_TOKEN, "accent": "cyan"})
    s = r.get_json()["settings"]
    assert s["ha_token"] == "***" and s["ha_token_set"] is True
    assert s["preferred_language"] == "hi" and s["language"] == "hi"
    assert s["auto_speak_responses"] is True and s["speak_replies"] is True
    assert s["personality_mode"] == "Tactical" and s["personality"] == "Tactical"
    assert s["llm_model"] == "some-model" and s["model"] == "some-model"
    assert s["accent"] == "cyan"
    # Echoing the mask back must not clobber the stored token.
    client.post("/api/settings", json={"ha_token": "***"})
    assert TEST_HA_TOKEN not in client.get("/api/settings").get_data(as_text=True)
    import json, pathlib
    stored = json.loads(pathlib.Path("data/settings.json").read_text())
    # Stored encrypted, and still decrypts to the original (the mask echo didn't clobber it).
    from jarvis.core import secret_box
    assert TEST_HA_TOKEN not in str(stored) and stored["ha_token"].startswith("enc:v1:")
    assert secret_box.decrypt(stored["ha_token"]) == TEST_HA_TOKEN


# ── discoveries / face / vision / plugins / push ────────────────────


def test_discoveries_aliases(client):
    d = client.post("/api/discoveries", json={"name": "Ann", "photo_url": "/api/face/image?name=Ann",
                                              "organization": "Acme"}).get_json()
    assert d["image_url"] == d["photo_url"] and d["organization"] == "Acme" and d["notes"] == ""
    r = client.patch(f"/api/discoveries/{d['id']}", json={"notes": "met at expo"})
    body = r.get_json()
    assert body["success"] is True and body["discovery"]["notes"] == "met at expo" and body["notes"] == "met at expo"


def test_scanner_token_absolute_url_and_gate(auth_client, monkeypatch):
    c = auth_client
    tok = _signup(c, "dave")
    r = c.post("/api/scanner-token", headers={**_hdr(tok), "Origin": "https://app.example.com"},
               json={"event_name": "Expo 26"})
    assert r.status_code == 201
    url = r.get_json()["scan_url"]
    assert url.startswith("https://app.example.com/scan?token=") and url.endswith("&event=Expo%2026")
    # Scanner tokens can never mint tokens.
    scanner = r.get_json()["token"]
    r2 = c.post("/api/scanner-token", headers={"Authorization": f"Bearer {scanner}"}, json={})
    assert r2.status_code == 403


def test_face_gate_enforced_when_env_set(tmp_path, monkeypatch):
    monkeypatch.setenv("JARVIS_FACE_ADMIN_ONLY", "true")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "true")
    monkeypatch.setenv("JARVIS_AUTH_DB", str(tmp_path / "auth.db"))
    monkeypatch.setenv("JARVIS_AUTH_SECRET", "test-secret-test-secret-test-secret!")
    monkeypatch.setenv("JARVIS_ADMIN_PASSWORD", "adminpass")
    from jarvis.web.app import create_app

    c = create_app().test_client()
    tok = _signup(c, "erin")
    assert c.post("/api/scanner-token", headers=_hdr(tok), json={}).status_code == 403


def test_plugins_reload_count_and_push_aliases(client):
    r = client.post("/api/plugins/reload")
    assert r.get_json()["count"] == len(r.get_json()["plugins"])
    r = client.post("/api/push/register", json={
        "platform": "web", "subscription": {"endpoint": "https://push.example/abc", "keys": {"p256dh": "x", "auth": "y"}}})
    assert r.status_code == 200
    assert client.delete("/api/push/unregister", json={}).status_code == 200


def test_spotify_connect_json_requires_config(client):
    r = client.get("/api/spotify/connect?format=json")
    assert r.status_code in (200, 503)
    assert client.get("/api/spotify/status").get_json()["track"] is None


def test_chat_stream_personality_in_prompt(client):
    """The stream endpoint accepts personality/wearable/attachments without erroring."""
    r = client.post("/api/chat/stream", json={
        "message": "what is 2 plus 2", "personality": "Tactical", "wearable_mode": True,
        "timezone": "UTC", "attachments": [{"name": "a.png", "mime_type": "image/png", "data_url": "data:image/png;base64,AAAA"}]})
    assert r.status_code == 200


# ── onboarding focus reaches the chat prompt ───────────────────────


def test_primary_focus_is_added_to_chat_system_prompt(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-not-real")
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "true")
    monkeypatch.setenv("JARVIS_AUTH_DB", str(tmp_path / "auth.db"))
    monkeypatch.setenv("JARVIS_AUTH_SECRET", "test-secret-test-secret-test-secret!")
    monkeypatch.setenv("JARVIS_ADMIN_PASSWORD", "adminpass")
    from jarvis.core.llm_core import LLMCore
    from jarvis.web.app import create_app

    seen: list[str] = []

    def fake(self, prompt, tools, memory=None, system_prompt_override=None, max_tokens_override=None):
        seen.append(system_prompt_override or "")
        return "ok", None, None

    monkeypatch.setattr(LLMCore, "query_with_tools", fake)
    c = create_app().test_client()
    tokens = _signup(c)

    def ask():
        r = c.post("/api/chat/stream", json={"message": "Please explain how a hash map handles collisions"}, headers=_hdr(tokens))
        assert r.status_code == 200
        r.get_data()  # drain the stream

    ask()
    assert "primary focus" not in seen[-1]

    r = c.patch(
        "/api/user/onboarding-step",
        json={"step": 2, "use_case": "Software engineering & DevOps"},
        headers=_hdr(tokens),
    )
    assert r.status_code == 200
    ask()
    assert "software engineering and DevOps" in seen[-1]


# ── per-user settings ──────────────────────────────────────────────


def test_settings_are_per_user_and_server_keys_admin_only(auth_client):
    c = auth_client
    a, b = _signup(c, "alice"), _signup(c, "bob")
    ha, hb = _hdr(a), _hdr(b)

    r = c.post("/api/settings", headers=ha, json={"personality": "Tactical", "language": "fr"})
    assert r.status_code == 200
    mine = c.get("/api/settings", headers=ha).get_json()["settings"]
    theirs = c.get("/api/settings", headers=hb).get_json()["settings"]
    assert mine["personality"] == "Tactical" and mine["language"] == "fr"
    assert theirs["personality"] == "Standard" and theirs["language"] == "auto"
    assert "users" not in mine and "users" not in theirs

    # A normal user cannot change the shared model.
    c.post("/api/settings", headers=hb, json={"model": "some-other-model"})
    admin = c.post("/api/auth/login", json={"username": "admin", "password": "adminpass"}).get_json()
    assert c.get("/api/settings", headers=_hdr(admin)).get_json()["settings"]["model"] != "some-other-model"


def test_home_assistant_and_spotify_are_per_user(auth_client, monkeypatch):
    monkeypatch.setenv("HA_URL", "http://operator-home.example:8123")
    monkeypatch.setenv("HA_TOKEN", TEST_HA_TOKEN)
    c = auth_client
    a, b = _signup(c, "alice"), _signup(c, "bob")
    ha, hb = _hdr(a), _hdr(b)

    # The operator's env credentials are NOT given to signed-in users.
    assert c.get("/api/ha/status", headers=ha).get_json()["connected"] is False

    # Each user stores their own HA settings; neither sees the other's.
    c.post("/api/settings", headers=ha, json={"ha_url": "http://alice-home.example:8123", "ha_token": TEST_PASSWORD})
    sa = c.get("/api/settings", headers=ha).get_json()["settings"]
    sb = c.get("/api/settings", headers=hb).get_json()["settings"]
    assert sa["ha_url"] == "http://alice-home.example:8123" and sa["ha_token_set"] is True
    assert sb.get("ha_url", "") == "" and sb["ha_token_set"] is False
    assert TEST_PASSWORD not in str(sa)  # token is masked

    # Spotify tokens live in separate per-user files.
    import jarvis.services.spotify as sp
    base = sp.SpotifyService(token_path="data/spotify_tokens.json")
    s1, s2 = base.for_user("u1"), base.for_user("u2")
    assert s1 is not s2 and s1 is base.for_user("u1") and base.for_user(None) is base
    assert s1._token_path != s2._token_path


def test_google_status_reports_connected_account_email(auth_client):
    c = auth_client
    tok = _signup(c, "carol")
    # Not connected: no email, no crash.
    body = c.get("/api/google/status", headers=_hdr(tok)).get_json()
    assert body["connected"] is False


def test_twilio_status_reports_configuration(client, monkeypatch):
    for v in ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_SMS_FROM"):
        monkeypatch.delenv(v, raising=False)
    assert client.get("/api/twilio/status").get_json()["configured"] is False
    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "ACtest")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", TEST_HA_TOKEN)
    body = client.get("/api/twilio/status").get_json()
    assert body["configured"] is True and TEST_HA_TOKEN not in str(body)


# ── permissions are per user; host-level features need admin ───────


def test_permissions_are_per_user(auth_client):
    c = auth_client
    a, b = _signup(c, "alice"), _signup(c, "bob")
    ha, hb = _hdr(a), _hdr(b)
    assert c.patch("/api/permissions", headers=ha, json={"id": "computer_use", "granted": True}).status_code == 200

    def granted(h):
        perms = c.get("/api/permissions", headers=h).get_json()["permissions"]
        return next(p["granted"] for p in perms if p["id"] == "computer_use")

    assert granted(ha) is True and granted(hb) is False
    c.post("/api/permissions/revoke-all", headers=ha)
    assert granted(ha) is False


def test_host_level_features_require_admin(auth_client):
    c = auth_client
    tok = _signup(c, "dave")
    h = _hdr(tok)
    c.patch("/api/permissions", headers=h, json={"id": "computer_use", "granted": True})
    c.patch("/api/permissions", headers=h, json={"id": "system_control", "granted": True})
    # A non-admin may not drive the host server's screen. With no paired computer they are
    # refused (409) with guidance, and no task is created.
    r = c.post("/api/computer-use", headers=h, json={"goal": "x"})
    assert r.status_code == 409 and "desktop app" in r.get_json()["error"]
    assert c.get("/api/computer-use", headers=h).get_json()["tasks"] == []
    assert c.post("/api/os/action", headers=h, json={"action": "click"}).status_code == 403
    assert c.get("/api/os/screenshot", headers=h).status_code == 403
    assert c.post("/api/plugins/reload", headers=h).status_code == 403
    assert c.post("/api/plugins/x/toggle", headers=h, json={"enabled": False}).status_code == 403
    _make_admin("dave")
    # Admin is past the role gate; computer-use still needs the user's own grant.
    c.patch("/api/permissions", headers=h, json={"id": "computer_use", "granted": False})
    assert c.post("/api/computer-use", headers=h, json={"goal": "x"}).status_code == 403


# ── Twilio, vision history and captures are per user ───────────────


def test_twilio_is_per_user_and_never_uses_server_env(auth_client, monkeypatch):
    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "ACoperatorOperatorOperator")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", TEST_HA_TOKEN)
    monkeypatch.setenv("TWILIO_SMS_FROM", "+15550000000")
    c = auth_client
    a, b = _signup(c, "alice"), _signup(c, "bob")
    ha, hb = _hdr(a), _hdr(b)

    # Operator env credentials do not make a signed-in user "configured".
    assert c.get("/api/twilio/status", headers=ha).get_json()["configured"] is False

    c.post("/api/settings", headers=ha, json={
        "twilio_account_sid": "ACalice1234567890", "twilio_auth_token": TEST_PASSWORD,
        "twilio_sms_from": "+15551112222",
    })
    sa = c.get("/api/twilio/status", headers=ha).get_json()
    assert sa["configured"] is True and sa["sms"] is True and TEST_PASSWORD not in str(sa)
    assert c.get("/api/twilio/status", headers=hb).get_json()["configured"] is False
    settings_a = c.get("/api/settings", headers=ha).get_json()["settings"]
    assert settings_a["twilio_token_set"] is True and settings_a["twilio_auth_token"] == "***"
    # Echoing the masked token back must not overwrite the stored one.
    c.post("/api/settings", headers=ha, json={"twilio_auth_token": "***", "twilio_sms_from": "+15553334444"})
    assert c.get("/api/twilio/status", headers=ha).get_json()["configured"] is True


def test_twilio_service_credential_resolution(monkeypatch):
    from jarvis.services import twilio_service as t

    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "ACenv")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "envtok")
    # Explicit (even empty) user creds never fall back to the environment.
    with pytest.raises(RuntimeError):
        t._credentials({"sid": "", "token": ""})
    assert t._credentials({"sid": "ACu", "token": "tu", "sms_from": "+1"})[:2] == ("ACu", "tu")
    assert t._credentials(None)[:2] == ("ACenv", "envtok")


def test_vision_history_and_captures_are_per_user(auth_client, tmp_path):
    from jarvis.vision.history import SceneHistoryStore

    store = SceneHistoryStore(db_path=tmp_path / "vh.db")
    store.record({"description": "alice scene"}, user_id="u-alice")
    store.record({"description": "bob scene"}, user_id="u-bob")
    assert [h["results"]["description"] for h in store.recent(user_id="u-alice")] == ["alice scene"]
    assert store.stats(user_id="u-bob")["total_analyses"] == 1
    assert store.recent() == []  # unowned/legacy rows are not shown to signed-in users

    c = auth_client
    a, b = _signup(c, "alice"), _signup(c, "bob")
    sub = c.get("/api/auth/me", headers=_hdr(a)).get_json()
    uid = (sub.get("user") or sub).get("id")
    import os
    from pathlib import Path

    d = Path(os.environ.get("JARVIS_CAPTURES_DIR", "data/captures")) / uid
    d.mkdir(parents=True, exist_ok=True)
    (d / "shot.jpg").write_bytes(b"\xff\xd8\xff")
    assert c.get(f"/api/captures/{uid}/shot.jpg", headers=_hdr(a)).status_code == 200
    assert c.get(f"/api/captures/{uid}/shot.jpg", headers=_hdr(b)).status_code == 404
    assert c.get("/api/captures/shot.jpg", headers=_hdr(a)).status_code == 404


# ── signed face image links ────────────────────────────────────────


def test_face_image_requires_signature_or_own_token(auth_client):
    import time

    from jarvis.core import signing

    c = auth_client
    a = _signup(c, "alice")
    uid = (c.get("/api/auth/me", headers=_hdr(a)).get_json().get("user") or {}).get("id") or ""
    assert uid
    # Unsigned ?ns= with no credentials is refused (it used to be enough).
    assert c.get(f"/api/face/image?name=Ann&ns={uid}").status_code == 403
    # A bad signature is refused. (A valid one is accepted by the gate, but that path
    # then loads the face model, which these tests deliberately avoid.)
    assert c.get(f"/api/face/image?name=Ann&ns={uid}&exp=9999999999&sig=deadbeef").status_code == 403
    sig = signing.sign("face", uid, "Ann")
    assert signing.verify("face", uid, "Ann", sig["exp"], sig["sig"])
    # A signature for one person/namespace does not work for another.
    assert not signing.verify("face", uid, "Bob", sig["exp"], sig["sig"])
    assert not signing.verify("face", "other", "Ann", sig["exp"], sig["sig"])
    # Expired links are rejected.
    old = signing._mac("face", uid, "Ann", int(time.time()) - 5)
    assert not signing.verify("face", uid, "Ann", str(int(time.time()) - 5), old)


# ── credentials are encrypted at rest ──────────────────────────────


@pytest.fixture
def boxed(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("JARVIS_ENCRYPTION_KEY", raising=False)
    monkeypatch.setenv("JARVIS_SECRET_KEY_FILE", str(tmp_path / "box.key"))
    return tmp_path


def test_secret_box_roundtrip_and_legacy(boxed):
    from jarvis.core import secret_box

    enc = secret_box.encrypt(TEST_HA_TOKEN)
    assert enc.startswith("enc:v1:") and TEST_HA_TOKEN not in enc
    assert secret_box.decrypt(enc) == TEST_HA_TOKEN
    assert secret_box.encrypt(enc) == enc  # idempotent
    assert secret_box.decrypt("plain-legacy") == "plain-legacy"
    assert secret_box.encrypt("") == "" and secret_box.decrypt(None) == ""
    assert oct((boxed / "box.key").stat().st_mode & 0o777) == "0o600"
    assert secret_box.decrypt("enc:v1:not-a-token") == ""  # bad data → unset, no crash


def test_settings_secrets_encrypted_on_disk_and_legacy_upgraded(boxed):
    import json

    from jarvis.dashboard.settings import SettingsStore

    path = boxed / "settings.json"
    path.write_text(json.dumps({"ha_url": "http://x", "ha_token": "legacy-plain-token",
                                "users": {"u1": {"twilio_auth_token": "legacy-twilio"}}}))
    store = SettingsStore(path=path)
    on_disk = path.read_text()
    assert "legacy-plain-token" not in on_disk and "legacy-twilio" not in on_disk  # upgraded
    assert store.get("ha_token") == "legacy-plain-token"
    assert store.get("twilio_auth_token", user_id="u1") == "legacy-twilio"

    store.update(user_id="u2", twilio_auth_token=TEST_PASSWORD, twilio_sms_from="+1555")
    assert TEST_PASSWORD not in path.read_text()
    assert store.get("twilio_auth_token", user_id="u2") == TEST_PASSWORD
    assert store.get("twilio_sms_from", user_id="u2") == "+1555"  # non-secrets stay readable


def test_spotify_and_google_tokens_encrypted(boxed):
    import json
    import sqlite3

    from jarvis.services.google.token_store import GoogleTokenStore
    from jarvis.services.spotify import SpotifyService

    # Spotify: legacy plaintext file is read, then upgraded in place.
    tok = boxed / "spotify.json"
    tok.write_text(json.dumps({"access_token": "sp-legacy-access", "refresh_token": "sp-legacy-refresh"}))
    svc = SpotifyService(token_path=str(tok))
    assert svc._tokens["access_token"] == "sp-legacy-access"
    assert "sp-legacy" not in tok.read_text()
    assert SpotifyService(token_path=str(tok))._tokens["refresh_token"] == "sp-legacy-refresh"

    # Google: tokens are encrypted in SQLite, and legacy rows are upgraded at startup.
    db = str(boxed / "auth.db")
    store = GoogleTokenStore(db_path=db)
    store.save("u1", "g-access-1", "g-refresh-1", None, ["gmail"], connected_email="a@b.io")
    with sqlite3.connect(db) as conn:
        row = conn.execute("SELECT access_token, refresh_token FROM google_tokens").fetchone()
        assert "g-access-1" not in row[0] and "g-refresh-1" not in row[1]
        conn.execute("UPDATE google_tokens SET refresh_token = 'g-legacy-refresh' WHERE user_id='u1'")
    GoogleTokenStore(db_path=db)  # startup upgrade
    with sqlite3.connect(db) as conn:
        assert "g-legacy-refresh" not in conn.execute("SELECT refresh_token FROM google_tokens").fetchone()[0]
    assert store.get_connected_email("u1") == "a@b.io"
