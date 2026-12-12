"""Background task manager for long-running agent goals.

Submitting a goal returns a task_id immediately. The agent loop runs on a
worker thread and updates the task record as it progresses. Callers poll
GET /api/tasks/{id} to check status and retrieve the result.

Task lifecycle:
  pending  → running  → done
                      ↘ failed
                      ↘ cancelled

Usage::

    tm = TaskManager(agent, memory, sem_memory)
    task_id = tm.submit("research quantum computing and save a summary note")
    # ... later ...
    task = tm.get(task_id)
    print(task.status, task.result.final_answer)
"""

from __future__ import annotations

import logging
import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import TYPE_CHECKING, Callable, Optional

if TYPE_CHECKING:
    from jarvis.core.agent import AgentResult, ReActAgent
    from jarvis.core.memory import Memory
    from jarvis.core.semantic_memory import SemanticMemory

logger = logging.getLogger(__name__)

_MAX_WORKERS = 4


class TaskStatus(str, Enum):
    PENDING   = "pending"
    RUNNING   = "running"
    DONE      = "done"
    FAILED    = "failed"
    CANCELLED = "cancelled"


@dataclass
class Task:
    id: str
    goal: str
    status: TaskStatus
    created_at: str
    max_steps: int = 8
    started_at: Optional[str] = None
    finished_at: Optional[str] = None
    result: "Optional[AgentResult]" = None
    error: Optional[str] = None
    label: Optional[str] = None
    user_id: Optional[str] = None
    # Chat conversation that asked for this task (set for tasks started from chat);
    # the finished result is posted back into it.
    conversation_id: Optional[str] = None
    delivered: bool = False
    live_steps: list = field(default_factory=list)
    _cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)

    def to_dict(self) -> dict:
        d: dict = {
            "id": self.id,
            "goal": self.goal,
            "label": self.label or (self.goal if len(self.goal) <= 48 else self.goal[:48] + "…"),
            "status": self.status.value,
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "error": self.error,
            "max_steps": self.max_steps,
        }
        if self.result is not None:
            d["final_answer"] = self.result.final_answer
            d["steps"] = [
                {"step": s.step, "tool": s.tool_name, "args": s.tool_args, "result": s.tool_result}
                for s in self.result.steps
            ]
            d["stopped_early"] = self.result.stopped_early
        else:
            d["final_answer"] = ""
            d["steps"] = list(self.live_steps)  # snapshot of in-progress steps
            d["stopped_early"] = False
        d["final_answer"] = d["final_answer"] or ""
        d["progress"] = self._progress(len(d["steps"]))
        d["updated_at"] = self.finished_at or self.started_at or self.created_at
        return d

    def _progress(self, step_count: int) -> int:
        """Rough 0-100 completion estimate for UI progress bars."""
        if self.status in (TaskStatus.DONE, TaskStatus.FAILED, TaskStatus.CANCELLED):
            return 100
        if self.status == TaskStatus.RUNNING:
            return int(min(90, 10 + step_count / max(1, self.max_steps) * 80))
        return 5

    def cancel(self) -> None:
        self._cancel_event.set()


