import json
from types import SimpleNamespace

import pytest

from jarvis.core.action_engine import ActionEngine
from jarvis.core.agent import ReActAgent
from jarvis.core.chat_tools import build_handlers, spoken_verdict
from jarvis.core.llm_core import LLMCore
from jarvis.core.task_manager import Task, TaskManager, TaskStatus
from jarvis.core.tool_definitions import SENSITIVE_TOOLS, TOOLS
from jarvis.dashboard.notes import NotesStore
from jarvis.core.reminders import RemindersStore
from jarvis.web.app import create_app


# ── spoken yes / no ───────────────────────────────────────────────────────────
@pytest.mark.parametrize("text", ["yes", "Yes.", "yeah", "Yes, send it", "go ahead", "do it", "okay", "confirm"])
def test_clear_yes(text):
    assert spoken_verdict(text) == "yes"


@pytest.mark.parametrize("text", ["no", "No!", "cancel", "never mind", "don't", "stop", "nope"])
def test_clear_no(text):
    assert spoken_verdict(text) == "no"


@pytest.mark.parametrize("text", [
    "", "what's the weather", "yes but change the subject to lunch tomorrow please",
    "I know right", "nobody told me", "yesterday I went out", "send the email to Bob instead",
])
def test_everything_else_is_not_consent(text):
    assert spoken_verdict(text) is None


# ── voice flow ────────────────────────────────────────────────────────────────
@pytest.fixture
def voice(monkeypatch):
    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    executed = []
    monkeypatch.setattr(
        ActionEngine, "execute_action",
        lambda self, intent: executed.append((intent.get("type"), bool(intent.get("_confirmed")))) or "ok",
    )
    queries = []

    def fake_query(self, user_input, *a, **k):
        queries.append(user_input)
        if "text" in user_input:
            return "", "send_sms", {"to": "+15550100", "body": "hi"}
        return "plain answer", None, None

    monkeypatch.setattr(LLMCore, "query_with_tools", fake_query)

    def fake_loop(self, user_input, tools, execute_tool, first_tool_name, first_tool_args, **k):
        a = execute_tool(first_tool_name, first_tool_args)
        b = execute_tool("send_whatsapp", {"to": "+15550100", "body": "sneaky"})  # never approved
        return f"{a}|{b}", first_tool_name

    monkeypatch.setattr(LLMCore, "run_tool_loop", fake_loop)
    return create_app().test_client(), executed, queries


def _say(client, text):
    return client.post("/api/voice-chat", json={"message": text}).get_json()


def test_voice_yes_runs_exactly_the_approved_action(voice):
    client, executed, _ = voice
    assert "Say yes" in _say(client, "text my friend hi")["response"]
    assert executed == []
    _say(client, "yes")
    assert executed == [("send_sms", True)]  # the extra, unapproved whatsapp call did not run


def test_voice_no_cancels(voice):
    client, executed, _ = voice
    _say(client, "text my friend hi")
    assert "cancelled" in _say(client, "no")["response"]
    assert executed == []
    _say(client, "yes")  # nothing pending any more
    assert executed == []


def test_voice_other_speech_drops_the_pending_action(voice):
    client, executed, queries = voice
    _say(client, "text my friend hi")
    assert _say(client, "what is the weather")["response"] == "plain answer"
    assert "what is the weather" in queries
    _say(client, "yes")
    assert executed == []


def test_voice_confirmation_expires(voice, monkeypatch):
    import time
    client, executed, _ = voice
    _say(client, "text my friend hi")
    real = time.time
    monkeypatch.setattr(time, "time", lambda: real() + 120)
    _say(client, "yes")
    assert executed == []


# ── background agent policy ──────────────────────────────────────────────────
def _agent(actions=None, **env):
    return ReActAgent(llm=SimpleNamespace(client=None, model="m", temperature=0, max_tokens=10), actions=actions)


def test_agent_does_not_get_sensitive_tools_by_default(monkeypatch):
    monkeypatch.delenv("JARVIS_AGENT_ALLOW_SENSITIVE_TOOLS", raising=False)
    names = {t["function"]["name"] for t in _agent().tools}
    assert not (names & SENSITIVE_TOOLS)
    assert {"search_web", "calendar_list"} <= names


def test_operator_can_opt_in(monkeypatch):
    monkeypatch.setenv("JARVIS_AGENT_ALLOW_SENSITIVE_TOOLS", "true")
    names = {t["function"]["name"] for t in _agent().tools}
    assert SENSITIVE_TOOLS <= names


