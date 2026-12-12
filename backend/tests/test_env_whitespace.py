import os

from jarvis.web.app import _strip_env_whitespace


def test_leading_space_in_path_is_trimmed(monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_DB", " /app/data/auth.db")
    monkeypatch.setenv("JARVIS_CLEAN_VAR", "ok")
    fixed = _strip_env_whitespace()
    assert os.environ["JARVIS_AUTH_DB"] == "/app/data/auth.db"
    assert "JARVIS_AUTH_DB" in fixed
    assert "JARVIS_CLEAN_VAR" not in fixed


def test_trailing_whitespace_and_newline_trimmed(monkeypatch):
    monkeypatch.setenv("INSIGHTFACE_HOME", "/app/data/.insightface \n")
    _strip_env_whitespace()
    assert os.environ["INSIGHTFACE_HOME"] == "/app/data/.insightface"