class TaskManager:
    """Thread-safe registry + executor for background agent tasks."""

    def __init__(
        self,
        agent: "ReActAgent",
        memory: "Memory",
        sem_memory: "SemanticMemory",
        max_workers: int = _MAX_WORKERS,
    ) -> None:
        self._agent = agent
        self._memory = memory
        self._sem = sem_memory
        self._tasks: dict[str, Task] = {}
        self._lock = threading.RLock()
        # Called once with a finished (done/failed) task that belongs to a chat conversation.
        self.on_complete: Optional[Callable[[Task], None]] = None
        self._semaphore = threading.Semaphore(max_workers)

    # ── public API ─────────────────────────────────────────────────────────

    def submit(self, goal: str, max_steps: int = 8, user_id: Optional[str] = None) -> str:
        """Enqueue a goal and return its task_id immediately."""
        task_id = str(uuid.uuid4())
        task = Task(
            id=task_id,
            goal=goal,
            status=TaskStatus.PENDING,
            created_at=datetime.now(timezone.utc).isoformat(),
            max_steps=max_steps,
            user_id=user_id,
        )
        with self._lock:
            self._tasks[task_id] = task

        thread = threading.Thread(
            target=self._run,
            args=(task, max_steps),
            daemon=True,
            name=f"agent-task-{task_id[:8]}",
        )
        thread.start()
        logger.info("Task %s submitted: %r", task_id, goal[:60])
        return task_id

    def attach_conversation(self, task_id: str, conversation_id: str) -> None:
        """Bind a task to the chat conversation that should receive its result.

        If the task already finished by the time the conversation id is known,
        deliver right away.
        """
        with self._lock:
            task = self._tasks.get(task_id)
            if task is None:
                return
            task.conversation_id = conversation_id
        self._maybe_deliver(task)

    def _maybe_deliver(self, task: Task) -> None:
        with self._lock:
            if (
                task.delivered
                or not task.conversation_id
                or task.status not in (TaskStatus.DONE, TaskStatus.FAILED)
                or self.on_complete is None
            ):
                return
            task.delivered = True
            hook = self.on_complete
        try:
            hook(task)
        except Exception:
            logger.exception("Task %s result delivery failed", task.id)

    def get(self, task_id: str, user_id: Optional[str] = None) -> Optional[Task]:
        """Return the task; when ``user_id`` is given, only if owned by that user."""
        with self._lock:
            task = self._tasks.get(task_id)
        if task is not None and user_id is not None and task.user_id != user_id:
            return None
        return task

    def list_all(self, user_id: Optional[str] = None) -> list[dict]:
        with self._lock:
            return [t.to_dict() for t in sorted(self._tasks.values(), key=lambda t: t.created_at, reverse=True)
                    if user_id is None or t.user_id == user_id]

    def cancel(self, task_id: str) -> bool:
        with self._lock:
            task = self._tasks.get(task_id)
        if task is None:
            return False
        task.cancel()
        if task.status == TaskStatus.PENDING:
            with self._lock:
                task.status = TaskStatus.CANCELLED
                task.finished_at = datetime.now(timezone.utc).isoformat()
        return True

    def delete(self, task_id: str, user_id: Optional[str] = None) -> bool:
        with self._lock:
            if task_id not in self._tasks:
                return False
            if user_id is not None and self._tasks[task_id].user_id != user_id:
                return False
            self._tasks[task_id].cancel()
            del self._tasks[task_id]
        return True

    # ── internal ───────────────────────────────────────────────────────────

    def _run(self, task: Task, max_steps: int) -> None:
        with self._semaphore:
            if task._cancel_event.is_set():
                with self._lock:
                    task.status = TaskStatus.CANCELLED
                    task.finished_at = datetime.now(timezone.utc).isoformat()
                return

            with self._lock:
                task.status = TaskStatus.RUNNING
                task.started_at = datetime.now(timezone.utc).isoformat()

            logger.info("Task %s starting", task.id)
            try:
                from jarvis.core.agent import ReActAgent
                # Create a fresh agent with the same LLM/actions but its own step cap
                local_agent = ReActAgent(
                    llm=self._agent.llm,
                    actions=self._agent.actions,
                    tools=self._agent.tools,
                    max_steps=min(max(1, max_steps), 15),
                    tool_client=self._agent.tool_client,
                    tool_model=self._agent.tool_model,
                )

                # Check for cancellation between steps by monkey-patching the run
                result = self._run_with_cancel_check(local_agent, task)

                if task._cancel_event.is_set():
                    with self._lock:
                        task.status = TaskStatus.CANCELLED
                        task.finished_at = datetime.now(timezone.utc).isoformat()
                    return

                task.result = result

                # Persist to the owner's history. A task started from chat is instead posted
                # into that conversation (see _maybe_deliver), so skip the stand-alone copy.
                if not task.conversation_id:
                    interaction_id = self._memory.store_interaction(
                        user_input=task.goal,
                        response=result.final_answer,
                        intent_type="background_agent",
                        metadata={
                            "task_id": task.id,
                            "steps": len(result.steps),
                            "stopped_early": result.stopped_early,
                        },
                        user_id=task.user_id,
                    )
                    self._sem.index_interaction(interaction_id, task.goal, user_id=task.user_id)

                with self._lock:
                    task.status = TaskStatus.DONE
                    task.finished_at = datetime.now(timezone.utc).isoformat()
                logger.info("Task %s done in %d steps", task.id, len(result.steps))
                self._maybe_deliver(task)

            except Exception as exc:
                logger.exception("Task %s failed: %s", task.id, exc)
                with self._lock:
                    task.status = TaskStatus.FAILED
                    task.error = str(exc)
                    task.finished_at = datetime.now(timezone.utc).isoformat()
                self._maybe_deliver(task)

    @staticmethod
    def _parse_xml_tool_call(content: str):
        """Parse Groq's XML-style function calls into (name, args).

        Handles two formats emitted by llama models:
          <function=name>{"arg": "val"}</function>
          <function=name({"arg": "val"})></function>
        """
        import json as _json, re as _re
        if not content:
            return None, None
        name_m = _re.search(r"<function=(\w+)", content)
        if not name_m:
            return None, None
        name = name_m.group(1)
        brace = content.find("{")
        if brace == -1:
            return name, {}
        raw = content[brace:]
        raw = _re.sub(r"\s*\)?\s*</function>.*$", "", raw, flags=_re.DOTALL).strip().rstrip(")")
        for candidate in (raw, raw + "}"):
            try:
                return name, _json.loads(candidate)
            except _json.JSONDecodeError:
                continue
        return name, {}

    @staticmethod
    def _extract_groq_failed_call(exc: Exception):
        """If exc is a Groq tool_use_failed 400, return (name, args); else (None, None)."""
        import json as _json, re as _re
        failed_gen = ""
        try:
            # Preferred: use raw httpx response (avoids Python repr escaping issues)
            response = getattr(exc, "response", None)
            if response is not None:
                body = _json.loads(response.text)
                failed_gen = body.get("error", {}).get("failed_generation", "")
            if not failed_gen:
                # Fallback: exc.body is the parsed dict in some SDK versions
                body = getattr(exc, "body", None)
                if isinstance(body, dict):
                    failed_gen = body.get("error", {}).get("failed_generation", "")
            if not failed_gen:
                return None, None
            logger.debug("Groq failed_generation: %r", failed_gen)
            return TaskManager._parse_xml_tool_call(failed_gen)
        except Exception as parse_exc:
            logger.debug("_extract_groq_failed_call parse error: %s", parse_exc)
            return None, None

    def _run_with_cancel_check(self, agent: "ReActAgent", task: Task) -> "AgentResult":
        """Run the agent loop, honouring cancel requests between steps."""
        import json as _json
        from jarvis.core.agent import AgentResult, AgentStep

        steps: list[AgentStep] = []
        messages = agent._initial_messages(task.goal, memory_context=None)

        for i in range(agent.max_steps):
            if task._cancel_event.is_set():
                return AgentResult(
                    final_answer="Task was cancelled.",
                    steps=steps,
                    stopped_early=True,
                )

            try:
                response = agent.tool_client.chat.completions.create(
                    model=agent.tool_model,
                    messages=messages,
                    tools=agent.tools,
                    tool_choice="auto",
                    temperature=agent.llm.temperature,
                    max_tokens=agent.llm.max_tokens,
                ) if agent.tool_client else None
            except Exception as exc:
                # Recover from Groq's occasional malformed tool call (XML format instead
                # of JSON) by parsing the failed_generation from the error body.
                xml_name, xml_args = self._extract_groq_failed_call(exc)
                if xml_name:
                    logger.info("Recovered Groq XML tool call: %s %s", xml_name, xml_args)
                    tool_result = agent.run_tool(xml_name, xml_args, task.user_id)
                    steps.append(AgentStep(step=i + 1, tool_name=xml_name, tool_args=xml_args, tool_result=tool_result))
                    task.live_steps.append({"step": i + 1, "tool": xml_name, "args": xml_args, "result": tool_result})
                    messages.append({
                        "role": "user",
                        "content": f"Tool result for {xml_name}: {tool_result}\n\nContinue with the task or provide a final answer.",
                    })
                    continue
                return AgentResult(
                    final_answer=f"Task failed on step {i + 1}: {exc}",
                    steps=steps,
                    stopped_early=True,
                )

            # No LLM — fall back to single-turn
            if response is None:
                from jarvis.core.intent_parser import IntentParser
                intent = IntentParser().parse_intent(task.goal)
                if intent.get("action_required"):
                    answer = agent.run_intent(intent, task.user_id)
                else:
                    answer = "Demo mode — set an API key for full agent capabilities."
                return AgentResult(final_answer=answer, steps=steps)

            choice = response.choices[0]

            if choice.finish_reason == "tool_calls" and choice.message.tool_calls:
                tc = choice.message.tool_calls[0]
                tool_name = tc.function.name
                call_id = tc.id or f"call_{i}"
                try:
                    tool_args = _json.loads(tc.function.arguments)
                except Exception:
                    tool_args = {}

                tool_result = agent.run_tool(tool_name, tool_args, task.user_id)

                steps.append(AgentStep(step=i + 1, tool_name=tool_name, tool_args=tool_args, tool_result=tool_result))
                task.live_steps.append({"step": i + 1, "tool": tool_name, "args": tool_args, "result": tool_result})
                _capped = tool_result[:4000] + ("…[truncated]" if len(tool_result) > 4000 else "")
                messages.append({
                    "role": "assistant",
                    "content": f"I called {tool_name}({tc.function.arguments or '{}'}).",
                })
                messages.append({
                    "role": "user",
                    "content": f"[{tool_name} result]:\n{_capped}\n\nContinue with the task or provide a final answer.",
                })
                continue

            content = choice.message.content or ""

            # Groq fallback: model emits <function=name>{...}</function> in plain content
            xml_name, xml_args = self._parse_xml_tool_call(content)
            if xml_name:
                call_id = f"call_xml_{i}"
                logger.debug("XML tool call parsed: %s %s", xml_name, xml_args)
                tool_result = agent.run_tool(xml_name, xml_args, task.user_id)
                steps.append(AgentStep(step=i + 1, tool_name=xml_name, tool_args=xml_args, tool_result=tool_result))
                task.live_steps.append({"step": i + 1, "tool": xml_name, "args": xml_args, "result": tool_result})
                messages.append({"role": "assistant", "content": content})
                messages.append({
                    "role": "user",
                    "content": f"Tool result for {xml_name}: {tool_result}\n\nContinue with the task or provide a final answer.",
                })
                continue

            agent.llm._record("user", task.goal)
            agent.llm._record("assistant", content)
            return AgentResult(final_answer=content, steps=steps)

        # Hit step limit
        messages.append({"role": "user", "content": "Summarise what you have found so far."})
        try:
            resp = agent.tool_client.chat.completions.create(
                model=agent.tool_model, messages=messages,
                temperature=agent.llm.temperature, max_tokens=agent.llm.max_tokens,
            )
            final = resp.choices[0].message.content or "Step limit reached."
        except Exception:
            final = "Step limit reached before finishing."
        return AgentResult(final_answer=final, steps=steps, stopped_early=True)
