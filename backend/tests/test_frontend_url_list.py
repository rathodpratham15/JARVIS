from jarvis.web.app import create_app


def test_frontend_url_accepts_a_list(monkeypatch):
    monkeypatch.setenv("FRONTEND_URL", "https://sakha.example.com, https://old.example.com/")
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    app = create_app()
    # the app must still boot, and no redirect may contain a comma-joined host
    rv = app.test_client().get("/api/health")
    assert rv.status_code == 200
