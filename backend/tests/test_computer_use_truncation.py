from types import SimpleNamespace

from jarvis.core.computer_use import ComputerUseManager


def _client(replies):
    calls = []

    def create(**kw):
        calls.append(kw["max_tokens"])
        content, finish = replies[min(len(calls) - 1, len(replies) - 1)]
        return SimpleNamespace(choices=[SimpleNamespace(
            message=SimpleNamespace(content=content), finish_reason=finish)])

    return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))), calls


def _ask(replies):
    client, calls = _client(replies)
    mgr = ComputerUseManager(llm_client=client, vision_model="m")
    return mgr._ask_vision("open whatsapp", "AAAA", 1280, 800, "None yet.", 1), calls


def test_truncated_json_is_retried_with_a_bigger_budget():
    full = '{"action": "hotkey", "keys": ["command", "space"], "reason": "open Spotlight"}'
    result, calls = _ask([('{"action": "hotkey", "keys": ["', "length"), (full, "stop")])
    assert result["action"] == "hotkey" and result["keys"] == ["command", "space"]
    assert calls[0] < calls[1]


def test_complete_reply_needs_one_call():
    result, calls = _ask([('{"action": "done", "result": "ok"}', "stop")])
    assert result["action"] == "done" and len(calls) == 1


def test_garbage_gives_up_after_the_budgets_run_out():
    result, calls = _ask([("sorry, I can't", "stop")])
    assert result is None and len(calls) <= 3


# ── Claude as the screen reader ──────────────────────────────────────────────
def _anthropic_client(replies):
    calls = []

    def create(**kw):
        calls.append(kw)
        text, stop = replies[min(len(calls) - 1, len(replies) - 1)]
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=text)], stop_reason=stop)

    return SimpleNamespace(messages=SimpleNamespace(create=create)), calls


def test_claude_is_used_instead_of_the_openai_style_client():
    openai_style, openai_calls = _client([("{}", "stop")])
    claude, claude_calls = _anthropic_client([('{"action": "done", "result": "ok"}', "end_turn")])
    mgr = ComputerUseManager(llm_client=openai_style, vision_model="gemini-x",
                             anthropic_client=claude, anthropic_model="claude-test")
    out = mgr._ask_vision("open whatsapp", "/9j/AAAA", 1280, 800, "None yet.", 1)
    assert out["action"] == "done"
    assert openai_calls == [] and len(claude_calls) == 1
    call = claude_calls[0]
    assert call["model"] == "claude-test" and "system" in call
    image = call["messages"][0]["content"][0]
    assert image["type"] == "image" and image["source"]["media_type"] == "image/jpeg"
    assert image["source"]["data"] == "/9j/AAAA"


def test_claude_truncated_reply_is_retried_with_a_bigger_budget():
    claude, calls = _anthropic_client([
        ('{"action": "hotkey", "keys": ["', "max_tokens"),
        ('{"action": "hotkey", "keys": ["command", "space"]}', "end_turn"),
    ])
    mgr = ComputerUseManager(llm_client=None, anthropic_client=claude, anthropic_model="claude-test")
    out = mgr._ask_vision("open whatsapp", "iVBORw0K", 1280, 800, "None yet.", 1)
    assert out["keys"] == ["command", "space"]
    assert calls[0]["max_tokens"] < calls[1]["max_tokens"]
    assert calls[0]["messages"][0]["content"][0]["source"]["media_type"] == "image/png"


def test_claude_call_only_uses_arguments_the_installed_sdk_accepts():
    """Regression: anthropic 2.x removed `temperature` from messages.create."""
    import inspect

    import pytest
    anthropic = pytest.importorskip("anthropic")
    allowed = set(inspect.signature(anthropic.resources.messages.Messages.create).parameters)
    claude, calls = _anthropic_client([('{"action": "done", "result": "ok"}', "end_turn")])
    ComputerUseManager(llm_client=None, anthropic_client=claude, anthropic_model="m")._ask_vision(
        "g", "/9j/AAAA", 100, 100, "None yet.", 1)
    assert set(calls[0]) <= allowed, set(calls[0]) - allowed
