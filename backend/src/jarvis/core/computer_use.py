"""Computer Use agent — sees the screen and controls the desktop.

The agent loop:
  1. Take a screenshot
  2. Send screenshot + goal + action history to a vision LLM
  3. LLM returns the next action as JSON
  4. Execute the action via os_control.perform_action
  5. Wait briefly for the UI to settle
  6. Repeat until the LLM says "done" or max_steps is reached

Vision model: Groq llama-3.2-11b-vision-preview (works with existing GROQ_API_KEY).
Falls back to any configured vision-capable provider.

Usage::

    agent = ComputerUseAgent(llm_client, vision_model="llama-3.2-11b-vision-preview")
    task_id = manager.submit("Switch YouTube Music to Playlist 2")
    # poll manager.get(task_id) for status + steps
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Optional

logger = logging.getLogger(__name__)

_SYSTEM_PROMPT = """You are SAKHA, an AI assistant that controls a computer screen on behalf of the user.

You will see a screenshot of the current screen and a task to complete. Analyse the screenshot carefully, then respond with EXACTLY ONE action in JSON — nothing else before or after the JSON.

Available actions:
  {"action": "click",  "x": <int>, "y": <int>, "reason": "<why>"}
  {"action": "double_click", "x": <int>, "y": <int>, "reason": "<why>"}
  {"action": "type",   "text": "<text to type>", "reason": "<why>"}
  {"action": "key",    "key": "<key name e.g. enter/escape/tab>", "reason": "<why>"}
  {"action": "hotkey", "keys": ["<key1>", "<key2>"], "reason": "<why>"}
  {"action": "scroll", "x": <int>, "y": <int>, "direction": "up|down", "clicks": <int>, "reason": "<why>"}
  {"action": "screenshot", "reason": "need to see current state"}
  {"action": "done",   "result": "<what was accomplished>"}
  {"action": "fail",   "reason": "<why the task cannot be completed>"}

