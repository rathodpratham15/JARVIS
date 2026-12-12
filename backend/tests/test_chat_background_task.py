"""Chat can hand a long job to the background agent and receive the result in-thread."""
import json
from types import SimpleNamespace

from jarvis.core.agent import ReActAgent
from jarvis.core.task_manager import Task, TaskManager, TaskStatus
from jarvis.core.tool_definitions import (
    BACKGROUND_TASK_TOOL,
    TOOLS,
    TOOLS_WITHOUT_BACKGROUND,
    tool_call_to_intent,
)


def _names(tools):
    return {t["function"]["name"] for t in tools}


def test_tool_is_offered_to_chat_but_not_to_agent_or_voice():
    assert BACKGROUND_TASK_TOOL in _names(TOOLS)
    assert BACKGROUND_TASK_TOOL not in _names(TOOLS_WITHOUT_BACKGROUND)
    agent = ReActAgent(llm=SimpleNamespace(client=None, model="m"), actions=None)
    assert BACKGROUND_TASK_TOOL not in _names(agent.tools)
    # also when tools are passed explicitly
    agent2 = ReActAgent(llm=SimpleNamespace(client=None, model="m"), actions=None, tools=TOOLS)
    assert BACKGROUND_TASK_TOOL not in _names(agent2.tools)
    from jarvis.core.tool_definitions import CHAT_ONLY_TOOLS, SENSITIVE_TOOLS
    assert len(agent.tools) == len(TOOLS) - len(CHAT_ONLY_TOOLS | SENSITIVE_TOOLS)


def test_tool_call_maps_to_background_task_intent():
    intent = tool_call_to_intent(BACKGROUND_TASK_TOOL, {"goal": "  find jobs  "})
    assert intent["type"] == "background_task" and intent["goal"] == "find jobs"


def _manager():
    stored = []

    class Mem:
        def store_interaction(self, **k):
            return "i"

    mgr = TaskManager(agent=SimpleNamespace(), memory=Mem(), sem_memory=SimpleNamespace(index_interaction=lambda *a, **k: None))
    mgr.on_complete = lambda t: stored.append(t.id)
    return mgr, stored


def _finished_task(mgr, status=TaskStatus.DONE):
    t = Task(id="t1", goal="g", status=status, created_at="now", user_id="u")
    t.result = SimpleNamespace(final_answer="A", steps=[], stopped_early=False)
    mgr._tasks["t1"] = t
    return t


def test_result_delivered_once_after_conversation_attached():
    mgr, stored = _manager()
    task = _finished_task(mgr)
    mgr._maybe_deliver(task)          # no conversation yet -> nothing
    assert stored == []
    mgr.attach_conversation("t1", "conv-1")   # already finished -> delivered now
    assert stored == ["t1"]
    mgr.attach_conversation("t1", "conv-1")   # never twice
    mgr._maybe_deliver(task)
    assert stored == ["t1"]


def test_running_task_is_not_delivered_early():
    mgr, stored = _manager()
    task = _finished_task(mgr, status=TaskStatus.RUNNING)
    mgr.attach_conversation("t1", "conv-1")
    assert stored == []
    task.status = TaskStatus.DONE
    mgr._maybe_deliver(task)
    assert stored == ["t1"]


def test_tasks_without_a_conversation_are_never_delivered():
    mgr, stored = _manager()
    task = _finished_task(mgr)
    mgr._maybe_deliver(task)
    assert stored == []


def test_end_to_end_chat_starts_task_and_result_lands_in_thread(monkeypatch):
    from jarvis.core.llm_core import LLMCore
    from jarvis.web.app import create_app

    monkeypatch.setenv("JARVIS_AUTH_ENABLED", "false")
    managers = []
    orig_init = TaskManager.__init__

    def capture_init(self, *a, **k):
        orig_init(self, *a, **k)
        managers.append(self)

    monkeypatch.setattr(TaskManager, "__init__", capture_init)
    monkeypatch.setattr(TaskManager, "_run", lambda self, task, max_steps: None)  # no real agent
    monkeypatch.setattr(
        LLMCore, "query_with_tools",
        lambda self, *a, **k: ("", BACKGROUND_TASK_TOOL, {"goal": "Find full-stack early-career roles in the US"}),
    )

    def fake_loop(self, user_input, tools, execute_tool, first_tool_name, first_tool_args, **k):
        out = execute_tool(first_tool_name, first_tool_args)
        assert "Background task started" in out
        return "On it - I'll post the results here.", first_tool_name

    monkeypatch.setattr(LLMCore, "run_tool_loop", fake_loop)

    client = create_app().test_client()
    resp = client.post("/api/chat/stream", json={"message": "Search for full-stack engineer early career roles in the US"})
    events = [json.loads(l[5:]) for l in resp.get_data(as_text=True).splitlines() if l.startswith("data:")]
    done = next(e for e in events if e.get("done"))
    assert done["background_task_id"]
    conv_id = done["conversation_id"]

    # The agent finishes later; its answer is posted into the same conversation.
    mgr = managers[0]
    task = mgr.get(done["background_task_id"])
    assert task is not None and task.conversation_id == conv_id
    task.status = TaskStatus.DONE
    task.result = SimpleNamespace(final_answer="1. Acme - Junior Full-Stack Engineer", steps=[], stopped_early=False)
    mgr._maybe_deliver(task)

    history = client.get("/api/history?limit=50").get_json()["interactions"]
    in_thread = [h for h in history if h.get("conversation_id") == conv_id]
    assert any("Junior Full-Stack Engineer" in h["response"] for h in in_thread)
