"""On a server with no screen, Computer Use says so instead of showing a pip hint."""
from jarvis.services import os_control as osc


def test_no_pyautogui_gives_hosted_message(monkeypatch):
    monkeypatch.setattr(osc, "_AVAILABLE", False)
    assert osc.unavailable_reason() == osc.HOSTED_MESSAGE
    assert "pip install" not in osc.screenshot_b64()["error"]
    assert "pip install" not in osc.screenshot_for_llm()["error"]


def test_headless_linux_is_unavailable(monkeypatch):
    monkeypatch.setattr(osc, "_AVAILABLE", True)
    monkeypatch.setattr(osc.sys, "platform", "linux")
    monkeypatch.delenv("DISPLAY", raising=False)
    monkeypatch.delenv("WAYLAND_DISPLAY", raising=False)
    assert osc.unavailable_reason() == osc.HOSTED_MESSAGE


def test_desktop_is_available(monkeypatch):
    monkeypatch.setattr(osc, "_AVAILABLE", True)
    monkeypatch.setattr(osc.sys, "platform", "darwin")
    assert osc.unavailable_reason() is None