Rules:
- Respond with only the JSON object, no markdown, no explanation.
- Be precise with x/y coordinates — examine the screenshot carefully.
- Prefer small, targeted actions over large jumps.
- If the task is already complete, immediately respond with done.
- Always use the installed desktop app the user names (e.g. WhatsApp), never its website or web version, unless the user explicitly asks for the web. Open desktop apps with Spotlight: hotkey ["command","space"], type the app name, press enter.
- If the screenshot shows the SAKHA web page (a browser tab), that is just where the task was started. Do not use it or open websites in it for the task; open the desktop app instead. Only if the desktop app was already open and the SAKHA page took focus, bring that app back to the front.
- If you cannot find what you need after looking carefully, respond with fail."""


def _as_data_url(b64: "Optional[str]") -> "Optional[str]":
    """Prefix raw base64 PNG with a data: URL header (idempotent; empty stays as-is)."""
    if not b64 or b64.startswith("data:"):
        return b64
    mime = "image/jpeg" if b64.startswith("/9j/") else "image/png"
    return f"data:{mime};base64," + b64


@dataclass
class ComputerUseStep:
    step: int
    screenshot_b64: str
    action: dict
    result: str
    timestamp: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())

    def to_dict(self) -> dict:
        return {
            "step": self.step,
            "screenshot": _as_data_url(self.screenshot_b64),
            "action": self.action,
            "result": self.result,
            "timestamp": self.timestamp,
        }


_RISKY_KEYWORDS = {
    "delete", "remove", "uninstall", "send", "submit", "post", "publish",
    "confirm", "purchase", "buy", "pay", "checkout", "format", "erase",
    "wipe", "clear all", "sign out", "log out", "deactivate", "disable",
    "drop", "overwrite", "reset", "factory reset",
}


def _scale_action(action: dict, sx: float, sy: float) -> dict:
    """Map x/y given in screenshot pixels to real screen coordinates."""
    if "x" not in action and "y" not in action:
        return action
    scaled = dict(action)
    try:
        if "x" in scaled:
            scaled["x"] = int(round(float(scaled["x"]) * sx))
        if "y" in scaled:
            scaled["y"] = int(round(float(scaled["y"]) * sy))
    except (TypeError, ValueError):
        return action
    return scaled


def _action_is_risky(action: dict) -> bool:
    reason = (action.get("reason") or action.get("result") or "").lower()
    return any(kw in reason for kw in _RISKY_KEYWORDS)


@dataclass
class ComputerUseTask:
    id: str
    goal: str
    status: str  # pending | running | done | failed | awaiting_confirmation
    created_at: str
    steps: list[ComputerUseStep] = field(default_factory=list)
    final_result: Optional[str] = None
    error: Optional[str] = None
    finished_at: Optional[str] = None
    pending_confirmation: Optional[dict] = None
    user_id: Optional[str] = None
    _cancel: threading.Event = field(default_factory=threading.Event, repr=False)
    _confirm_event: threading.Event = field(default_factory=threading.Event, repr=False)
    _desktop: Any = field(default=None, repr=False)  # LocalDesktop / RemoteDesktop; None = local
    _confirm_approved: bool = field(default=False, repr=False)

    def to_dict(self, include_screenshots: bool = True) -> dict:
        steps = []
        for s in self.steps:
            d = s.to_dict()
            if not include_screenshots:
                d.pop("screenshot", None)
            steps.append(d)
        return {
            "id": self.id,
            "goal": self.goal,
            "status": self.status,
            "created_at": self.created_at,
            "finished_at": self.finished_at,
            "steps": steps,
            "final_result": self.final_result,
            "error": self.error,
            "pending_confirmation": self.pending_confirmation,
        }


def _parse_action(text: str) -> Optional[dict]:
    """Extract JSON action from LLM response — handles markdown fences."""
    text = re.sub(r"```(?:json)?\s*", "", text).strip().rstrip("`").strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    # Find outermost JSON object by tracking brace depth
    start = text.find("{")
    if start != -1:
        depth = 0
        for i, ch in enumerate(text[start:], start):
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(text[start:i + 1])
                    except json.JSONDecodeError:
                        break
    return None


class ComputerUseManager:
    """Thread-safe registry + executor for computer use tasks."""

    def __init__(self, llm_client, vision_model: str = "llama-3.2-11b-vision-preview", max_steps: int = 20,
                 anthropic_client=None, anthropic_model: Optional[str] = None):
        # ``llm_client`` speaks the OpenAI chat API (Gemini / OpenAI / Groq). When
        # ``anthropic_client`` (the official anthropic SDK client) is given, Claude is used
        # for the screen-reading step instead.
        self._client = llm_client
        self._anthropic = anthropic_client
        self._anthropic_model = anthropic_model
        self._vision_model = vision_model
        self._max_steps = max_steps
        self._tasks: dict[str, ComputerUseTask] = {}
        self._lock = threading.RLock()

    def submit(self, goal: str, user_id: Optional[str] = None, desktop: Any = None) -> str:
        task_id = str(uuid.uuid4())
        task = ComputerUseTask(
            id=task_id,
            goal=goal,
            status="pending",
            created_at=datetime.now(timezone.utc).isoformat(),
            user_id=user_id,
            _desktop=desktop,
        )
        with self._lock:
            self._tasks[task_id] = task

        thread = threading.Thread(
            target=self._run,
            args=(task,),
            daemon=True,
            name=f"cu-{task_id[:8]}",
        )
        thread.start()
        logger.info("ComputerUse task %s submitted: %r", task_id, goal[:60])
        return task_id

    def get(self, task_id: str, user_id: Optional[str] = None) -> Optional[ComputerUseTask]:
        with self._lock:
            task = self._tasks.get(task_id)
        if task is not None and user_id is not None and task.user_id != user_id:
            return None
        return task

    def list_all(self, user_id: Optional[str] = None) -> list[dict]:
        with self._lock:
            return [t.to_dict(include_screenshots=False)
                    for t in sorted(self._tasks.values(), key=lambda t: t.created_at, reverse=True)
                    if user_id is None or t.user_id == user_id]

    def cancel(self, task_id: str, user_id: Optional[str] = None) -> bool:
        task = self.get(task_id, user_id)
        if task:
            task._cancel.set()
            # Unblock any pending confirmation wait so the thread can exit
            task._confirm_approved = False
            task._confirm_event.set()
            return True
        return False

    def purge(self, task_id: str, user_id: Optional[str] = None) -> bool:
        """Cancel (if still active) and remove the task from the registry."""
        if self.get(task_id, user_id) is None:
            return False
        self.cancel(task_id)
        with self._lock:
            return self._tasks.pop(task_id, None) is not None

    def confirm(self, task_id: str, approved: bool, user_id: Optional[str] = None) -> bool:
        task = self.get(task_id, user_id)
        if task is None or task.status != "awaiting_confirmation":
            return False
        with self._lock:
            task._confirm_approved = approved
            task.status = "running"
        task._confirm_event.set()
        return True

    def _await_confirmation(self, task: ComputerUseTask, action_dict: dict, desktop: Any = None) -> bool:
        """Ask the user to approve ``action_dict``; True if approved (and focus restored).

        The question is shown in the web UI and, on macOS, as a native dialog over whatever app
        is in front, so the user sees it without leaving the app being controlled. Whichever
        answers first wins. Afterwards the app that was in front is re-activated, because
        clicking Approve in the browser would otherwise leave the browser focused and the next
        action would land on the SAKHA page instead of the target app.
        """
        from jarvis.core.desktop_link import LocalDesktop

        desktop = desktop or task._desktop or LocalDesktop()
        prev_app = desktop.frontmost()
        with self._lock:
            task.status = "awaiting_confirmation"
            task.pending_confirmation = action_dict
            task._confirm_event.clear()
        logger.info("CU task %s awaiting confirmation for: %s", task.id, action_dict)

        what = action_dict.get("reason") or action_dict.get("action", "an action")
        text = action_dict.get("text")
        message = f"SAKHA wants to: {what}" + (f"\n\n\"{text}\"" if text else "")
        prompt = desktop.prompt(message, lambda ok: self.confirm(task.id, ok))
        try:
            confirmed = task._confirm_event.wait(timeout=120)
        finally:
            prompt.cancel()

        if not confirmed or not task._confirm_approved:
            with self._lock:
                task.status = "failed"
                task.error = "Action denied or timed out waiting for confirmation."
                task.finished_at = datetime.now(timezone.utc).isoformat()
                task.pending_confirmation = None
            return False

        with self._lock:
            task.pending_confirmation = None
        if prev_app and desktop.activate(prev_app):
            time.sleep(0.7)  # let the window actually come to the front
        return True

    def _run(self, task: ComputerUseTask) -> None:
        from jarvis.core.desktop_link import LocalDesktop

        desktop = task._desktop or LocalDesktop()
        screenshot_for_llm = desktop.screenshot
        perform_action = desktop.perform

        with self._lock:
            task.status = "running"

        history: list[str] = []

        try:
            for step_num in range(1, self._max_steps + 1):
                if task._cancel.is_set():
                    with self._lock:
                        task.status = "failed"
                        task.error = "Cancelled by user."
                        task.finished_at = datetime.now(timezone.utc).isoformat()
                    return

                # 1. Capture screen
                shot = screenshot_for_llm()
                if "error" in shot:
                    raise RuntimeError(f"Screenshot failed: {shot['error']}")

                b64 = shot["image"]
                w, h = shot["width"], shot["height"]          # what the model sees
                # model coordinates -> real screen coordinates (differs on Retina)
                sx = shot["screen_width"] / w
                sy = shot["screen_height"] / h

                # 2. Build history summary (last 5 actions)
                history_text = "\n".join(history[-5:]) if history else "None yet."

                # 3. Call vision LLM
                action_dict = self._ask_vision(task.goal, b64, w, h, history_text, step_num)

                if action_dict is None:
                    raise RuntimeError("Vision LLM returned no parseable action. Check backend logs for the raw response.")

                action_type = action_dict.get("action", "")
                reason = action_dict.get("reason", action_dict.get("result", ""))

                # 4. Handle terminal actions
                if action_type == "done":
                    result_text = action_dict.get("result", "Task completed.")
                    step = ComputerUseStep(step=step_num, screenshot_b64=b64, action=action_dict, result=result_text)
                    with self._lock:
                        task.steps.append(step)
                        task.status = "done"
                        task.final_result = result_text
                        task.finished_at = datetime.now(timezone.utc).isoformat()
                    logger.info("ComputerUse task %s done in %d steps", task.id, step_num)
                    return

                if action_type == "fail":
                    raise RuntimeError(action_dict.get("reason", "Task failed."))

                # 5. Pause for confirmation before consequential actions
                if _action_is_risky(action_dict):
                    if not self._await_confirmation(task, action_dict, desktop):
                        return

                # 6. Execute action
                result = self._execute(_scale_action(action_dict, sx, sy), perform_action)
                history.append(f"Step {step_num}: {action_type} → {result}")
                logger.debug("CU step %d: %s → %s", step_num, action_type, result)

                step = ComputerUseStep(step=step_num, screenshot_b64=b64, action=action_dict, result=result)
                with self._lock:
                    task.steps.append(step)

                # 7. Small pause for UI to settle
                time.sleep(0.5)

            # Hit step limit
            with self._lock:
                task.status = "failed"
                recent = "; ".join(h.split(" → ")[0].split(": ", 1)[-1] for h in history[-4:]) or "no actions"
                task.error = (
                    f"Reached step limit ({self._max_steps}) without completing the task. "
                    f"Last actions: {recent}. Try a smaller, more specific goal."
                )
                task.finished_at = datetime.now(timezone.utc).isoformat()

        except Exception as exc:
            logger.exception("ComputerUse task %s failed: %s", task.id, exc)
            with self._lock:
                task.status = "failed"
                task.error = str(exc)
                task.finished_at = datetime.now(timezone.utc).isoformat()

    def _ask_vision(self, goal: str, b64: str, w: int, h: int,
                    history: str, step: int) -> Optional[dict]:
        if not self._client and not self._anthropic:
            return {"action": "fail", "reason": "No LLM client available."}

        user_text = (
            f"Goal: {goal}\n\n"
            f"Screen resolution: {w}×{h}\n"
            f"Step: {step}\n"
            f"Actions taken so far:\n{history}\n\n"
            "What is the next action?"
        )

        # Token budget per try. Gemini "thinking" models spend part of max_tokens on their own
        # reasoning, so a small cap can cut the JSON off mid-answer ({"action": "hotkey", "keys": [").
        # Start modest for speed and grow only when the reply was truncated or unparseable.
        budgets = (600, 1500, 3000)
        attempt = 0
        budget_idx = 0
        while attempt < 4:
            try:
                raw, finish = self._complete(user_text, b64, budgets[budget_idx])
                parsed = _parse_action(raw)
                if parsed is not None:
                    return parsed
                truncated = finish in ("length", "max_tokens") or not raw.rstrip().endswith("}")
                logger.warning(
                    "Vision LLM response unparseable (step %d, max_tokens=%d, finish=%s): %s",
                    step, budgets[budget_idx], finish, raw[:300],
                )
                if truncated and budget_idx < len(budgets) - 1:
                    budget_idx += 1
                    attempt += 1
                    continue
                return None
            except Exception as exc:
                status = getattr(getattr(exc, "response", None), "status_code", None)
                if status in (503, 529) and attempt < 3:
                    logger.warning("Vision LLM 503, retrying in %ds (attempt %d/4)", 2 * (attempt + 1), attempt + 1)
                    time.sleep(2 * (attempt + 1))
                    attempt += 1
                    continue
                logger.error("Vision LLM call failed: %s", exc)
                return None
        return None

    def _complete(self, user_text: str, b64: str, max_tokens: int) -> tuple[str, Optional[str]]:
        """One vision call. Returns (text, finish_reason) for whichever provider is active."""
        if self._anthropic is not None:
            resp = self._anthropic.messages.create(
                model=self._anthropic_model,
                max_tokens=max_tokens,
                system=_SYSTEM_PROMPT,
                messages=[{"role": "user", "content": [
                    {"type": "image", "source": {
                        "type": "base64",
                        "media_type": "image/jpeg" if b64.startswith("/9j/") else "image/png",
                        "data": b64,
                    }},
                    {"type": "text", "text": user_text},
                ]}],
            )
            text = "".join(getattr(b, "text", "") for b in resp.content if getattr(b, "type", "") == "text")
            return text, resp.stop_reason
        response = self._client.chat.completions.create(
            model=self._vision_model,
            messages=[
                {"role": "system", "content": _SYSTEM_PROMPT},
                {"role": "user", "content": [
                    {"type": "text", "text": user_text},
                    {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}},
                ]},
            ],
            max_tokens=max_tokens,
            temperature=0.1,
        )
        choice = response.choices[0]
        return choice.message.content or "", getattr(choice, "finish_reason", None)

    @staticmethod
    def _execute(action: dict, perform_action) -> str:
        a = action.get("action", "")
        if a == "click":
            return perform_action("click", x=action.get("x", 0), y=action.get("y", 0),
                                  button=action.get("button", "left"))
        if a == "double_click":
            return perform_action("double_click", x=action.get("x", 0), y=action.get("y", 0))
        if a == "type":
            return perform_action("type", text=action.get("text", ""))
        if a == "key":
            return perform_action("press", key=action.get("key", ""))
        if a == "hotkey":
            return perform_action("hotkey", keys=action.get("keys", []))
        if a == "scroll":
            direction = action.get("direction", "down")
            clicks = int(action.get("clicks", 3))
            if direction == "up":
                clicks = abs(clicks)
            else:
                clicks = -abs(clicks)
            return perform_action("scroll", x=action.get("x", 0), y=action.get("y", 0), clicks=clicks)
        if a == "screenshot":
            return "Screenshot taken."
        return f"Unknown action: {a}"