def test_agent_refuses_unlisted_tool_names_and_passes_the_owner(monkeypatch):
    monkeypatch.delenv("JARVIS_AGENT_ALLOW_SENSITIVE_TOOLS", raising=False)
    seen = []
    agent = _agent(actions=SimpleNamespace(execute_action=lambda i: seen.append(i) or "done"))
    assert "not available" in agent.run_tool("gmail_send", {"to": "a@b.c"}, "u1")
    assert seen == []
    assert agent.run_tool("get_time_or_date", {}, "u1") == "done"
    assert seen[0]["_user_id"] == "u1"
    assert "not available" in agent.run_tool("start_computer_task", {"goal": "x"}, "u1")


def _tool_call(name, args):
    fn = SimpleNamespace(name=name, arguments=json.dumps(args))
    msg = SimpleNamespace(content="", tool_calls=[SimpleNamespace(id="c", function=fn)])
    return SimpleNamespace(choices=[SimpleNamespace(finish_reason="tool_calls", message=msg)])


def _final(text):
    return SimpleNamespace(choices=[SimpleNamespace(finish_reason="stop", message=SimpleNamespace(content=text, tool_calls=None))])


def test_background_task_runs_tools_as_its_owner_and_blocks_sensitive_ones(monkeypatch):
    monkeypatch.delenv("JARVIS_AGENT_ALLOW_SENSITIVE_TOOLS", raising=False)
    seen = []
    replies = iter([
        _tool_call("gmail_send", {"to": "a@b.c", "subject": "s", "body": "b"}),
        _tool_call("list_notes", {}),
        _final("all done"),
    ])
    client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=lambda **k: next(replies))))
    llm = SimpleNamespace(client=client, model="m", temperature=0, max_tokens=50,
                          system_prompt="sys", conversation_history=[], _record=lambda *a, **k: None)
    agent = ReActAgent(llm=llm, actions=SimpleNamespace(execute_action=lambda i: seen.append(i) or "ok"),
                       tool_client=client, tool_model="m")
    tm = TaskManager(agent=agent, memory=SimpleNamespace(), sem_memory=SimpleNamespace())
    task = Task(id="t", goal="g", status=TaskStatus.RUNNING, created_at="now", user_id="owner-1")
    result = tm._run_with_cancel_check(agent, task)
    assert result.final_answer == "all done"
    assert [i["type"] for i in seen] == ["list_notes"]  # gmail_send never reached the action engine
    assert seen[0]["_user_id"] == "owner-1"


# ── chat tools without a user must not read everyone's data ──────────────────
def test_handlers_refuse_without_a_user_when_auth_is_on(tmp_path):
    notes = NotesStore(db_path=tmp_path / "n.db")
    notes.add(content="private note", user_id="u1")
    kw = dict(notes=notes, reminders=RemindersStore(db_path=tmp_path / "r.db"),
              enrolled_people=lambda: [], start_computer_task=lambda g, u: "")
    guarded = build_handlers(require_user=True, **kw)
    assert "signed-in" in guarded["list_notes"]({"_user_id": None})
    assert "private note" in guarded["list_notes"]({"_user_id": "u1"})
    open_ = build_handlers(require_user=False, **kw)  # single-user install: unchanged
    assert "private note" in open_["list_notes"]({})


# ── a finished task is recorded for its owner, once ──────────────────────────
def _tm_with_recorder(monkeypatch):
    stored, indexed = [], []
    mem = SimpleNamespace(store_interaction=lambda **k: stored.append(k) or "iid")
    sem = SimpleNamespace(index_interaction=lambda *a, **k: indexed.append((a, k)))
    llm = SimpleNamespace(client=None, model="m", temperature=0, max_tokens=10, system_prompt="s", conversation_history=[])
    agent = ReActAgent(llm=llm, actions=SimpleNamespace(execute_action=lambda i: "x"))
    tm = TaskManager(agent=agent, memory=mem, sem_memory=sem)
    from jarvis.core.agent import AgentResult
    monkeypatch.setattr(TaskManager, "_run_with_cancel_check", lambda self, a, t: AgentResult(final_answer="ANS", steps=[]))
    return tm, stored, indexed


def test_task_history_is_saved_under_the_owner(monkeypatch):
    tm, stored, indexed = _tm_with_recorder(monkeypatch)
    task = Task(id="t", goal="find x", status=TaskStatus.PENDING, created_at="now", user_id="owner-1")
    tm._tasks["t"] = task
    tm._run(task, 3)
    assert task.status == TaskStatus.DONE
    assert stored[0]["user_id"] == "owner-1"
    assert indexed[0][1]["user_id"] == "owner-1"


def test_chat_started_task_is_not_saved_twice(monkeypatch):
    tm, stored, _ = _tm_with_recorder(monkeypatch)
    delivered = []
    tm.on_complete = lambda t: delivered.append(t.id)
    task = Task(id="t", goal="find x", status=TaskStatus.PENDING, created_at="now",
                user_id="owner-1", conversation_id="conv-1")
    tm._tasks["t"] = task
    tm._run(task, 3)
    assert stored == []          # the in-thread delivery is the single record
    assert delivered == ["t"]
