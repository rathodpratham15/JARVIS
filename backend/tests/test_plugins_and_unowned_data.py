import sqlite3

import pytest

from jarvis.core.reminders import RemindersStore
from jarvis.dashboard.notes import NotesStore
from jarvis.plugins.base import BasePlugin, PluginManifest
from jarvis.plugins.manager import PluginManager


def _mgr(tmp_path, plugin):
    m = PluginManager(plugins_dir=tmp_path / "none", state_path=tmp_path / "state.json")
    m.plugins[plugin.get_manifest().name] = plugin
    return m


def _plugin(name, run_fn):
    cls = type("P", (BasePlugin,), {
        "get_manifest": lambda self: PluginManifest(name=name, keywords=["ping"]),
        "run": run_fn,
    })
    return cls()


def test_plugin_with_kwargs_receives_the_user(tmp_path):
    seen = {}
    p = _plugin("kw", lambda self, query, **kw: seen.update(kw) or "ok")
    assert _mgr(tmp_path, p).dispatch("ping", user_id="u1") == "ok"
    assert seen == {"user_id": "u1"}


def test_plugin_with_explicit_user_id_param(tmp_path):
    p = _plugin("explicit", lambda self, query, user_id=None: f"hi {user_id}")
    assert _mgr(tmp_path, p).dispatch("ping", user_id="u2") == "hi u2"


def test_legacy_plugin_without_user_param_still_works(tmp_path):
    p = _plugin("legacy", lambda self, query: "legacy ok")
    assert _mgr(tmp_path, p).dispatch("ping", user_id="u3") == "legacy ok"


def test_stores_report_and_assign_unowned_rows(tmp_path):
    notes = NotesStore(db_path=tmp_path / "n.db")
    rem = RemindersStore(db_path=tmp_path / "r.db")
    notes.add(content="orphan note", user_id=None)
    notes.add(content="orphan memory", user_id=None, kind="memory")
    notes.add(content="mine already", user_id="u1")
    rem.add("orphan reminder", user_id=None)
    rem.add("owned reminder", user_id="u2")
    assert notes.count_unowned() == 2 and rem.count_unowned() == 1
    assert notes.assign_unowned("u9") == 2 and rem.assign_unowned("u9") == 1
    assert notes.count_unowned() == 0 and rem.count_unowned() == 0
    assert len(notes.list(user_id="u9")) == 2
    assert len(notes.list(user_id="u1")) == 1 and len(rem.list_pending(user_id="u2")) == 1  # untouched


@pytest.fixture
def authed_app(tmp_path, monkeypatch):
    for k, v in {
        "JARVIS_AUTH_ENABLED": "true", "JARVIS_AUTH_DB": str(tmp_path / "auth.db"),
        "JARVIS_AUTH_SECRET": "s" * 40, "JARVIS_NOTES_DB": str(tmp_path / "n.db"),
        "JARVIS_REMINDERS_DB": str(tmp_path / "r.db"),
    }.items():
        monkeypatch.setenv(k, v)
    from jarvis.web.app import create_app
    app = create_app()
    return app.test_client(), tmp_path


def _signup(client, name):
    r = client.post("/api/auth/signup", json={"username": name, "password": "secret1", "email": f"{name}@x.com"})
    return {"Authorization": f"Bearer {r.get_json()['access_token']}"}, r.get_json()["user"]["id"]


def test_admin_can_list_and_adopt_unowned_data(authed_app):
    client, tmp = authed_app
    NotesStore(db_path=tmp / "n.db").add(content="orphan", user_id=None)
    RemindersStore(db_path=tmp / "r.db").add("orphan reminder", user_id=None)
    headers, uid = _signup(client, "boss")
    c = sqlite3.connect(tmp / "auth.db")
    c.execute("UPDATE users SET role='admin' WHERE id=?", (uid,))
    c.commit()
    assert client.get("/api/admin/unowned-data", headers=headers).get_json() == {"notes": 1, "reminders": 1}
    out = client.post("/api/admin/unowned-data/assign", headers=headers).get_json()
    assert out["notes"] == 1 and out["reminders"] == 1
    assert client.get("/api/admin/unowned-data", headers=headers).get_json() == {"notes": 0, "reminders": 0}
    assert len(NotesStore(db_path=tmp / "n.db").list(user_id=uid)) == 1


def test_regular_user_cannot_touch_unowned_data(authed_app):
    client, _ = authed_app
    headers, _uid = _signup(client, "pleb")
    assert client.get("/api/admin/unowned-data", headers=headers).status_code == 403
    assert client.post("/api/admin/unowned-data/assign", headers=headers).status_code == 403
    assert client.get("/api/admin/unowned-data").status_code == 401


def test_endpoint_explains_itself_when_accounts_are_off(monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    from jarvis.web.app import create_app
    assert create_app().test_client().get("/api/admin/unowned-data").status_code == 400
