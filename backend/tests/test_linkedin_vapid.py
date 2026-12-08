from jarvis.core import vapid_keys
from jarvis.services.linkedin_match import is_relevant_link, pick_linkedin_profile

RESULTS = [
    {"url": "https://www.linkedin.com/in/mayur-bijarniya-123", "title": "Mayur Bijarniya - Northeastern University | LinkedIn", "snippet": "Engineering Management at Northeastern"},
    {"url": "https://in.linkedin.com/in/mayur-patel", "title": "Mayur Patel - Intel", "snippet": "Engineer at Intel"},
    {"url": "https://www.linkedin.com/company/intel", "title": "Intel", "snippet": "Intel"},
]


def test_picks_matching_profile_with_company():
    assert pick_linkedin_profile(RESULTS, "Mayur Bijarniya", "Northeastern").endswith("/in/mayur-bijarniya-123")


def test_rejects_wrong_company():
    assert pick_linkedin_profile(RESULTS, "Mayur Bijarniya", "Intel") == ""


def test_never_guesses_on_ambiguous_first_name():
    assert pick_linkedin_profile(RESULTS, "Mayur", "") == ""


def test_company_pages_are_not_profiles():
    only_company = [RESULTS[2]]
    assert pick_linkedin_profile(only_company, "Intel", "") == ""


def test_relevant_link_requires_name():
    assert is_relevant_link({"url": "https://github.com/x", "title": "Jane Roe", "snippet": ""}, "Jane Roe")
    assert not is_relevant_link({"url": "https://github.com/x", "title": "Someone Else", "snippet": ""}, "Jane Roe")


def test_vapid_keys_generated_once_and_persisted(tmp_path, monkeypatch):
    monkeypatch.delenv("VAPID_PRIVATE_KEY", raising=False)
    monkeypatch.delenv("VAPID_PUBLIC_KEY", raising=False)
    monkeypatch.setenv("JARVIS_VAPID_FILE", str(tmp_path / "v.json"))
    monkeypatch.setattr(vapid_keys, "_cached", None)
    first = vapid_keys.load_or_create()
    monkeypatch.setattr(vapid_keys, "_cached", None)
    assert vapid_keys.load_or_create() == first
    assert len(first[1]) == 87  # 65-byte uncompressed P-256 point, base64url


def test_vapid_env_overrides_file(monkeypatch):
    monkeypatch.setenv("VAPID_PRIVATE_KEY", "priv")
    monkeypatch.setenv("VAPID_PUBLIC_KEY", "pub")
    assert vapid_keys.load_or_create() == ("priv", "pub")
