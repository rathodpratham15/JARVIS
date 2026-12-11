from datetime import datetime
from zoneinfo import ZoneInfo

from jarvis.services.google.calendar import CalendarService, _to_rfc3339

NY = ZoneInfo("America/New_York")


def test_naive_datetime_gets_calendar_timezone():
    assert _to_rfc3339("2026-12-11T23:59:59", NY) == "2026-12-11T23:59:59-05:00"


def test_z_and_offsets_are_preserved():
    assert _to_rfc3339("2026-12-11T10:00:00Z", NY) == "2026-12-11T10:00:00+00:00"
    assert _to_rfc3339("2026-12-11T10:00:00+02:00", NY) == "2026-12-11T10:00:00+02:00"


def test_date_only_covers_the_whole_day():
    assert _to_rfc3339("2026-12-11", NY) == "2026-12-11T00:00:00-05:00"
    assert _to_rfc3339("2026-12-11", NY, end_of_day=True) == "2026-12-12T00:00:00-05:00"


def test_garbage_is_none():
    assert _to_rfc3339("tomorrow", NY) is None
    assert _to_rfc3339(None, NY) is None


class _Req:
    def __init__(self, fn): self._fn = fn
    def execute(self): return self._fn()


class _FakeSvc:
    """Mimics the Google client; rejects timestamps without an offset like the real API."""
    def __init__(self): self.calls = []

    def calendars(self):
        return type("C", (), {"get": lambda _s, calendarId: _Req(lambda: {"timeZone": "America/New_York"})})()

    def calendarList(self):
        return type("L", (), {"list": lambda _s: _Req(lambda: {"items": [{"id": "primary"}]})})()

    def events(self):
        outer = self
        def _list(calendarId, timeMin, timeMax, **kw):
            outer.calls.append((timeMin, timeMax))
            def run():
                for t in (timeMin, timeMax):
                    if datetime.fromisoformat(t).tzinfo is None:
                        raise ValueError("Missing time zone definition")
                return {"items": [{"id": "1", "summary": "JARVIS Test",
                                   "start": {"dateTime": "2026-12-11T13:30:00-05:00"},
                                   "end": {"dateTime": "2026-12-11T14:30:00-05:00"}}]}
            return _Req(run)
        return type("E", (), {"list": staticmethod(_list)})()


def _service(fake):
    svc = CalendarService(token_store=None, client_id="x", client_secret="y")
    svc._build = lambda user_id: fake
    return svc


def test_naive_model_times_no_longer_return_empty():
    fake = _FakeSvc()
    out = _service(fake).list_events("u", time_min="2026-12-11T00:00:00", time_max="2026-12-11T23:59:59")
    assert isinstance(out, list) and out[0]["title"] == "JARVIS Test"


def test_default_window_works():
    out = _service(_FakeSvc()).list_events("u")
    assert isinstance(out, list) and len(out) == 1


def test_all_calendars_failing_is_an_error_not_empty():
    fake = _FakeSvc()
    fake.events = lambda: type("E", (), {"list": staticmethod(lambda **k: _Req(lambda: (_ for _ in ()).throw(RuntimeError("boom"))))})()
    out = _service(fake).list_events("u")
    assert isinstance(out, str) and "boom" in out
