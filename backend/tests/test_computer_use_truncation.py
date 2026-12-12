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
