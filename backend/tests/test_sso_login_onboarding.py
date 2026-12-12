"""SSO logins must carry the stored onboarding state into the issued token."""
import jwt

from jarvis.core.auth import AuthManager


def _mgr(tmp_path):
    return AuthManager(db_path=str(tmp_path / "auth.db"), secret="x" * 32)


def _claims(mgr, user):
    tokens = mgr.create_tokens(user)
    return jwt.decode(tokens["access_token"], mgr._secret, algorithms=["HS256"])


def test_google_relogin_keeps_onboarding_complete(tmp_path):
    mgr = _mgr(tmp_path)
    u = mgr.create_or_get_google_user("a@b.com", "A B", "sub1")
    mgr.complete_onboarding(u["id"], "A B", "coding")
    again = mgr.create_or_get_google_user("a@b.com", "A B", "sub1")
    claims = _claims(mgr, again)
    assert claims["onboarding_complete"] is True
    assert claims["use_case"] == "coding"


def test_microsoft_and_saml_relogin_keep_onboarding(tmp_path):
    mgr = _mgr(tmp_path)
    m = mgr.create_or_get_microsoft_user("m@b.com", "M", "ms1")
    mgr.complete_onboarding(m["id"], "M", "x")
    assert _claims(mgr, mgr.create_or_get_microsoft_user("m@b.com", "M", "ms1"))["onboarding_complete"] is True
    s = mgr.create_or_get_saml_user("s@b.com", "S", "nid", "idp")
    mgr.complete_onboarding(s["id"], "S", "x")
    assert _claims(mgr, mgr.create_or_get_saml_user("s@b.com", "S", "nid", "idp"))["onboarding_complete"] is True


def test_new_google_user_starts_incomplete(tmp_path):
    mgr = _mgr(tmp_path)
    u = mgr.create_or_get_google_user("n@b.com", "N", "sub2")
    assert _claims(mgr, u)["onboarding_complete"] is False
